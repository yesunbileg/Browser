// LocalYoutube core: std-only. 127.0.0.1 server = file index + Range streaming + yt-dlp download runner.
mod media_view;

use std::collections::HashSet;
use std::collections::{HashMap, VecDeque};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::MetadataExt;
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use std::time::Instant;

const PORT: u16 = 47862;
fn port() -> u16 {
    static P: OnceLock<u16> = OnceLock::new();
    *P.get_or_init(|| {
        std::env::var("LYT_PORT")
            .ok()
            .and_then(|s| s.parse().ok())
            .filter(|p| *p > 0)
            .unwrap_or(PORT)
    })
}
const FORMATS: [&str; 4] = ["h", "v", "t", "a"];
const EXT_ORIGIN: &str = "chrome-extension://hobbnbffaceldfpanemlddgdcgclbced";
static TOKEN: OnceLock<String> = OnceLock::new();
static HD: OnceLock<bool> = OnceLock::new();
static SEEN: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();
static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
fn media_seen(id: &str, record: bool) -> u64 {
    let mut m = SEEN
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap();
    if record {
        if m.len() >= 256 {
            m.clear();
        }
        let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        m.insert(id.to_owned(), n);
    }
    m.get(id).copied().unwrap_or(0)
}
fn token() -> &'static str {
    TOKEN.get_or_init(|| {
        let mut b = [0u8; 16];
        File::open("/dev/urandom")
            .and_then(|mut f| f.read_exact(&mut b))
            .expect("OS randomness unavailable");
        b.iter().map(|x| format!("{x:02x}")).collect()
    })
}
fn safe_path(p: &std::path::Path) -> bool {
    p.ancestors().all(|x| {
        fs::symlink_metadata(x)
            .map(|m| !m.file_type().is_symlink())
            .unwrap_or_else(|e| e.kind() == std::io::ErrorKind::NotFound)
    })
}
fn hd() -> bool {
    *HD.get_or_init(|| {
        Command::new("ffmpeg")
            .arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    })
}
type State = Arc<Mutex<HashMap<String, String>>>;
#[derive(Default)]
struct Jobs {
    active: HashMap<String, Arc<AtomicU8>>,
    queue: VecDeque<(String, String)>,
    limit: usize,
}
static JOBS: OnceLock<Mutex<Jobs>> = OnceLock::new();
fn jobs() -> &'static Mutex<Jobs> {
    JOBS.get_or_init(|| {
        Mutex::new(Jobs {
            limit: read_limit(),
            ..Jobs::default()
        })
    })
}
fn read_limit() -> usize {
    let p = dir().join(".download-limit");
    if !safe_path(&p) {
        return 2;
    }
    fs::read_to_string(p)
        .ok()
        .and_then(|s| s.trim().parse::<usize>().ok())
        .filter(|n| (1..=3).contains(n))
        .unwrap_or(2)
}
fn save_limit(n: usize) -> std::io::Result<()> {
    let root = dir();
    let p = root.join(".download-limit");
    let tmp = root.join(".download-limit.tmp");
    if !safe_path(&p) || !safe_path(&tmp) {
        return Err(std::io::Error::other("unsafe settings path"));
    }
    fs::create_dir_all(&root)?;
    let mut f = File::create(&tmp)?;
    writeln!(f, "{n}")?;
    f.sync_all()?;
    fs::rename(tmp, p)?;
    File::open(root)?.sync_all()
}
fn saved_ids() -> Vec<String> {
    let root = dir();
    if !safe_path(&root) {
        return Vec::new();
    }
    let mut ids: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|id| valid_id(id))
        .collect();
    ids.sort();
    ids
}
fn restore_partials(st: &State) {
    let mut m = st.lock().unwrap();
    for id in saved_ids() {
        for f in FORMATS {
            if find_format(&id, f).is_none() && partial_bytes(&id, f) > 0 {
                m.insert(format!("{id}/{f}"), resume_state(&id, f, true));
            }
        }
    }
}
fn library_json() -> String {
    let data = dir();
    let project_view = media_view::enabled(&data);
    let mut completed = Vec::new();
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    let mut bytes = 0u64;
    for id in saved_ids() {
        for f in FORMATS {
            if let Some((p, _)) = find_format(&id, f) {
                let Ok(m) = p.metadata() else {
                    continue;
                };
                if project_view {
                    if let Some(item) = media_view::Completed::new(&id, f, &m) {
                        completed.push(item);
                    }
                }
                let mut size = m.len();
                if seen.insert((m.dev(), m.ino())) {
                    bytes = bytes.saturating_add(m.len());
                }
                if f == "t" {
                    if let Some((p, _)) = cover(&id) {
                        if let Ok(m) = p.metadata() {
                            size = size.saturating_add(m.len());
                            if seen.insert((m.dev(), m.ino())) {
                                bytes = bytes.saturating_add(m.len());
                            }
                        }
                    }
                }
                rows.push(format!(
                    "{{\"id\":{},\"format\":{},\"bytes\":{size},\"modified\":{}}}",
                    json_string(&id),
                    json_string(f),
                    m.mtime()
                ));
            }
        }
    }
    if project_view {
        // Serialize view cleanup with the existing backend remove operation.
        let _jobs = jobs().lock().unwrap();
        if let Err(error) = media_view::reconcile(&data, &completed) {
            eprintln!("localyoutube: direct library view not updated: {error}");
        }
    }
    format!("{{\"uniqueBytes\":{bytes},\"files\":[{}]}}", rows.join(","))
}
// Fast ISO-BMFF structure check: bounded headers only, not full-file decoding.
fn complete_mp4(p: &std::path::Path) -> bool {
    let Ok(mut file) = File::open(p) else {
        return false;
    };
    let Ok(meta) = file.metadata() else {
        return false;
    };
    let len = meta.len();
    let (mut pos, mut ftyp, mut moov, mut mdat) = (0u64, false, false, false);
    for _ in 0..8192 {
        if pos == len {
            return ftyp && moov && mdat;
        }
        if len.saturating_sub(pos) < 8 || file.seek(SeekFrom::Start(pos)).is_err() {
            return false;
        }
        let mut h = [0u8; 8];
        if file.read_exact(&mut h).is_err() {
            return false;
        }
        let n = u32::from_be_bytes(h[..4].try_into().unwrap()) as u64;
        let size = match n {
            0 => len - pos,
            1 => {
                let mut extra = [0u8; 8];
                if file.read_exact(&mut extra).is_err() {
                    return false;
                }
                let n = u64::from_be_bytes(extra);
                if n < 16 {
                    return false;
                }
                n
            }
            n => n,
        };
        if size < 8 || size > len - pos {
            return false;
        }
        match &h[4..8] {
            b"ftyp" => ftyp = true,
            b"moov" => moov = true,
            b"mdat" => mdat = size > 8,
            _ => {}
        }
        pos += size;
    }
    false
}
fn busy(s: &str) -> bool {
    s.starts_with("downloading")
        || s.starts_with("stopping")
        || s.starts_with("pausing")
        || s == "queued"
}
fn resume_state(id: &str, f: &str, paused: bool) -> String {
    let n = partial_bytes(id, f);
    let label = if paused { "paused" } else { "stopped" };
    match recorded_total(&dir().join(id).join(f)) {
        Some(t) if t >= n && matches!(f, "a" | "t") => format!("{label} {n}/{t}"),
        _ => format!("{label} {n}"),
    }
}
fn status(id: &str, f: &str, st: &State) -> String {
    let key = format!("{id}/{f}");
    let current = st.lock().unwrap().get(&key).cloned();
    if let Some(s) = &current {
        if busy(s) {
            return s.clone();
        }
    }
    if find_format(id, f).is_some() {
        return "done".into();
    }
    if let Some(s) = current {
        if s != "done" {
            return s;
        }
    }
    if partial_bytes(id, f) > 0 {
        resume_state(id, f, true)
    } else {
        "idle".into()
    }
}
fn json_string(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}
fn launch(id: String, f: String, st: State, flag: Arc<AtomicU8>) {
    thread::spawn(move || {
        let result = run_download(&id, &f, &st, &flag);
        let k = format!("{id}/{f}");
        let mut j = jobs().lock().unwrap();
        let control = flag.load(Ordering::Acquire);
        j.active.remove(&k);
        let result = if control != 0 && result != "done" && find_format(&id, &f).is_none() {
            resume_state(&id, &f, control == 1)
        } else {
            result
        };
        st.lock().unwrap().insert(k, result);
        drain(&mut j, &st);
    });
}
fn drain(j: &mut Jobs, st: &State) {
    while j.active.len() < j.limit {
        let Some((id, f)) = j.queue.pop_front() else {
            break;
        };
        let key = format!("{id}/{f}");
        if find_format(&id, &f).is_some() {
            st.lock().unwrap().insert(key, "done".into());
            continue;
        }
        let flag = Arc::new(AtomicU8::new(0));
        j.active.insert(key.clone(), flag.clone());
        st.lock().unwrap().insert(key, "downloading".into());
        launch(id, f, st.clone(), flag);
    }
}
fn control(id: &str, f: &str, action: &str, st: &State) -> String {
    let key = format!("{id}/{f}");
    let mut j = jobs().lock().unwrap();
    if let Some(flag) = j.active.get(&key) {
        let code = if action == "pause" { 1 } else { 2 };
        let _ = flag.compare_exchange(0, code, Ordering::AcqRel, Ordering::Acquire);
        let state = if flag.load(Ordering::Acquire) == 1 {
            "pausing"
        } else {
            "stopping"
        };
        st.lock().unwrap().insert(key, state.into());
        return state.into();
    }
    if let Some(i) = j.queue.iter().position(|(a, b)| a == id && b == f) {
        j.queue.remove(i);
        let state = resume_state(id, f, action == "pause");
        st.lock().unwrap().insert(key, state.clone());
        return state;
    }
    status(id, f, st)
}
fn control_all(action: &str, st: &State) -> String {
    let mut j = jobs().lock().unwrap();
    let mut m = st.lock().unwrap();
    let code = if action == "pause" { 1 } else { 2 };
    while let Some((id, f)) = j.queue.pop_front() {
        m.insert(format!("{id}/{f}"), resume_state(&id, &f, code == 1));
    }
    for (key, flag) in &j.active {
        let _ = flag.compare_exchange(0, code, Ordering::AcqRel, Ordering::Acquire);
        m.insert(
            key.clone(),
            if flag.load(Ordering::Acquire) == 1 {
                "pausing"
            } else {
                "stopping"
            }
            .into(),
        );
    }
    "ok".into()
}
// Remove only an explicitly selected completed format, never a directory.
fn remove_saved(id: &str, f: &str, st: &State) -> String {
    let key = format!("{id}/{f}");
    let j = jobs().lock().unwrap();
    if j.active.keys().any(|k| k.starts_with(&format!("{id}/")))
        || j.queue.iter().any(|(a, _)| a == id)
    {
        return "error: stop pending downloads for this video first".into();
    }
    let Some((media, _)) = find_format(id, f) else {
        return "error: completed format not found".into();
    };
    let mut paths = vec![media];
    if f == "t" {
        if let Some((p, _)) = cover(id) {
            paths.push(p);
        }
    }
    if paths
        .iter()
        .any(|p| !safe_path(p) || !fs::symlink_metadata(p).is_ok_and(|m| m.is_file()))
    {
        return "error: unsafe media path".into();
    }
    // Unlink only this format's hardlink. Other formats sharing the inode survive.
    for p in paths {
        if let Err(e) = fs::remove_file(p) {
            return format!("error: {e}; refresh library to see remaining files");
        }
    }
    st.lock().unwrap().remove(&key);
    "ok".into()
}
fn cancel_partial(id: &str, f: &str, st: &State) -> String {
    let key = format!("{id}/{f}");
    let j = jobs().lock().unwrap();
    if j.active.contains_key(&key) || j.queue.iter().any(|(a, b)| a == id && b == f) {
        return "error: stop first".into();
    }
    let folder = dir().join(id).join(f);
    if !safe_path(&folder) {
        return "error: unsafe path".into();
    }
    if ["media.m4a", "media.mp4"]
        .iter()
        .any(|name| folder.join(name).is_file())
        && (f != "t" || find_format(id, f).is_some())
    {
        return "error: existing media is protected".into();
    }
    // Only remove known temporary output names. Never remove a finished media file or an arbitrary directory.
    if let Ok(entries) = fs::read_dir(&folder) {
        for e in entries.flatten() {
            let name = e.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("media.")
                && (name.ends_with(".part")
                    || name.ends_with(".ytdl")
                    || name.contains(".part-Frag"))
                && e.file_type().is_ok_and(|t| t.is_file())
                && safe_path(&e.path())
            {
                if let Err(e) = fs::remove_file(e.path()) {
                    return format!("error: {e}");
                }
            }
        }
    }
    if safe_path(&folder.join("total")) {
        let _ = fs::remove_file(folder.join("total"));
    }
    st.lock().unwrap().remove(&key);
    "idle".into()
}
fn jobs_json(st: &State) -> String {
    let j = jobs().lock().unwrap();
    let m = st.lock().unwrap();
    let mut keys: Vec<_> = m
        .iter()
        .filter(|(_, s)| {
            busy(s) || s.starts_with("paused") || s.starts_with("stopped") || s.starts_with("error")
        })
        .map(|(k, _)| k)
        .collect();
    keys.sort();
    let rows = keys
        .into_iter()
        .filter_map(|k| {
            let (id, f) = k.split_once('/')?;
            Some(format!(
                "{{\"id\":{},\"format\":{},\"status\":{}}}",
                json_string(id),
                json_string(f),
                json_string(&m[k])
            ))
        })
        .collect::<Vec<_>>()
        .join(",");
    format!(
        "{{\"limit\":{},\"active\":{},\"queued\":{},\"jobs\":[{}]}}",
        j.limit,
        j.active.len(),
        j.queue.len(),
        rows
    )
}
fn signal_group(pid: u32, signal: &str) {
    let _ = Command::new("/usr/bin/kill")
        .args([signal, "--", &format!("-{pid}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}
fn run_child(
    cmd: &mut Command,
    flag: &AtomicU8,
    mut progress: impl FnMut(&str),
) -> std::io::Result<std::process::ExitStatus> {
    // A separate process group includes downloader and its FFmpeg children.
    cmd.process_group(0);
    let mut child = cmd.spawn()?;
    let pid = child.id();
    let (tx, rx) = mpsc::channel::<String>();
    if let Some(o) = child.stdout.take() {
        thread::spawn(move || {
            for l in BufReader::new(o).lines().map_while(Result::ok) {
                if tx.send(l).is_err() {
                    break;
                }
            }
        });
    } else {
        drop(tx);
    }
    let mut stopping = None;
    loop {
        if flag.load(Ordering::Acquire) != 0 && stopping.is_none() {
            signal_group(pid, "-TERM");
            stopping = Some(Instant::now());
        }
        if let Some(t) = stopping {
            if t.elapsed() >= Duration::from_millis(800) {
                signal_group(pid, "-KILL");
                return child.wait();
            }
        }
        if let Ok(l) = rx.recv_timeout(Duration::from_millis(80)) {
            progress(&l);
        }
        if let Some(s) = child.try_wait()? {
            if stopping.is_some() {
                signal_group(pid, "-KILL");
            }
            for l in rx.try_iter() {
                progress(&l);
            }
            return Ok(s);
        }
        // Disconnected pipes should not cause a busy loop during merging.
        thread::sleep(Duration::from_millis(20));
    }
}

fn valid_id(s: &str) -> bool {
    s.len() == 11
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn dir() -> PathBuf {
    if let Ok(d) = std::env::var("LYT_DIR") {
        return PathBuf::from(d);
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join("LocalYoutube")
}

// Only original, browser-readable thumbnail types are served. Never serve arbitrary files.
fn cover_file(folder: &std::path::Path) -> Option<(PathBuf, &'static str)> {
    for (ext, mime) in [
        ("jpg", "image/jpeg"),
        ("jpeg", "image/jpeg"),
        ("png", "image/png"),
        ("webp", "image/webp"),
    ] {
        let p = folder.join(format!("cover.{ext}"));
        if !safe_path(&p) || !p.is_file() {
            continue;
        }
        let Ok(mut file) = File::open(&p) else {
            continue;
        };
        let Ok(meta) = file.metadata() else { continue };
        let len = meta.len();
        if !(16..=8 * 1024 * 1024).contains(&len) {
            continue;
        }
        let mut head = [0u8; 16];
        if file.read_exact(&mut head).is_err() {
            continue;
        }
        let valid = match ext {
            "jpg" | "jpeg" => {
                let mut tail = [0u8; 2];
                head.starts_with(&[0xff, 0xd8, 0xff])
                    && file.seek(SeekFrom::End(-2)).is_ok()
                    && file.read_exact(&mut tail).is_ok()
                    && tail == [0xff, 0xd9]
            }
            "png" => {
                let mut tail = [0u8; 12];
                head.starts_with(b"\x89PNG\r\n\x1a\n")
                    && file.seek(SeekFrom::End(-12)).is_ok()
                    && file.read_exact(&mut tail).is_ok()
                    && &tail[4..8] == b"IEND"
            }
            "webp" => {
                &head[..4] == b"RIFF"
                    && &head[8..12] == b"WEBP"
                    && u64::from(u32::from_le_bytes(head[4..8].try_into().unwrap())) + 8 == len
            }
            _ => false,
        };
        if valid {
            return Some((p, mime));
        }
    }
    None
}
fn cover(id: &str) -> Option<(PathBuf, &'static str)> {
    cover_file(&dir().join(id).join("t"))
}

// Only finished files match: yt-dlp keeps "<id>.<ext>.part" until complete.
fn find_format(id: &str, format: &str) -> Option<(PathBuf, &'static str)> {
    let ext = match format {
        "a" | "t" => "m4a",
        "v" | "h" => "mp4",
        _ => return None,
    };
    let p = dir().join(id).join(format).join(format!("media.{ext}"));
    if safe_path(&p)
        && p.is_file()
        && p.metadata().ok()?.len() > 0
        && complete_mp4(&p)
        && (format != "t" || cover(id).is_some())
    {
        Some((p, ext))
    } else {
        None
    }
}
fn preferred(id: &str) -> Option<&'static str> {
    FORMATS
        .iter()
        .copied()
        .find(|f| find_format(id, f).is_some())
}
fn find(id: &str) -> Option<(PathBuf, &'static str)> {
    find_format(id, preferred(id)?)
}
// Progressive MP4 first; use separate H.264/AAC streams if no combined file is offered.
// The lower-resolution fallback keeps the normal MP4 distinct from HD.
fn selector(format: &str, merge: bool, legacy_partial: bool) -> Option<&'static str> {
    match format {
        "a" | "t" => Some("bestaudio[ext=m4a]"),
        "v" if merge && !legacy_partial => {
            Some("best[ext=mp4]/bv[ext=mp4][vcodec^=avc1][height<=480]+ba[ext=m4a]")
        }
        "v" => Some("best[ext=mp4]"),
        "h" if merge => Some("bv[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/best[ext=mp4]"),
        _ => None,
    }
}

fn partial_bytes(id: &str, format: &str) -> u64 {
    fs::read_dir(dir().join(id).join(format))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            e.file_type().is_ok_and(|t| t.is_file())
                && e.file_name().to_string_lossy().ends_with(".part")
        })
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

fn parse_range(h: &str, len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    let r = h.trim().strip_prefix("bytes=")?;
    let (a, b) = r.split_once('-')?;
    let (s, e) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        if n == 0 {
            return None;
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let s: u64 = a.parse().ok()?;
        let e = if b.is_empty() {
            len - 1
        } else {
            b.parse::<u64>().ok()?.min(len - 1)
        };
        (s, e)
    };
    if s > e || s >= len {
        None
    } else {
        Some((s, e))
    }
}

fn origin_ok(o: &Option<String>, media: bool) -> bool {
    if media {
        o.as_deref()
            .is_none_or(|v| v == "https://www.youtube.com" || v == EXT_ORIGIN)
    } else {
        o.as_deref() == Some(EXT_ORIGIN)
    }
}
fn progress_file(folder: &std::path::Path, total: u64) -> std::io::Result<()> {
    let tmp = folder.join("total.tmp");
    let mut f = File::create(&tmp)?;
    write!(f, "{total}")?;
    f.sync_all()?;
    fs::rename(tmp, folder.join("total"))?;
    File::open(folder)?.sync_all()
}
fn recorded_total(folder: &std::path::Path) -> Option<u64> {
    fs::read_to_string(folder.join("total"))
        .ok()?
        .trim()
        .parse()
        .ok()
}

fn reply(s: &mut TcpStream, code: &str, ct: &str, body: &str) {
    let _ = write!(
        s,
        "HTTP/1.1 {code}\r\nContent-Type: {ct}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
}

// Disk streaming: only the requested range is read, 64 KiB at a time. Never the whole file.
fn serve(s: &mut TcpStream, id: &str, format: Option<&str>, range: Option<String>, head: bool) {
    media_seen(id, true);
    let chosen = match format {
        Some(f) => find_format(id, f),
        None => find(id),
    };
    let (p, e) = match chosen {
        Some(x) => x,
        None => return reply(s, "404 Not Found", "text/plain", "not saved"),
    };
    let ct = if e == "m4a" { "audio/mp4" } else { "video/mp4" };
    serve_file(s, p, ct, range, head);
}
fn serve_file(s: &mut TcpStream, p: PathBuf, ct: &str, range: Option<String>, head: bool) {
    let mut f = match File::open(&p) {
        Ok(f) => f,
        Err(_) => return reply(s, "404 Not Found", "text/plain", "open failed"),
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    if len == 0 {
        return reply(s, "404 Not Found", "text/plain", "empty");
    }
    let (st, a, b) = match range {
        None => ("200 OK", 0, len - 1),
        Some(r) => match parse_range(&r, len) {
            Some((a, b)) => ("206 Partial Content", a, b),
            None => {
                let _ = write!(s, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                return;
            }
        },
    };
    let n = b - a + 1;
    let cr = if st.starts_with("206") {
        format!("Content-Range: bytes {a}-{b}/{len}\r\n")
    } else {
        String::new()
    };
    if write!(s, "HTTP/1.1 {st}\r\nContent-Type: {ct}\r\nAccept-Ranges: bytes\r\nContent-Length: {n}\r\n{cr}Cache-Control: no-store\r\nCross-Origin-Resource-Policy: cross-origin\r\nConnection: close\r\n\r\n").is_err() {
        return;
    }
    if head || f.seek(SeekFrom::Start(a)).is_err() {
        return;
    }
    let mut left = n;
    let mut buf = [0u8; 65536];
    while left > 0 {
        let want = left.min(65536) as usize;
        let k = f.read(&mut buf[..want]).unwrap_or(0);
        if k == 0 || s.write_all(&buf[..k]).is_err() {
            break;
        }
        left -= k as u64;
    }
}

// Every queue entry is a manually requested download. No startup auto-resume.
fn download(id: &str, f: &str, st: &State) -> String {
    if find_format(id, f).is_some() {
        return "done".into();
    }
    if selector(f, hd(), false).is_none() {
        return "error: format unavailable".into();
    }
    if !safe_path(&dir().join(id).join(f)) {
        return "error: unsafe path".into();
    }
    let k = format!("{id}/{f}");
    let mut j = jobs().lock().unwrap();
    if j.active.contains_key(&k) || j.queue.iter().any(|(a, b)| a == id && b == f) {
        return status(id, f, st);
    }
    if j.queue.len() >= 64 {
        return "error: queue full".into();
    }
    {
        let mut m = st.lock().unwrap();
        if m.len() >= 256 {
            m.retain(|_, v| busy(v));
        }
        m.insert(k, "queued".into());
    }
    j.queue.push_back((id.to_owned(), f.to_owned()));
    drain(&mut j, st);
    status(id, f, st)
}
fn run_download(id: &str, f: &str, st: &State, flag: &AtomicU8) -> String {
    let folder = dir().join(id).join(f);
    let merge = hd();
    let legacy_partial = f == "v" && folder.join("media.mp4.part").is_file();
    let Some(sel) = selector(f, merge, legacy_partial) else {
        return "error: format unavailable".into();
    };
    if flag.load(Ordering::Acquire) != 0 {
        return "interrupted".into();
    }
    if find_format(id, f).is_some() {
        return "done".into();
    }
    if !safe_path(&folder) {
        return "error: unsafe path".into();
    }
    if let Err(e) = fs::create_dir_all(&folder) {
        return format!("error: {e}");
    }
    let key = format!("{id}/{f}");
    let id2 = id.to_owned();
    let f2 = f.to_owned();
    let sel2 = sel.to_owned();
    let st2 = st;
    let out = folder.join("media.%(ext)s");
    let url = format!("https://www.youtube.com/watch?v={id2}");
    let log = folder.join("download.log");
    if !safe_path(&log) {
        return "error: unsafe log path".into();
    }
    // Linux file lock is retained by the child through its inherited stderr.
    // Never truncate the existing log before acquiring the lock.
    let file = match fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(&log)
    {
        Ok(file) => file,
        Err(e) => {
            return format!("error: {e}");
        }
    };
    if file.try_lock().is_err() {
        return "error: another downloader owns this file; retry later".into();
    }
    let _ = file.set_len(0);
    let stderr = match file.try_clone() {
        Ok(f) => Stdio::from(f),
        Err(e) => {
            return format!("error: {e}");
        }
    };
    let mut cmd = Command::new("yt-dlp");
    cmd.arg("--ignore-config")
            .arg("--js-runtimes")
            .arg("deno")
            .arg("--socket-timeout")
            .arg("30")
            .arg("-f")
            .arg(&sel2)
            .arg("-o")
            .arg(&out)
            .arg("--continue")
            .arg("--part")
            .arg("--no-playlist")
            .arg("--newline")
            .arg("--no-overwrites")
            .arg("--progress-template")
            .arg("download:LYT:%(progress.downloaded_bytes)s/%(progress.total_bytes)s|%(progress.speed)s|%(progress.eta)s|%(info.vcodec)s|%(info.acodec)s")
            .arg("--progress-template").arg("postprocess:LYT_STAGE:%(progress.status)s")
            .arg("--progress")
            .arg(&url)
            .stdout(Stdio::piped())
            .stderr(stderr);
    if matches!(f2.as_str(), "v" | "h") && merge {
        cmd.arg("--merge-output-format").arg("mp4");
    }
    if f2 == "t" {
        let media = folder.join("media.m4a");
        let partial = folder.join("media.m4a.part");
        let cover_out = folder.join("cover.%(ext)s");
        if !safe_path(&media)
            || !safe_path(&partial)
            || ["jpg", "jpeg", "png", "webp"]
                .iter()
                .any(|e| !safe_path(&folder.join(format!("cover.{e}"))))
        {
            return "error: unsafe thumbnail output".into();
        }
        // Reuse an existing finished audio file if possible, without copying bytes.
        if !media.exists() && !partial.exists() {
            if let Some((source, _)) = find_format(&id2, "a") {
                let _ = fs::hard_link(source, &media);
            }
        }
        cmd.arg("--write-thumbnail")
            .arg("-o")
            .arg(format!("thumbnail:{}", cover_out.display()));
    }
    if flag.load(Ordering::Acquire) != 0 {
        return "interrupted".into();
    }
    let result = run_child(&mut cmd, flag, |l| {
        if flag.load(Ordering::Acquire) != 0 {
            return;
        }
        let text = if let Some(v) = l.trim().strip_prefix("LYT:") {
            let fields: Vec<_> = v.split('|').collect();
            let bytes = fields.first().copied().unwrap_or("");
            let speed = fields
                .get(1)
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| v.is_finite() && *v >= 0.0);
            let eta = fields.get(2).and_then(|v| v.parse::<u64>().ok());
            let stream = if matches!(f2.as_str(), "a" | "t") {
                "audio"
            } else if fields.get(3) == Some(&"none") {
                "audio stream"
            } else {
                "video stream"
            };
            if matches!(f2.as_str(), "a" | "t") {
                if let Some((_, total)) = bytes.split_once('/') {
                    if let Ok(total) = total.parse::<u64>() {
                        if recorded_total(&folder) != Some(total) {
                            let _ = progress_file(&folder, total);
                        }
                    }
                }
            }
            format!(
                "downloading {stream} {bytes}|{}|{}",
                speed.map(|v| format!("{v:.0}")).unwrap_or_default(),
                eta.map(|v| v.to_string()).unwrap_or_default()
            )
        } else if l.trim().starts_with("LYT_STAGE:") {
            "downloading processing".into()
        } else {
            return;
        };
        let mut m = st2.lock().unwrap();
        if flag.load(Ordering::Acquire) == 0 {
            m.insert(key.clone(), text);
        }
    });
    match result {
        Ok(s) if s.success() && find_format(id, f).is_some() => "done".into(),
        _ if flag.load(Ordering::Acquire) != 0 => "interrupted".into(),
        Err(e) => format!("error: {e}"),
        _ => {
            let mut reason = String::new();
            if let Ok(mut f) = File::open(&log) {
                let len = f.metadata().map(|m| m.len()).unwrap_or(0);
                let _ = f.seek(SeekFrom::Start(len.saturating_sub(16384)));
                let _ = f.take(16384).read_to_string(&mut reason);
            }
            let line = reason
                .lines()
                .rev()
                .find(|l| l.contains("ERROR"))
                .unwrap_or(if f2 == "t" && cover(&id2).is_none() {
                    "Thumbnail unavailable or incomplete; select the same format to retry."
                } else {
                    "Download interrupted; click again to resume."
                });
            format!("error: {}", line.chars().take(350).collect::<String>())
        }
    }
}
fn handle(s: TcpStream, st: State) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(30)));
    let mut w = match s.try_clone() {
        Ok(c) => c,
        Err(_) => return,
    };
    let mut rd = BufReader::new(s.take(8192));
    let mut line = String::new();
    if rd.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let mut p = line.split_whitespace();
    let (m, path) = match (p.next(), p.next()) {
        (Some(a), Some(b)) => (a.to_string(), b.to_string()),
        _ => return,
    };
    let (mut origin, mut range, mut host, mut api) = (None, None, String::new(), false);
    loop {
        let mut h = String::new();
        if rd.read_line(&mut h).unwrap_or(0) == 0 {
            return reply(
                &mut w,
                "400 Bad Request",
                "text/plain",
                "incomplete headers",
            );
        }
        if h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            let v = v.trim().to_string();
            match k.trim().to_ascii_lowercase().as_str() {
                "origin" => origin = Some(v),
                "range" => range = Some(v),
                "host" => host = v,
                "x-localyoutube" => api = v == "1",
                _ => {}
            }
        }
    }
    let seg: Vec<&str> = path
        .split('?')
        .next()
        .unwrap_or("")
        .trim_matches('/')
        .split('/')
        .collect();
    let media = seg.first() == Some(&"m");
    if host != format!("127.0.0.1:{}", port()) || !origin_ok(&origin, media) || (!media && !api) {
        return reply(&mut w, "403 Forbidden", "text/plain", "forbidden");
    }
    match (m.as_str(), seg.as_slice()) {
        ("POST", ["health"]) => reply(&mut w, "200 OK", "text/plain", "ok"),
        ("POST", ["all", action]) if matches!(*action, "pause" | "stop") => {
            let b = control_all(action, &st);
            reply(&mut w, "200 OK", "text/plain", &b)
        }
        ("POST", ["jobs"]) => reply(&mut w, "200 OK", "application/json", &jobs_json(&st)),
        ("POST", ["remove", id, f]) if valid_id(id) && FORMATS.contains(f) => {
            let b = remove_saved(id, f, &st);
            reply(&mut w, "200 OK", "text/plain", &b);
        }
        ("POST", ["library"]) => reply(&mut w, "200 OK", "application/json", &library_json()),
        ("POST", ["limit", n]) if matches!(*n, "1" | "2" | "3") => {
            let mut j = jobs().lock().unwrap();
            let value = n.parse().unwrap_or(2);
            if let Err(e) = save_limit(value) {
                return reply(&mut w, "200 OK", "text/plain", &format!("error: {e}"));
            }
            j.limit = value;
            drain(&mut j, &st);
            reply(&mut w, "200 OK", "text/plain", "ok");
        }
        ("POST", ["ctl", id, f, action])
            if valid_id(id)
                && FORMATS.contains(f)
                && matches!(*action, "pause" | "stop" | "cancel") =>
        {
            let b = if *action == "cancel" {
                cancel_partial(id, f, &st)
            } else {
                control(id, f, action, &st)
            };
            reply(&mut w, "200 OK", "text/plain", &b);
        }
        ("POST", ["fmt"]) => {
            let hd = hd();
            let b = format!(
                "[[\"a\",\"Audio (m4a)\"],[\"t\",\"Thumbnail + Audio\"],[\"v\",\"Video (mp4)\"]{}]",
                if hd {
                    ",[\"h\",\"Video HD (mp4)\"]"
                } else {
                    ""
                }
            );
            reply(&mut w, "200 OK", "application/json", &b)
        }
        ("POST", ["has", id]) if valid_id(id) => {
            let saved = FORMATS
                .iter()
                .copied()
                .filter(|f| find_format(id, f).is_some())
                .map(|f| format!("\"{f}\""))
                .collect::<Vec<_>>()
                .join(",");
            let b = format!(
                "{{\"saved\":{},\"token\":\"{}\",\"format\":\"{}\",\"seen\":{},\"formats\":[{}]}}",
                preferred(id).is_some(),
                token(),
                preferred(id).unwrap_or(""),
                media_seen(id, false),
                saved
            );
            reply(&mut w, "200 OK", "application/json", &b)
        }
        ("POST", ["seen", id]) if valid_id(id) => reply(
            &mut w,
            "200 OK",
            "text/plain",
            &media_seen(id, false).to_string(),
        ),
        ("POST", ["st", id, f]) if valid_id(id) && FORMATS.contains(f) => {
            let b = status(id, f, &st);
            reply(&mut w, "200 OK", "text/plain", &b)
        }
        ("GET" | "HEAD", ["m", t, id]) if *t == token() && valid_id(id) => {
            serve(&mut w, id, None, range, m == "HEAD")
        }
        ("GET" | "HEAD", ["m", t, id, f])
            if *t == token() && valid_id(id) && FORMATS.contains(f) =>
        {
            serve(&mut w, id, Some(f), range, m == "HEAD")
        }
        ("GET" | "HEAD", ["m", t, id, "t", "cover"]) if *t == token() && valid_id(id) => {
            match cover(id) {
                Some((p, mime)) if find_format(id, "t").is_some() => {
                    serve_file(&mut w, p, mime, range, m == "HEAD")
                }
                _ => reply(&mut w, "404 Not Found", "text/plain", "thumbnail not saved"),
            }
        }
        (_, ["m", ..]) => reply(&mut w, "403 Forbidden", "text/plain", "forbidden"),
        ("POST", ["dl", id, f]) if valid_id(id) && FORMATS.contains(f) => {
            let b = download(id, f, &st);
            reply(&mut w, "200 OK", "text/plain", &b)
        }
        _ => reply(&mut w, "404 Not Found", "text/plain", "not found"),
    }
}

fn main() {
    let port = port();
    let l = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("port {port}: {e}");
            std::process::exit(2);
        }
    };
    let _ = token();
    eprintln!(
        "localyoutube: http://127.0.0.1:{port}  files: {}",
        dir().display()
    );
    let st: State = Arc::new(Mutex::new(HashMap::new()));
    restore_partials(&st);
    if media_view::enabled(&dir()) {
        let _ = library_json();
    }
    let (tx, rx) = mpsc::sync_channel::<TcpStream>(16);
    let rx = Arc::new(Mutex::new(rx));
    for _ in 0..16 {
        let (st, rx) = (st.clone(), rx.clone());
        thread::spawn(move || loop {
            let c = { rx.lock().unwrap().recv() };
            match c {
                Ok(c) => handle(c, st.clone()),
                Err(_) => break,
            }
        });
    }
    for c in l.incoming().flatten() {
        let _ = tx.try_send(c);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_refresh_exposes_completed_audio_in_a_synthetic_local_view() {
        const CHILD: &str = "LYT_TEST_MEDIA_VIEW_CHILD";
        const ID: &str = "fixture_001";
        if std::env::var_os(CHILD).is_some() {
            assert!(dir()
                .parent()
                .and_then(std::path::Path::file_name)
                .and_then(std::ffi::OsStr::to_str)
                .is_some_and(|name| name.starts_with("lyt-view-library-test-")));
            assert!(library_json().contains(r#""format":"a""#));
            return;
        }
        let root =
            std::env::temp_dir().join(format!("lyt-view-library-test-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        struct Cleanup(PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = Cleanup(root.clone());
        let data = root.join(".data");
        let format = data.join(ID).join("a");
        fs::create_dir_all(&format).unwrap();
        // Structural headers only: deliberately no audio/video samples.
        let source = format.join("media.m4a");
        fs::write(&source, b"\0\0\0\x08ftyp\0\0\0\x08moov\0\0\0\x09mdatx").unwrap();
        let ran = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "tests::library_refresh_exposes_completed_audio_in_a_synthetic_local_view",
            ])
            .env_clear()
            .env(CHILD, "1")
            .env("LYT_DIR", &data)
            .output()
            .unwrap();
        assert!(ran.status.success(), "{:?}", ran);
        let direct = root
            .join("Audio")
            .join("LocalYoutube [fixture_001] - Audio.m4a");
        let before = source.metadata().unwrap();
        let after = direct
            .metadata()
            .expect("library refresh should expose completed audio");
        assert_eq!((before.dev(), before.ino()), (after.dev(), after.ino()));
    }
    #[test]
    fn format_selection() {
        assert_eq!(selector("t", false, false), selector("a", false, false));
        assert_eq!(selector("v", false, false), Some("best[ext=mp4]"));
        assert_eq!(selector("v", true, true), Some("best[ext=mp4]"));
        assert!(selector("v", true, false)
            .unwrap()
            .contains("[height<=480]+ba[ext=m4a]"));
        assert!(selector("h", true, false).unwrap().contains("+ba[ext=m4a]"));
        assert!(selector("h", false, false).is_none());
        assert!(selector("x", true, false).is_none());
    }
    #[test]
    fn structure_check() {
        let p = std::env::temp_dir().join(format!(
            "lyt-structure-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let mut data = Vec::new();
        for kind in [b"ftyp", b"moov", b"mdat"] {
            data.extend_from_slice(&12u32.to_be_bytes());
            data.extend_from_slice(kind);
            data.extend_from_slice(&[0; 4]);
        }
        fs::write(&p, &data).unwrap();
        assert!(complete_mp4(&p));
        fs::write(&p, &data[..data.len() - 1]).unwrap();
        assert!(!complete_mp4(&p));
        fs::remove_file(p).unwrap();
    }
    #[test]
    fn process_control() {
        let flag = Arc::new(AtomicU8::new(0));
        let other = flag.clone();
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "sleep 30 & wait"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let start = Instant::now();
        let t = thread::spawn(move || {
            thread::sleep(Duration::from_millis(150));
            other.store(2, Ordering::Release);
        });
        let result = run_child(&mut cmd, &flag, |_| {}).unwrap();
        t.join().unwrap();
        assert!(!result.success());
        assert!(start.elapsed() < Duration::from_secs(3));
    }
    #[test]
    fn ids() {
        assert!(valid_id("dQw4w9WgXcQ"));
        assert!(!valid_id("../etc/pass"));
        assert!(!valid_id("short"));
    }
    #[test]
    fn auth() {
        assert!(origin_ok(&Some(EXT_ORIGIN.into()), false));
        assert!(!origin_ok(&None, false));
        assert!(!origin_ok(&Some("https://www.youtube.com".into()), false));
        assert!(!origin_ok(&Some("chrome-extension://other".into()), false));
        assert!(origin_ok(&None, true));
        assert!(!origin_ok(&Some("https://example.com".into()), true));
        assert_eq!(token().len(), 32);
        assert!(token().bytes().all(|c| c.is_ascii_hexdigit()));
    }
    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-9", 100), Some((0, 9)));
        assert_eq!(parse_range("bytes=90-", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=0-999", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=5-2", 100), None);
        assert_eq!(parse_range("bytes=0-1,3-4", 100), None);
        assert_eq!(parse_range("bytes=-0", 100), None);
    }
}
