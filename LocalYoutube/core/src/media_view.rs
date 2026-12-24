//! Local, no-copy projections of completed backend files. The backend remains
//! authoritative; this module never runs the downloader or opens its input.
use std::collections::BTreeMap;
use std::ffi::{CString, OsStr};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

// These are Linux flags. The loopback core is Linux-only.
const O_DIRECTORY: i32 = 0o200000;
const O_NOFOLLOW: i32 = 0o400000;
const O_NONBLOCK: i32 = 0o4000;
const AT_FDCWD: i32 = -100;
const AT_SYMLINK_FOLLOW: i32 = 0x400;
const RENAME_NOREPLACE: u32 = 1;
const RENAME_EXCHANGE: u32 = 2;
const INDEX: &str = ".media-view.tsv";
const INDEX_HEADER: &str = "LYT_MEDIA_VIEW_V1";
const INDEX_LIMIT: usize = 1024 * 1024;

extern "C" {
    fn linkat(
        olddirfd: i32,
        oldpath: *const std::ffi::c_char,
        newdirfd: i32,
        newpath: *const std::ffi::c_char,
        flags: i32,
    ) -> i32;
    fn renameat2(
        olddirfd: i32,
        oldpath: *const std::ffi::c_char,
        newdirfd: i32,
        newpath: *const std::ffi::c_char,
        flags: u32,
    ) -> i32;
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct Identity(u64, u64);

impl Identity {
    fn of(meta: &Metadata) -> Self {
        Self(meta.dev(), meta.ino())
    }
}

#[derive(Clone, Eq, Ord, PartialEq, PartialOrd)]
struct Key {
    id: String,
    format: &'static str,
}

impl Key {
    fn new(id: &str, format: &str) -> Option<Self> {
        let format = match format {
            "a" => "a",
            "t" => "t",
            "v" => "v",
            "h" => "h",
            _ => return None,
        };
        if id.len() != 11
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return None;
        }
        Some(Self {
            id: id.into(),
            format,
        })
    }

    fn is_audio(&self) -> bool {
        matches!(self.format, "a" | "t")
    }

    fn source_name(&self) -> &'static str {
        if self.is_audio() {
            "media.m4a"
        } else {
            "media.mp4"
        }
    }

    fn leaf(&self) -> String {
        let suffix = match self.format {
            "a" => "Audio.m4a",
            "t" => "Audio Cover.m4a",
            "v" => "Video.mp4",
            "h" => "Video HD.mp4",
            _ => unreachable!(),
        };
        format!("LocalYoutube [{}] - {suffix}", self.id)
    }
}

pub(crate) struct Completed {
    key: Key,
    identity: Identity,
    size: u64,
}

impl Completed {
    pub(crate) fn new(id: &str, format: &str, meta: &Metadata) -> Option<Self> {
        (meta.is_file() && meta.len() > 0).then_some(Self {
            key: Key::new(id, format)?,
            identity: Identity::of(meta),
            size: meta.len(),
        })
    }
}

pub(crate) fn enabled(data: &Path) -> bool {
    data.is_absolute() && data.file_name() == Some(OsStr::new(".data"))
}

struct Dir(File);

impl Dir {
    fn open(path: &Path) -> io::Result<Self> {
        OpenOptions::new()
            .read(true)
            .custom_flags(O_DIRECTORY | O_NOFOLLOW)
            .open(path)
            .map(Self)
    }

    fn absolute(path: &Path) -> io::Result<Self> {
        let mut dir = Self::open(Path::new("/"))?;
        for part in path.components() {
            match part {
                Component::RootDir => {}
                Component::Normal(name) => dir = Self::open(&dir.path().join(name))?,
                _ => return Err(invalid("noncanonical media view directory")),
            }
        }
        Ok(dir)
    }

    fn path(&self) -> PathBuf {
        // Only the kernel-owned descriptor links are followed, never a
        // user-owned symlink in the configured directory or payload path.
        format!("/proc/self/fd/{}", self.0.as_raw_fd()).into()
    }

    fn entry(&self, leaf: &str) -> PathBuf {
        self.path().join(leaf)
    }

    fn subdir(&self, leaf: &str) -> io::Result<Self> {
        Self::open(&self.entry(leaf))
    }

    fn meta(&self, leaf: &str) -> io::Result<Option<Metadata>> {
        match fs::symlink_metadata(self.entry(leaf)) {
            Ok(meta) => Ok(Some(meta)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }
}

fn checked_dir(dir: &Dir, parent: &Metadata) -> io::Result<()> {
    let m = dir.0.metadata()?;
    if m.dev() != parent.dev() || m.uid() != parent.uid() || m.mode() & 0o022 != 0 {
        return Err(invalid(
            "media view directory must be locally owner-controlled",
        ));
    }
    Ok(())
}

fn view_dir(root: &Dir, leaf: &str, parent: &Metadata) -> io::Result<Dir> {
    match fs::create_dir(root.entry(leaf)) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e),
    }
    let dir = root.subdir(leaf)?;
    checked_dir(&dir, parent)?;
    Ok(dir)
}

fn payload(data: &Dir, item: &Completed, owner: u32) -> Option<File> {
    let format = data
        .subdir(&item.key.id)
        .ok()?
        .subdir(item.key.format)
        .ok()?;
    let path = format.entry(item.key.source_name());
    let m = fs::symlink_metadata(&path).ok()?;
    if !m.is_file() || Identity::of(&m) != item.identity {
        return None;
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(O_NOFOLLOW | O_NONBLOCK)
        .open(path)
        .ok()?;
    let m = file.metadata().ok()?;
    (m.is_file()
        && m.uid() == owner
        && m.nlink() > 0
        && m.len() == item.size
        && Identity::of(&m) == item.identity)
        .then_some(file)
}

fn hardlink(source: &File, view: &Dir, leaf: &str) -> io::Result<()> {
    let pinned = CString::new(format!("/proc/self/fd/{}", source.as_raw_fd())).unwrap();
    let leaf = CString::new(leaf).unwrap();
    // SAFETY: valid directory descriptors and live NUL-terminated names.
    // Follow only the kernel link of the already-open, no-follow source file.
    // linkat never replaces a destination, even if created after our check.
    let result = unsafe {
        linkat(
            AT_FDCWD,
            pinned.as_ptr(),
            view.0.as_raw_fd(),
            leaf.as_ptr(),
            AT_SYMLINK_FOLLOW,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

fn rename(source: &Dir, from: &str, dest: &Dir, to: &str, flags: u32) -> io::Result<()> {
    let from = CString::new(from).unwrap();
    let to = CString::new(to).unwrap();
    // SAFETY: valid directory descriptors and live NUL-terminated leaf names.
    let result = unsafe {
        renameat2(
            source.0.as_raw_fd(),
            from.as_ptr(),
            dest.0.as_raw_fd(),
            to.as_ptr(),
            flags,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

fn staging_name() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!(
        ".media-view-stage-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

type Owned = BTreeMap<Key, Identity>;
type IndexStamp = (Identity, u64, i64, i64);

fn stamp(m: &Metadata) -> IndexStamp {
    (Identity::of(m), m.len(), m.mtime(), m.mtime_nsec())
}

fn read_index(data: &Dir, owner: u32) -> io::Result<(Owned, Option<IndexStamp>)> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(O_NOFOLLOW | O_NONBLOCK)
        .open(data.entry(INDEX))
    {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok((Owned::new(), None)),
        Err(e) => return Err(e),
    };
    let m = file.metadata()?;
    if !m.is_file() || m.nlink() != 1 || m.uid() != owner || m.mode() & 0o077 != 0 {
        return Err(invalid("unsafe media view index"));
    }
    let mut text = String::new();
    file.take((INDEX_LIMIT + 1) as u64)
        .read_to_string(&mut text)?;
    let mut lines = text.lines();
    if text.len() > INDEX_LIMIT || lines.next() != Some(INDEX_HEADER) {
        return Err(invalid("invalid media view index"));
    }
    let mut owned = Owned::new();
    for line in lines {
        let row: Vec<_> = line.split('\t').collect();
        let [id, format, dev, ino] = row.as_slice() else {
            return Err(invalid("invalid media view row"));
        };
        let key = Key::new(id, format).ok_or_else(|| invalid("invalid media view key"))?;
        let parse = |v: &str| {
            v.parse::<u64>()
                .map_err(|_| invalid("invalid media view inode"))
        };
        if owned
            .insert(key, Identity(parse(dev)?, parse(ino)?))
            .is_some()
        {
            return Err(invalid("duplicate media view key"));
        }
    }
    Ok((owned, Some(stamp(&m))))
}

fn write_index(data: &Dir, owned: &Owned, before: Option<IndexStamp>) -> io::Result<()> {
    let mut text = format!("{INDEX_HEADER}\n");
    for (key, Identity(dev, ino)) in owned {
        text.push_str(&format!("{}\t{}\t{dev}\t{ino}\n", key.id, key.format));
    }
    if text.len() > INDEX_LIMIT {
        return Err(invalid("media view index limit exceeded"));
    }
    let scratch = staging_name();
    let scratch_path = data.entry(&scratch);
    let mut tmp = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&scratch_path)?;
    let tmp_id = Identity::of(&tmp.metadata()?);
    let result = (|| {
        tmp.write_all(text.as_bytes())?;
        tmp.sync_all()?;
        match before {
            None => rename(data, &scratch, data, INDEX, RENAME_NOREPLACE)?,
            Some(old) => {
                rename(data, &scratch, data, INDEX, RENAME_EXCHANGE)?;
                if data.meta(&scratch)?.as_ref().map(stamp) != Some(old) {
                    // Do not overwrite/delete an index that changed mid-sync.
                    if data.meta(INDEX)?.as_ref().map(Identity::of) == Some(tmp_id) {
                        rename(data, &scratch, data, INDEX, RENAME_EXCHANGE)?;
                    }
                    return Err(invalid("media view index changed during sync"));
                }
                fs::remove_file(&scratch_path)?;
            }
        }
        data.0.sync_all()
    })();
    if data.meta(&scratch)?.as_ref().map(Identity::of) == Some(tmp_id) {
        fs::remove_file(scratch_path)?;
    }
    result
}

fn retire(
    data: &Dir,
    view: &Dir,
    leaf: &str,
    expected: Identity,
    survivor: &Completed,
    owner: u32,
) -> io::Result<()> {
    let scratch = staging_name();
    rename(view, leaf, data, &scratch, RENAME_NOREPLACE)?;
    let valid = data
        .meta(&scratch)
        .ok()
        .flatten()
        .is_some_and(|m| m.is_file() && m.nlink() > 1 && Identity::of(&m) == expected)
        && payload(data, survivor, owner).is_some();
    if !valid {
        // If a user concurrently changes the name, preserve both versions
        // instead of clobbering either or unlinking the unexpected inode.
        rename(data, &scratch, view, leaf, RENAME_NOREPLACE)?;
        return Err(invalid("media view changed during cleanup"));
    }
    fs::remove_file(data.entry(&scratch))
}

/// Preexisting matching links are usable but never claimed. Remove only an
/// exact managed inode that is no longer desired and still has a verified
/// surviving completed backend name. A missing backend alone cannot discard
/// the user's last known media copy.
pub(crate) fn reconcile(data_root: &Path, completed: &[Completed]) -> io::Result<()> {
    if !enabled(data_root) {
        return Ok(());
    }
    let root = Dir::absolute(data_root.parent().unwrap())?;
    let parent = root.0.metadata()?;
    checked_dir(&root, &parent)?;
    let data = root.subdir(".data")?;
    checked_dir(&data, &parent)?;
    let owner = parent.uid();
    let (mut owned, before) = read_index(&data, owner)?;
    let audio = view_dir(&root, "Audio", &parent)?;
    let video = view_dir(&root, "Video", &parent)?;
    let view_of = |key: &Key| if key.is_audio() { &audio } else { &video };
    let ready: BTreeMap<_, _> = completed
        .iter()
        .filter(|v| v.identity.0 == parent.dev())
        .map(|v| (v.key.clone(), v))
        .collect();
    let mut changed = false;
    for (key, identity) in owned.clone() {
        let view = view_of(&key);
        let leaf = key.leaf();
        if !view
            .meta(&leaf)?
            .is_some_and(|m| m.is_file() && Identity::of(&m) == identity)
        {
            owned.remove(&key);
            changed = true;
            continue;
        }
        if ready
            .get(&key)
            .is_some_and(|item| item.identity == identity)
        {
            continue;
        }
        if let Some(survivor) = ready
            .values()
            .find(|item| item.identity == identity && payload(&data, item, owner).is_some())
        {
            retire(&data, view, &leaf, identity, survivor, owner)?;
            owned.remove(&key);
            changed = true;
        }
    }
    for (key, item) in ready {
        let view = view_of(&key);
        let leaf = key.leaf();
        if view.meta(&leaf)?.is_some() {
            continue;
        }
        let Some(source) = payload(&data, item, owner) else {
            continue;
        };
        match hardlink(&source, view, &leaf) {
            Ok(()) => {
                owned.insert(key, item.identity);
                changed = true;
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    if changed {
        write_index(&data, &owned, before)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    const ID: &str = "fixture_001";

    struct Fixture {
        root: PathBuf,
        data: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(staging_name());
            let data = root.join(".data");
            fs::create_dir(&root).unwrap();
            fs::create_dir(&data).unwrap();
            Self { root, data }
        }

        fn backend(&self, format: &str) -> PathBuf {
            let key = Key::new(ID, format).unwrap();
            let folder = self.data.join(ID).join(format);
            fs::create_dir_all(&folder).unwrap();
            folder.join(key.source_name())
        }

        fn item(&self, format: &str) -> Completed {
            let p = self.backend(format);
            fs::write(&p, b"opaque synthetic payload").unwrap();
            Completed::new(ID, format, &p.metadata().unwrap()).unwrap()
        }

        fn direct(&self, format: &str) -> PathBuf {
            let key = Key::new(ID, format).unwrap();
            self.root
                .join(if key.is_audio() { "Audio" } else { "Video" })
                .join(key.leaf())
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn all_four_names_are_hardlinks_and_refresh_is_idempotent() {
        let f = Fixture::new();
        let items = ["a", "t", "v", "h"].map(|format| f.item(format));
        reconcile(&f.data, &items).unwrap();
        let index = fs::read(f.data.join(INDEX)).unwrap();
        let index_id = Identity::of(&fs::metadata(f.data.join(INDEX)).unwrap());
        reconcile(&f.data, &items).unwrap();
        assert_eq!(fs::read(f.data.join(INDEX)).unwrap(), index);
        assert!(Identity::of(&fs::metadata(f.data.join(INDEX)).unwrap()) == index_id);
        for (format, direct) in [
            ("a", "Audio/LocalYoutube [fixture_001] - Audio.m4a"),
            ("t", "Audio/LocalYoutube [fixture_001] - Audio Cover.m4a"),
            ("v", "Video/LocalYoutube [fixture_001] - Video.mp4"),
            ("h", "Video/LocalYoutube [fixture_001] - Video HD.mp4"),
        ] {
            let source = f.backend(format).metadata().unwrap();
            let view = f.root.join(direct).metadata().unwrap();
            assert_eq!((source.dev(), source.ino()), (view.dev(), view.ino()));
        }
    }

    #[test]
    fn collisions_and_preexisting_matching_hardlinks_are_never_claimed() {
        let f = Fixture::new();
        let items = [f.item("a"), f.item("t")];
        fs::create_dir(f.root.join("Audio")).unwrap();
        fs::write(f.direct("a"), b"unmanaged user file").unwrap();
        fs::hard_link(f.backend("t"), f.direct("t")).unwrap();
        reconcile(&f.data, &items).unwrap();
        assert_eq!(fs::read(f.direct("a")).unwrap(), b"unmanaged user file");
        assert!(Identity::of(&f.direct("t").metadata().unwrap()) == items[1].identity);
        assert!(!f.data.join(INDEX).exists());
    }

    #[test]
    fn preserves_last_copy_but_prunes_owned_alias_with_verified_survivor() {
        let f = Fixture::new();
        let old = f.item("a");
        reconcile(&f.data, &[old]).unwrap();
        fs::remove_file(f.backend("a")).unwrap();
        reconcile(&f.data, &[]).unwrap();
        assert_eq!(f.direct("a").metadata().unwrap().nlink(), 1);
        let source = f.backend("t");
        fs::hard_link(f.direct("a"), &source).unwrap();
        let current = Completed::new(ID, "t", &source.metadata().unwrap()).unwrap();
        reconcile(&f.data, &[current]).unwrap();
        assert!(!f.direct("a").exists());
        assert_eq!(
            f.direct("t").metadata().unwrap().ino(),
            source.metadata().unwrap().ino()
        );
    }

    #[test]
    fn stale_receipt_cannot_remove_a_user_replacement_or_follow_symlinks() {
        let f = Fixture::new();
        let old = f.item("a");
        reconcile(&f.data, &[old]).unwrap();
        fs::remove_file(f.direct("a")).unwrap();
        fs::write(f.direct("a"), b"user replacement").unwrap();
        let source = f.backend("a");
        let symlink_leaf = f.direct("t");
        symlink(&source, &symlink_leaf).unwrap();
        symlink(&source, f.backend("t")).unwrap();
        let stale = Completed::new(ID, "t", &source.metadata().unwrap()).unwrap();
        reconcile(&f.data, &[stale]).unwrap();
        assert_eq!(fs::read(f.direct("a")).unwrap(), b"user replacement");
        assert!(fs::symlink_metadata(symlink_leaf)
            .unwrap()
            .file_type()
            .is_symlink());
        let unsafe_file = f.backend("v");
        symlink(&source, &unsafe_file).unwrap();
        let pretend = Completed::new(ID, "v", &source.metadata().unwrap()).unwrap();
        reconcile(&f.data, &[pretend]).unwrap();
        assert!(!f.direct("v").exists());
        let outside = f.root.join("elsewhere");
        fs::create_dir(&outside).unwrap();
        fs::remove_dir(f.root.join("Video")).unwrap();
        symlink(&outside, f.root.join("Video")).unwrap();
        assert!(reconcile(&f.data, &[f.item("h")]).is_err());
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    }

    #[test]
    fn corrupt_index_is_preserved_and_not_treated_as_ownership() {
        let f = Fixture::new();
        let index = f.data.join(INDEX);
        fs::write(&index, b"not a managed manifest\n").unwrap();
        fs::set_permissions(&index, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(reconcile(&f.data, &[f.item("a")]).is_err());
        assert_eq!(fs::read(&index).unwrap(), b"not a managed manifest\n");
        assert!(!f.direct("a").exists());
    }
}
