// ==UserScript==
// @name         YESKO yt-dlp Command Builder
// @namespace    yesko
// @version      1.0.0
// @author       Yesunbileg
// @description  Preview and copy strict yt-dlp commands for Linux. Never runs commands in the browser.
// @match        *://*/*
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @noframes
// @inject-into  page
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';
  // ── Defaults and persisted preferences ──
  const DEFAULTS = {
    mode: 'audio',
    videoSource: 'adaptive',
    audio: 'opus',
    quality: '1080',
    container: 'mkv',
    thumbnail: true,
    thumbnailQuality: 'hq',
    metadata: true,
    lyrics: false,
    lyricsLanguage: '',
    audioQuality: '192'
  };
  const ALLOWED = {
    audioQuality: ['64', '96', '128', '160', '192', '256', '320', 'best'],
    mode: ['audio', 'video'],
    videoSource: ['adaptive', 'combined'],
    audio: ['opus', 'mp3'],
    quality: ['best', '2160', '1440', '1080', '720', '480', '360'],
    container: ['mp4', 'webm', 'mkv'],
    thumbnailQuality: ['maxres', 'sd', 'hq', 'mq', 'default']
  };
  const KEY = 'yesko_media_v3';
  const FOLDER_PICKER_TITLE = 'Choose download folder';
  const FOLDER_PICKER_START = '/mnt/work/MEDIA/';
  // Leave room for IDs, temporary extensions, and UTF-8 punctuation replacements.
  const OUTPUT_NAME_TEMPLATE = '%(title).64B [%(id)s].%(ext)s';
  const PLAYLIST_OUTPUT_TEMPLATE = `%(playlist_title,playlist_id|Playlist).64B/%(playlist_index)03d - ${OUTPUT_NAME_TEMPLATE}`;
  // Bound waiting for the player; unknown caption tracks require an explicit language.
  const CAPTION_WAIT_MS = 4000;
  // v4.0.1: the small preview picture always exists for every video (maxres/sd do not).
  const PREVIEW_THUMBNAIL = 'mq';
  let preferences = { ...DEFAULTS };
  let storageWarning = '';
  try {
    const stored = GM_getValue(KEY, null);
    if (stored && typeof stored === 'object') {
      for (const key of Object.keys(DEFAULTS)) {
        const valid =
          key === 'lyricsLanguage'
            ? typeof stored[key] === 'string' && /^[A-Za-z0-9_-]{0,32}$/.test(stored[key])
            : ALLOWED[key]
              ? ALLOWED[key].includes(stored[key])
              : typeof stored[key] === 'boolean';
        if (valid) preferences[key] = stored[key];
      }
      if (!stored.container && stored.compatibility) {
        preferences.container = stored.compatibility === 'compatible' ? 'mp4' : 'mkv';
      }
    } else {
      for (const key of ['mode', 'quality', 'thumbnail']) {
        const value = GM_getValue(`yesko_dl_${key}`, DEFAULTS[key]);
        if (ALLOWED[key] ? ALLOWED[key].includes(value) : typeof value === 'boolean')
          preferences[key] = value;
      }
    }
  } catch {
    storageWarning = 'Preferences could not be loaded. Using defaults.';
  }

  let host,
    shadow,
    dialog,
    form,
    sourceTitle,
    sourceHost,
    preview,
    status,
    commandIssue,
    toast,
    copyButton,
    audioRow,
    videoRows,
    audioFormatRow,
    videoFormatRow,
    videoSourceRow,
    thumbnailQualityRow,
    lyricsLanguageRow,
    lyricsLanguageSelect,
    lyricsRow;
  let toastTimer = null;
  let copied = false;
  let selectedLyricsLanguage = '';
  let activeTab = 'advanced';
  let opened = false,
    busy = false,
    playlist = false,
    source = null,
    previousFocus = null,
    revision = 0;
  let captionWait = { id: '', since: 0 };
  const quote = (value) => "'" + String(value).replace(/'/g, "'\\''") + "'";

  // ── Current media source and media metadata ──
  function textValue(value) {
    if (!value) return '';
    if (typeof value.simpleText === 'string') return value.simpleText;
    if (Array.isArray(value.runs)) return value.runs.map((run) => run?.text || '').join('');
    return '';
  }
  const YOUTUBE_THUMBNAILS = {
    maxres: 'maxresdefault.jpg',
    sd: 'sddefault.jpg',
    hq: 'hqdefault.jpg',
    mq: 'mqdefault.jpg',
    default: 'default.jpg'
  };
  function youtubeThumbnailURL(videoId, quality = preferences.thumbnailQuality) {
    const file = YOUTUBE_THUMBNAILS[quality];
    return file && /^[A-Za-z0-9_-]{11}$/.test(videoId || '')
      ? `https://i.ytimg.com/vi/${videoId}/${file}`
      : '';
  }
  function youtubeThumbnailFiles(quality = preferences.thumbnailQuality) {
    const file = YOUTUBE_THUMBNAILS[quality];
    if (!file) throw new Error('Choose a valid YouTube image quality.');
    return [file];
  }
  function checkedVideoId(id) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error('Invalid YouTube video ID.');
    return id;
  }
  function subtitleInfoFor(videoId) {
    if (!videoId) return { state: 'unknown', languages: [] };
    try {
      const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
      const player = page.document?.getElementById('movie_player');
      const candidates = [player?.getPlayerResponse?.(), page.ytInitialPlayerResponse];
      let response = null;
      for (const candidate of candidates) {
        if (candidate?.videoDetails?.videoId === videoId) {
          response = candidate;
          break;
        }
      }
      if (!response) {
        // v4.0.1: never stay in "loading" forever. After a short wait, fall back to "unknown".
        if (captionWait.id !== videoId) captionWait = { id: videoId, since: Date.now() };
        return Date.now() - captionWait.since > CAPTION_WAIT_MS
          ? { state: 'unknown', languages: [] }
          : { state: 'loading', languages: [] };
      }
      captionWait = { id: '', since: 0 };
      const renderer = response?.captions?.playerCaptionsTracklistRenderer;
      if (!renderer) return { state: 'none', languages: [] };

      const seen = new Set();
      const languages = [];
      const add = (code, label, original = false) => {
        code = String(code || '').trim();
        if (!/^[A-Za-z0-9_-]{1,32}$/.test(code) || code === 'live_chat' || seen.has(code)) return;
        seen.add(code);
        languages.push({ code, label: String(label || code), original });
      };

      for (const track of renderer.captionTracks || []) {
        const baseCode = String(track?.languageCode || '').trim();
        const code =
          track?.kind === 'asr' && baseCode && !baseCode.endsWith('-orig')
            ? `${baseCode}-orig`
            : baseCode;
        const name = textValue(track?.name) || baseCode || code;
        add(
          code,
          `${name} (${code})${track?.kind === 'asr' ? ' · Original auto' : ' · Original'}`,
          true
        );
      }
      for (const language of renderer.translationLanguages || []) {
        const code = String(language?.languageCode || '').trim();
        const name = textValue(language?.languageName) || code;
        add(code, `${name} (${code}) · Translated`);
      }
      return { state: languages.length ? 'available' : 'none', languages };
    } catch {
      return { state: 'unknown', languages: [] };
    }
  }
  function chooseLyricsLanguage(languages) {
    const codes = languages.map((language) => language.code);
    if (preferences.lyricsLanguage && codes.includes(preferences.lyricsLanguage))
      return preferences.lyricsLanguage;
    const original = languages.find((language) => language.original)?.code;
    if (original) return original;
    if (codes.includes('en')) return 'en';
    const english = codes.find((code) => /^en(?:-|$)/.test(code));
    return english || codes[0] || preferences.lyricsLanguage || 'en';
  }
  function lyricsLanguageForCommand(allItems = false) {
    if (allItems) return 'en,mn';
    if (source?.captionState === 'loading') throw new Error('Caption tracks are still loading.');
    if (source?.captionState === 'none')
      throw new Error('This item has no captions. Turn off Captions to copy the media command.');
    const code = selectedLyricsLanguage || preferences.lyricsLanguage;
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(code || ''))
      throw new Error('Choose a caption language in Download options, or turn off Captions.');
    if (
      source?.captionState === 'available' &&
      !source.subtitleLanguages.some((track) => track.code === code)
    )
      throw new Error('Choose an available caption language.');
    return code;
  }

  function checkedURL(value) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Choose an HTTP(S) media page without credentials in its URL.');
    return url.href;
  }

  function addSubtitles(args, language) {
    if (!/^[A-Za-z0-9_-]{1,32}(?:,[A-Za-z0-9_-]{1,32})*$/.test(language || ''))
      throw new Error('Choose a caption language.');
    args.push(
      '--write-subs',
      '--write-auto-subs',
      '--sub-langs',
      language,
      '--sub-format',
      'best',
      '--convert-subs',
      'srt'
    );
  }

  // ── Argument construction and shell generation ──
  function argumentsFor(settings, allItems, url, lyricsLanguage) {
    const args = ['yt-dlp', '--ignore-config', allItems ? '--yes-playlist' : '--no-playlist'];
    if (settings.mode === 'audio') {
      args.push(
        '-f',
        'ba',
        '-x',
        '--audio-format',
        settings.audio,
        '--audio-quality',
        settings.audioQuality === 'best' ? '0' : `${settings.audioQuality}K`
      );
    } else {
      const limit = settings.quality === 'best' ? '' : `[height<=${settings.quality}]`;
      const videoExt = settings.container === 'mkv' ? '' : `[ext=${settings.container}]`;
      const audioExt =
        settings.container === 'mkv' ? '' : settings.container === 'mp4' ? '[ext=m4a]' : '[ext=webm]';
      const format =
        settings.videoSource === 'combined'
          ? `b${videoExt}${limit}`
          : `bv*${videoExt}${limit}+ba${audioExt}`;
      args.push(
        '-f',
        format,
        '--merge-output-format',
        settings.container,
        '--remux-video',
        settings.container
      );
    }
    if (settings.thumbnail)
      args.push(
        settings.mode === 'video' && settings.container === 'webm'
          ? '--write-thumbnail'
          : '--embed-thumbnail',
        '--convert-thumbnails',
        'jpg'
      );
    if (settings.metadata) args.push('--embed-metadata');
    if (settings.lyrics) {
      addSubtitles(args, lyricsLanguage);
      if (settings.mode === 'video' && settings.container !== 'webm') args.push('--embed-subs');
    }
    args.push('-o', allItems ? PLAYLIST_OUTPUT_TEMPLATE : OUTPUT_NAME_TEMPLATE);
    args.push('--', checkedURL(url));
    return args;
  }

  function standaloneArguments(kind, allItems, url, lyricsLanguage) {
    // v4.0.1: --ignore-no-formats-error, so thumbnail/info/subtitles still work when YouTube returns no formats.
    const args = [
      'yt-dlp',
      '--ignore-config',
      allItems ? '--yes-playlist' : '--no-playlist',
      '--skip-download',
      '--ignore-no-formats-error',
      '--extractor-args',
      'youtube:skip=hls,dash'
    ];
    if (kind === 'thumbnail') args.push('--write-thumbnail', '--convert-thumbnails', 'jpg');
    else if (kind === 'metadata') args.push('--write-info-json');
    else if (kind === 'lyrics') addSubtitles(args, lyricsLanguage);
    else throw new Error('Unknown download option.');
    args.push('-o', allItems ? PLAYLIST_OUTPUT_TEMPLATE : OUTPUT_NAME_TEMPLATE);
    args.push('--', checkedURL(url));
    return args;
  }

  function dependenciesForArguments(args, timeoutSeconds = 0) {
    const tools = new Set(['yt-dlp', 'zenity']);
    if (timeoutSeconds) tools.add('timeout');
    const ffmpegFlags = new Set([
      '-x',
      '--merge-output-format',
      '--remux-video',
      '--embed-thumbnail',
      '--convert-thumbnails',
      '--embed-metadata',
      '--convert-subs',
      '--embed-subs'
    ]);
    if (args.some((arg) => ffmpegFlags.has(arg))) tools.add('ffmpeg');
    return [...tools];
  }
  function folderShellCommand(body, tools) {
    const dependencies = [...new Set([...tools, 'zenity'])].join(' ');
    // v4.0.1: the body is wrapped in { ...; } so that "Cancel" in the folder picker stops EVERYTHING.
    return `( for YESKO_DL_TOOL in ${dependencies}; do command -v "$YESKO_DL_TOOL" >/dev/null 2>&1 || { printf 'Missing dependency: %s\\n' "$YESKO_DL_TOOL" >&2; exit 127; }; done; YESKO_STATE_DIR="\${XDG_STATE_HOME:-$HOME/.local/state}/yesko-media-downloader"; YESKO_LAST_FILE="$YESKO_STATE_DIR/last-folder"; YESKO_PICK_START=${quote(FOLDER_PICKER_START)}; if [ -s "$YESKO_LAST_FILE" ]; then YESKO_SAVED_DIR="$(cat "$YESKO_LAST_FILE")"; [ -d "$YESKO_SAVED_DIR" ] && YESKO_PICK_START="$YESKO_SAVED_DIR/"; fi; YESKO_DL_DIR="$(zenity --file-selection --directory --title=${quote(FOLDER_PICKER_TITLE)} --filename="$YESKO_PICK_START")" && [ -n "$YESKO_DL_DIR" ] && mkdir -p "$YESKO_STATE_DIR" && printf '%s\\n' "$YESKO_DL_DIR" > "$YESKO_LAST_FILE" && { ${body}; } )`;
  }
  function shellCommand(args, timeoutSeconds = 0) {
    const serialized = args.map(quote);
    serialized.splice(serialized.length - 2, 0, '-P', '"$YESKO_DL_DIR"');
    const runner = timeoutSeconds
      ? `timeout ${timeoutSeconds}s ${serialized.join(' ')}`
      : serialized.join(' ');
    return folderShellCommand(runner, dependenciesForArguments(args, timeoutSeconds));
  }

  function command() {
    const language = preferences.lyrics ? lyricsLanguageForCommand(playlist) : '';
    return shellCommand(argumentsFor(preferences, playlist, source.url, language));
  }

  function standaloneCommand(kind) {
    if (kind === 'thumbnail' && !playlist && source?.videoId) {
      const id = checkedVideoId(source.videoId);
      const [file] = youtubeThumbnailFiles();
      const body = `YESKO_TMP="$(mktemp "$YESKO_DL_DIR/.yesko-thumb.XXXXXX")" || exit 1; trap 'rm -f -- "$YESKO_TMP"' EXIT; YESKO_OUT="$YESKO_DL_DIR/${id}-${file}"; timeout 25s curl --fail --silent --show-error --location --connect-timeout 10 --max-time 20 -o "$YESKO_TMP" -- "https://i.ytimg.com/vi/${id}/${file}" && [ -s "$YESKO_TMP" ] && mv -- "$YESKO_TMP" "$YESKO_OUT" && printf 'Saved %s\\n' "$YESKO_OUT" >&2`;
      return folderShellCommand(body, ['curl', 'timeout', 'mktemp', 'mv']);
    }
    // v4.0.1: no timeout for playlists (45s used to kill them half way).
    const timeoutSeconds = playlist ? 0 : kind === 'thumbnail' ? 60 : 45;
    return shellCommand(
      standaloneArguments(
        kind,
        playlist,
        source.url,
        kind === 'lyrics' ? lyricsLanguageForCommand(playlist) : ''
      ),
      timeoutSeconds
    );
  }

  function clipboardContentCommand(kind) {
    const url = quote(checkedURL(source.url));
    const missing = (tools) =>
      `for YESKO_DL_TOOL in ${tools}; do command -v "$YESKO_DL_TOOL" >/dev/null 2>&1 || { printf 'Missing dependency: %s\\n' "$YESKO_DL_TOOL" >&2; exit 127; }; done`;

    if (kind === 'thumbnail') {
      const youtubeThumbnail =
        /(^|\.)youtube\.com$/.test(source?.hostname || '') || source?.hostname === 'youtu.be';
      if (youtubeThumbnail && source?.videoId) {
        const id = checkedVideoId(source.videoId);
        const [file] = youtubeThumbnailFiles();
        return `( ${missing('curl wl-copy mktemp timeout')}; YESKO_TMP="$(mktemp -d)" || exit 1; trap 'rm -rf -- "$YESKO_TMP"' EXIT; YESKO_FILE="$YESKO_TMP/thumbnail.jpg"; printf 'Fetching thumbnail...\\n' >&2; timeout 25s curl --fail --silent --show-error --location --connect-timeout 10 --max-time 20 -o "$YESKO_FILE" -- "https://i.ytimg.com/vi/${id}/${file}" && [ -s "$YESKO_FILE" ] && wl-copy --type image/jpeg < "$YESKO_FILE" && printf 'Copied.\\n' >&2 )`;
      }
      return `( ${missing('yt-dlp ffmpeg wl-copy mktemp find timeout')}; YESKO_TMP="$(mktemp -d)" || exit 1; trap 'rm -rf "$YESKO_TMP"' EXIT; printf 'Fetching thumbnail...\\n' >&2; timeout 60s yt-dlp --ignore-config --socket-timeout 10 --retries 1 --extractor-retries 1 --extractor-args 'youtube:skip=hls,dash' --no-playlist --skip-download --ignore-no-formats-error --write-thumbnail --convert-thumbnails jpg -o "$YESKO_TMP/%(id)s.%(ext)s" -- ${url} >/dev/null || { YESKO_RC=$?; if [ "$YESKO_RC" -eq 124 ]; then printf 'Thumbnail request timed out.\\n' >&2; else printf 'Thumbnail download failed.\\n' >&2; fi; exit "$YESKO_RC"; }; YESKO_FILE="$(find "$YESKO_TMP" -maxdepth 1 -type f -name '*.jpg' -print -quit)"; [ -n "$YESKO_FILE" ] || { printf 'Thumbnail file was not created.\\n' >&2; exit 1; }; wl-copy --type image/jpeg < "$YESKO_FILE" && printf 'Copied.\\n' >&2 )`;
    }

    if (kind === 'metadata') {
      return `( ${missing('yt-dlp wl-copy mktemp timeout')}; YESKO_TMP="$(mktemp -d)" || exit 1; trap 'rm -rf "$YESKO_TMP"' EXIT; YESKO_JSON="$YESKO_TMP/metadata.json"; printf 'Fetching metadata...\\n' >&2; timeout 45s yt-dlp --ignore-config --socket-timeout 10 --retries 1 --extractor-retries 1 --extractor-args 'youtube:skip=hls,dash' --no-playlist --skip-download --ignore-no-formats-error --dump-single-json -- ${url} > "$YESKO_JSON" || { YESKO_RC=$?; if [ "$YESKO_RC" -eq 124 ]; then printf 'Metadata request timed out.\\n' >&2; else printf 'Metadata download failed.\\n' >&2; fi; exit "$YESKO_RC"; }; [ -s "$YESKO_JSON" ] || { printf 'Metadata response was empty.\\n' >&2; exit 1; }; wl-copy --type 'text/plain;charset=utf-8' < "$YESKO_JSON" && printf 'Copied.\\n' >&2 )`;
    }

    const available = source?.subtitleLanguages || [];
    const language = lyricsLanguageForCommand(false);
    const selected = language ? available.find((item) => item.code === language) : null;
    const original = available.find((item) => item.original);
    const retryHint =
      selected && !selected.original && original ? ` Try Original: ${original.code}` : '';
    const languageArgs = `--sub-langs ${quote(language)}`;
    const displayArg = quote(selected?.label || language);
    const failMessage = quote(
      language
        ? `Subtitle download failed for language ${language}.${retryHint}`
        : 'Subtitle download failed.'
    );
    const timeoutMessage = quote(
      language
        ? `Subtitle request timed out for language ${language}.${retryHint}`
        : 'Subtitle request timed out.'
    );
    const noFileMessage = quote(
      language
        ? `Subtitle file was not created for language ${language}.`
        : 'Subtitle file was not created.'
    );
    const noTextMessage = quote(
      language
        ? `Subtitle track contained no text for language ${language}.`
        : 'Subtitle track contained no text.'
    );
    const srtCleaner = quote(
      `function emit(s, t) { t=s; sub(/\\r$/, "", t); gsub(/<[^>]*>/, "", t); if (t ~ /^[[:space:]]*$/ || t == "WEBVTT" || t ~ /^Kind:/ || t ~ /^Language:/) return; if (t != prev) { print t; prev=t } } { line=$0; sub(/\\r$/, "", line); if (pending != "") { if (line ~ /-->/) { pending=""; next } emit(pending); pending="" } if (line ~ /^[[:space:]]*$/) next; if (line ~ /^[0-9]+$/) { pending=line; next } if (line ~ /-->/ || line == "WEBVTT" || line ~ /^Kind:/ || line ~ /^Language:/) next; emit(line) } END { if (pending != "") emit(pending) }`
    );
    return `( ${missing('yt-dlp ffmpeg wl-copy mktemp find awk timeout')}; YESKO_URL=${url}; YESKO_TMP="$(mktemp -d)" || exit 1; trap 'rm -rf "$YESKO_TMP"' EXIT; YESKO_TEXT="$YESKO_TMP/lyrics.txt"; printf 'Fetching %s captions...\\n' ${displayArg} >&2; timeout 45s yt-dlp --ignore-config --socket-timeout 10 --retries 1 --extractor-retries 1 --fragment-retries 1 --extractor-args 'youtube:skip=hls,dash' --no-playlist --skip-download --ignore-no-formats-error --write-subs --write-auto-subs ${languageArgs} --sub-format best --convert-subs srt -o "$YESKO_TMP/%(id)s.%(ext)s" -- "$YESKO_URL" >/dev/null || { YESKO_RC=$?; if [ "$YESKO_RC" -eq 124 ]; then printf '%s\\n' ${timeoutMessage} >&2; else printf '%s\\n' ${failMessage} >&2; fi; exit "$YESKO_RC"; }; YESKO_FILE="$(find "$YESKO_TMP" -maxdepth 1 -type f -name '*.srt' -print -quit)"; [ -n "$YESKO_FILE" ] || { printf '%s\\n' ${noFileMessage} >&2; exit 1; }; printf 'Cleaning subtitle text...\\n' >&2; awk ${srtCleaner} "$YESKO_FILE" > "$YESKO_TEXT" || exit $?; [ -s "$YESKO_TEXT" ] || { printf '%s\\n' ${noTextMessage} >&2; exit 1; }; wl-copy --type 'text/plain;charset=utf-8' < "$YESKO_TEXT" && printf 'Copied.\\n' >&2 )`;
  }

  // ── Controls and dialog construction ──
  function node(tag, text, attrs = {}) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    return element;
  }
  function icon(name) {
    const paths = {
      close: ['M6 6l12 12M18 6L6 18'],
      audio: [
        'M9 18V5l11-2v13',
        'M9 5l11-2v4L9 9',
        'M9 18c0 2-5 3-5 0s5-3 5 0M20 16c0 2-5 3-5 0s5-3 5 0'
      ],
      video: ['M3 6h12v12H3z', 'M15 10l6-4v12l-6-4z'],
      copy: ['M8 7h12v14H8z', 'M16 7V3H4v14h4'],
      terminal: ['M4 5l6 6-6 6', 'M13 18h8'],
      settings: [
        'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
        'M10 2h4l1 3 3 1 3-1 2 4-2 2v3l2 2-2 4-3-1-3 1-1 3h-4l-1-3-3-1-3 1-2-4 2-2v-3L1 9l2-4 3 1 3-1z'
      ]
    };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({
      viewBox: '0 0 24 24',
      class: 'icon',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.7',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }))
      svg.setAttribute(key, value);
    for (const d of paths[name]) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }
  function button(text, action, className = '') {
    const element = node('button', text, { type: 'button', class: className });
    element.addEventListener('click', action);
    return element;
  }
  function save() {
    try {
      GM_setValue(KEY, preferences);
      storageWarning = '';
    } catch {
      storageWarning = 'This choice works now, but preferences could not be saved.';
    }
  }
  function changed() {
    copied = false;
    revision++;
    save();
    render();
    message(storageWarning);
  }
  function selectRow(label, key, options) {
    const row = node('label', '', { class: 'row' });
    row.append(node('span', label));
    const select = node('select', '', { 'aria-label': label, 'data-setting': key });
    for (const [value, text] of options) select.append(node('option', text, { value }));
    select.value = preferences[key];
    select.addEventListener('change', () => {
      preferences[key] = select.value;
      changed();
    });
    row.append(select);
    return row;
  }
  function lyricsLanguageControl() {
    const row = node('label', '', { class: 'row lyrics-language-row' });
    row.append(node('span', 'Caption language'));
    lyricsLanguageSelect = node('select', '', { 'aria-label': 'Caption language' });
    lyricsLanguageSelect.addEventListener('change', () => {
      selectedLyricsLanguage = lyricsLanguageSelect.value;
      preferences.lyricsLanguage = selectedLyricsLanguage;
      changed();
    });
    row.append(lyricsLanguageSelect);
    return row;
  }
  function qualitySlider(key, choices, labelFor) {
    const wrapper = node('label', '', { class: 'quality-slider' });
    const heading = node('div', '', { class: 'slider-heading' });
    const output = node('output', '', { id: `${key}-value` });
    heading.append(node('span', 'Quality'), output);

    const track = node('div', '', { class: 'slider-track-wrap' });
    const input = node('input', '', {
      type: 'range',
      min: '0',
      max: String(choices.length - 1),
      step: '1',
      'aria-label': `${key === 'quality' ? 'Video' : 'Audio'} quality`,
      'data-slider': key
    });
    input.value = String(Math.max(0, choices.indexOf(preferences[key])));

    const stops = node('div', '', { class: 'slider-stops', 'aria-hidden': 'true' });
    choices.forEach((choice, index) => {
      const stop = node('span', '', { class: 'slider-stop' });
      stop.style.left = `${(index / (choices.length - 1)) * 100}%`;
      stop.dataset.index = String(index);
      stops.append(stop);
    });

    const update = () => {
      const index = Number(input.value);
      output.textContent = labelFor(preferences[key]);
      input.setAttribute('aria-valuetext', output.textContent);
      input.style.setProperty('--fill', `${(index / (choices.length - 1)) * 100}%`);
      for (const stop of stops.children) {
        stop.classList.toggle('active', Number(stop.dataset.index) === index);
      }
    };
    input.addEventListener('input', () => {
      preferences[key] = choices[Number(input.value)];
      update();
      changed();
    });
    update();

    track.append(stops, input);
    const ends = node('div', '', { class: 'slider-ends' });
    ends.append(
      node('span', labelFor(choices[0])),
      node('span', labelFor(choices[choices.length - 1]))
    );
    wrapper.append(heading, track, ends);
    return wrapper;
  }
  function toggle(label, key) {
    const row = node('label', '', { class: 'row toggle' });
    row.append(node('span', label));
    const input = node('input', '', { type: 'checkbox', 'data-setting': key });
    input.checked = preferences[key];
    input.addEventListener('change', () => {
      preferences[key] = input.checked;
      changed();
    });
    row.append(input);
    return row;
  }
  function advancedActionRow(label, key, kind) {
    const row = node('div', '', { class: 'row advanced-action' });
    row.append(node('span', label));

    const controls = node('div', '', { class: 'advanced-controls' });
    const switchLabel = node('label', '', { class: 'toggle switch-only' });
    const input = node('input', '', { type: 'checkbox', 'data-setting': key, 'aria-label': label });
    input.checked = preferences[key];
    input.addEventListener('change', () => {
      preferences[key] = input.checked;
      changed();
    });
    switchLabel.append(input);

    const downloadCommand = button('', () => copyStandalone(kind, label), 'row-copy');
    downloadCommand.append(icon('terminal'));
    downloadCommand.setAttribute('aria-label', `Copy ${label} download command`);
    downloadCommand.title = `Copy ${label} download command`;

    const clipboardCommand = button(
      '',
      () => copyClipboardContent(kind, label),
      'row-copy content-copy'
    );
    clipboardCommand.append(icon('copy'));
    clipboardCommand.setAttribute('aria-label', `Copy command to put ${label} content in clipboard`);
    clipboardCommand.title = `Copy ${label} → clipboard command`;

    controls.append(switchLabel, downloadCommand, clipboardCommand);
    row.append(controls);
    return row;
  }
  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('error', error);
  }
  function notifyCopied(text = 'Copied') {
    if (!toast) return;
    clearTimeout(toastTimer);
    toast.textContent = `✓ ${text}`;
    toast.classList.add('show');
    toastTimer = setTimeout(() => toast.classList.remove('show'), 1200);
  }

  function createUI() {
    if (host) {
      if (!host.isConnected) document.documentElement.append(host);
      return;
    }
    host = node('div', '', { id: '__yesko_media_v3__' });
    host.style.setProperty('isolation', 'isolate', 'important');
    host.style.setProperty('position', 'fixed', 'important');
    host.style.setProperty('inset', '0', 'important');
    host.style.setProperty('z-index', '2147483647', 'important');
    host.style.setProperty('display', 'none', 'important');
    shadow = host.attachShadow({ mode: 'closed' });
    const style = node('style');
    style.textContent = `
:host{all:initial;color-scheme:dark;font-family:Inter,"Segoe UI",system-ui,sans-serif;font-size:14px;color:#edf1f3;line-height:1.4}
*{box-sizing:border-box}[hidden]{display:none!important}
.backdrop{position:fixed;inset:0;background:#070c11b3;backdrop-filter:blur(6px)}
.panel{font:14px/1.4 Inter,"Segoe UI",system-ui,sans-serif;color:#edf1f3;color-scheme:dark;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(460px,calc(100vw - 28px));max-height:calc(100dvh - 28px);overflow:auto;border:1px solid #78879266;border-radius:14px;background:linear-gradient(135deg,#252d33,#1a2328);box-shadow:0 22px 80px #0008;scrollbar-width:thin;scrollbar-color:#53616b transparent}
header{display:flex;align-items:center;justify-content:space-between;padding:17px 19px;border-bottom:1px solid #ffffff18;background:#ffffff02}h1{font-size:19px;font-weight:730;letter-spacing:-.025em;margin:0}button,select,input,textarea{font:inherit}button,select{border:1px solid #6e7f8e70;border-radius:9px;background:#ffffff04;color:#edf1f3}button{cursor:pointer;padding:10px 14px;display:inline-flex;justify-content:center;align-items:center;gap:10px}button:hover{background:#ffffff0e}button:disabled{opacity:.5;cursor:wait}:focus-visible{outline:2px solid #7cf6b3;outline-offset:3px}.close{border:0;background:none;padding:5px;color:#bfccd5}.icon{width:19px;height:19px;flex-shrink:0;display:block}.content{padding:16px 19px 17px}
.source{display:flex;gap:15px;align-items:center;margin-bottom:16px}.source-art{width:164px;max-width:39%;aspect-ratio:16/10;flex-shrink:0;border-radius:8px;overflow:hidden;position:relative;background:linear-gradient(145deg,#354c58,#152730);display:grid;place-items:center;color:#7cf6b3}.source-art>.icon{width:32px;height:32px;opacity:.75}.source-art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.source-copy{min-width:0}.source-title{font-size:15px;font-weight:700;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.source-host{display:flex;align-items:center;gap:7px;color:#aab8c2;font-size:13px;margin-top:7px}.site-icon{width:22px;height:15px;border-radius:4px;background:#ef303b;color:white;display:grid;place-items:center;font-size:10px}.site-icon.generic{background:#425866}
.segments{display:flex;gap:4px;padding:3px;border:1px solid #71839155;border-radius:10px;background:#ffffff04;margin-bottom:17px}.segments button{flex:1;border:0;background:transparent;color:#bbc7d0;padding:9px 12px}.segments .active{background:linear-gradient(100deg,#83f8b5,#70f2aa);color:#0c2015;font-weight:750;box-shadow:0 2px 8px #6bf6a51a}
.panel:focus{outline:none}.panel.copied header{border:0;justify-content:flex-end;padding-bottom:0}.panel.copied header>div{display:none}.success{text-align:center;padding:40px 20px 22px}.success-check{display:grid;place-items:center;width:76px;height:76px;margin:0 auto 23px;border:4px solid #79f2ac;border-radius:50%;color:#79f2ac;font-size:49px;line-height:1}.success h2{font-size:19px;margin:0 0 8px;font-weight:750}.again{width:100%;font-weight:700;padding:13px}.back-options{border:0;color:#afbdc7;font-size:12px;margin-top:12px}.audio-formats{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:12px 14px;margin-bottom:17px;border:1px solid #71839155;border-radius:10px}.audio-choice{display:flex;gap:9px;align-items:flex-start;cursor:pointer}.audio-choice input{appearance:none;margin:3px 0 0;width:18px;height:18px;border:2px solid #a0b0bd;border-radius:50%;display:grid;place-content:center;flex-shrink:0}.audio-choice input:checked{border-color:#7bf6b0}.audio-choice input:checked:before{content:"";width:8px;height:8px;border-radius:50%;background:#7bf6b0}.settings-details{border:0;padding:8px 0 0}.settings-details>summary{font-size:11px;color:#a7b7c2}.audio-choice strong{display:block;font-size:13px;font-weight:500}.audio-choice small{display:block;color:#a7b7c2;font-size:12px;margin-top:3px}.row{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:13px 0}.row select{width:65%;padding:10px 33px 10px 12px;min-width:0;appearance:none;background-image:linear-gradient(45deg,transparent 50%,#bfccd5 50%),linear-gradient(135deg,#bfccd5 50%,transparent 50%);background-position:calc(100% - 17px) 18px,calc(100% - 12px) 18px;background-size:5px 5px;background-repeat:no-repeat;box-shadow:inset 0 1px 3px #0002}option{background:#202a30}.hint{font-size:12px;line-height:1.55;color:#a7b7c2;margin:9px 0 13px}.scope{display:flex;align-items:center;gap:15px;border:0;padding:0;margin:23px 0 21px;min-width:0}.scope legend{float:left;width:calc(35% - 5px);padding:0;margin:0}.scope label{display:inline-flex;gap:7px;align-items:center;white-space:nowrap;font-size:13px}input{accent-color:#7bf6b0}.scope input{appearance:none;width:19px;height:19px;margin:0;border:2px solid #a0b0bd;border-radius:50%;display:grid;place-content:center}.scope input:checked{border-color:#7bf6b0}.scope input:checked:before{content:"";width:9px;height:9px;border-radius:50%;background:#7bf6b0}.toggle{font-size:13px}.toggle input{appearance:none;width:44px;height:25px;border:1px solid #7e919550;border-radius:20px;background:#53616b;margin:0;position:relative;flex-shrink:0;cursor:pointer}.toggle input:before{content:"";position:absolute;width:19px;height:19px;left:2px;top:2px;border-radius:50%;background:#e9f0f2;transition:transform .12s}.toggle input:checked{background:#6beb9b}.toggle input:checked:before{transform:translateX(19px)}
details{border-top:1px solid #91a1aa26;padding:14px 0}summary{cursor:pointer;color:#e5edf2;list-style:none;display:flex;align-items:center;gap:12px}summary::-webkit-details-marker{display:none}summary:after{content:"";margin-left:auto;width:7px;height:7px;border-right:1.5px solid #bdcad5;border-bottom:1.5px solid #bdcad5;transform:rotate(45deg);margin-right:5px}details[open]>summary:after{transform:rotate(225deg)}textarea{width:100%;height:140px;resize:vertical;margin-top:13px;padding:11px;border:1px solid #ffffff25;border-radius:8px;background:#111b21;color:#c3d2db;font-family:monospace;font-size:11px;line-height:1.6}.primary{width:100%;background:linear-gradient(100deg,#88f9b8,#70f1a8);color:#102119;font-weight:800;padding:13px;font-size:16px;border:0;margin-top:7px;box-shadow:0 3px 14px #6cf5a510}.primary .icon{width:23px;height:23px}.primary:hover{background:#a0ffc7}.status{font-size:13px;color:#87f3b6;line-height:1.5;margin:13px 0;white-space:pre-line}.status:empty{display:none}.error{color:#ffb6a9}footer{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:11px;color:#afbec8;margin-top:12px}footer span:last-child{border:1px solid #82929e45;border-radius:6px;padding:3px 8px;white-space:nowrap;font-size:10px}
@media(max-width:420px){.content{padding:14px}.source{gap:12px}.source-title{font-size:14px}.scope{gap:10px}.scope label{font-size:12px}footer{font-size:10px}}

/* Reference image-2: measured pixels; frame 528×648, header 60,
   source 188×104, content inset 22, segments 44, rows 43,
   disclosure 52, primary 54. Sampled surface RGB values below. */
.panel{width:528px;height:648px;max-width:calc(100vw - 28px);max-height:calc(100dvh - 28px);overflow:hidden;display:flex;flex-direction:column;background:linear-gradient(180deg,#1a2025,#1b2226);border-color:#3b454c;border-radius:15px}
header{height:60px;min-height:60px;padding:0 22px;background:linear-gradient(180deg,#22282f,#21272e);border-bottom-color:#30383e}h1{font-size:23px;font-weight:750;letter-spacing:-.45px}.close .icon{width:22px;height:22px}
.content{flex:1;min-height:0;padding:16px 22px 19px;overflow:auto;scrollbar-width:thin}.source{height:104px;margin:0 0 16px;gap:18px}.source-art{width:188px;height:104px;max-width:39%;aspect-ratio:auto}.source-title{font-size:18px;line-height:1.4;font-weight:700}.source-host{font-size:16px;margin-top:8px}.source-art img{object-fit:cover}.segments{height:44px;padding:0;margin:0 0 16px;gap:0;border-radius:10px;background:#242c32}.segments button{font-size:16px;padding:0 12px;gap:12px;border-radius:9px}.segments .active,.primary{background:linear-gradient(100deg,#7ff8af,#81fab4,#81f9b1)}
.row{margin:0;height:43px;gap:14px;font-size:16px}.row select{height:43px;width:68%;padding:0 35px 0 13px;background-color:#21272d;border-color:#4d545f;background-position:calc(100% - 18px) 19px,calc(100% - 13px) 19px}
form{margin:0}.content>div:not(.source){min-width:0}.video-rows{display:flex;flex-direction:column;gap:12px;height:98px}.scope{height:36px;margin:12px 0 20px;gap:18px;align-items:center}.scope legend{width:calc(32% - 9px);font-size:16px}.scope label{font-size:16px;gap:10px}.scope input{width:23px;height:23px}.scope input:checked:before{width:12px;height:12px}
.audio-formats{height:98px;margin:0;border-color:#4d545f;align-items:center}.audio-choice strong{font-size:16px}.audio-choice small{font-size:14px}.audio-choice input{width:22px;height:22px}
details{padding:0;border-top-color:#303a40}summary{height:52px;font-size:16px;gap:16px}.icon{width:22px;height:22px}details[open]{padding-bottom:12px}.toggle{height:39px;font-size:14px;margin:0}.toggle input{width:48px;height:28px}.toggle input:before{width:22px;height:22px}.toggle input:checked:before{transform:translateX(20px)}.settings-details>summary{height:28px;font-size:11px}.settings-details .row{font-size:13px;margin:8px 0}.primary{height:54px;padding:0;font-size:19px;margin-top:6px;border-radius:10px}.primary .icon{width:27px;height:27px}footer{height:30px;margin-top:12px;font-size:14px;gap:10px}footer span:last-child{font-size:13px;padding:4px 9px}
.panel.copied header{height:60px;min-height:60px;background:transparent}.success{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;justify-content:center;padding:25px 60px 60px}.success-check{width:92px;height:92px;margin-bottom:30px}.success h2{font-size:23px}.success p{font-size:17px}.again{height:54px;font-size:17px}.back-options{font-size:13px}
@media(max-width:550px){.source-art{width:39%;}.source-title{font-size:16px}.source-host{font-size:13px}.scope{gap:12px}.scope label{font-size:14px}footer{font-size:11px}footer span:last-child{font-size:11px}.success{padding:20px 28px 45px}}

/* Compact fixed frame: content panels scroll, bottom actions stay in place. */
.content{display:flex;flex-direction:column;overflow:hidden}.content>.source{flex-shrink:0}.content>div:not(.source){display:flex;flex-direction:column;flex:1;min-height:0}.segments{flex-shrink:0}.video-rows{height:128px;flex-shrink:0;gap:10px}.audio-formats{height:128px;flex-shrink:0;grid-template-rows:36px 66px;padding:10px 14px;gap:3px 12px}.audio-formats>.quality-slider{grid-column:1/-1}.scope{flex-shrink:0;margin:12px 0}.quality-slider{display:block;height:78px;padding:4px 0}.slider-heading{display:flex;justify-content:space-between;font-size:15px}.slider-heading output{font-size:13px;color:#80f9b0}.slider-track-wrap{position:relative;height:30px;margin:7px 10px 0}.quality-slider input{position:absolute;left:-10px;right:-10px;top:9px;width:calc(100% + 20px);height:8px;margin:0;appearance:none;border-radius:999px;cursor:pointer;background:linear-gradient(to right,#80f9b0 0 var(--fill),#424d56 var(--fill) 100%);z-index:2}.quality-slider input::-webkit-slider-thumb{appearance:none;width:21px;height:21px;border-radius:50%;background:#80f9b0;border:3px solid #172720;box-shadow:0 0 0 2px #80f9b0,0 0 0 5px #80f9b024}.quality-slider input::-moz-range-thumb{width:17px;height:17px;border-radius:50%;background:#80f9b0;border:3px solid #172720;box-shadow:0 0 0 2px #80f9b0,0 0 0 5px #80f9b024}.slider-stops{position:absolute;left:0;right:0;top:13px;height:0;z-index:3;pointer-events:none}.slider-stop{position:absolute;width:10px;height:10px;border-radius:50%;background:#74838d;border:2px solid #1b2429;transform:translate(-50%,-50%);box-shadow:0 0 0 1px #ffffff14}.slider-stop.active{width:15px;height:15px;background:#80f9b0;border-color:#173025;box-shadow:0 0 0 2px #80f9b055}.slider-ends{display:flex;justify-content:space-between;font-size:10px;color:#98a9b5}.tab-area{flex:1;min-height:0;overflow:auto;border-top:1px solid #303a40;padding-top:8px}.tab-content{height:100%;min-height:110px}.tab-content textarea{height:100%;min-height:110px;margin:0;resize:none}.tab-content .scope{height:34px;margin:0 0 5px;gap:14px}.tab-content .scope legend{font-size:13px;width:auto;margin-right:auto}.tab-content .scope label{font-size:13px}.tab-content .scope input{width:20px;height:20px}.tab-content .hint{margin:2px 0 5px;font-size:10px}.tab-content .toggle{height:35px}.lyrics-hint{font-size:10px;line-height:1.4;margin:4px 0}.bottom-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0;height:45px;margin-top:8px;border-top:1px solid #303a40;padding-top:5px}.tabs{display:flex;gap:5px;align-items:center}.tabs button{font-size:12px;border:0;padding:8px 11px;background:transparent;color:#aab9c4;border-radius:7px}.tabs button[aria-selected=true]{color:#80f9b0;background:#80f9b00c}.copy-icon{width:37px;height:37px;border:1px solid #80f9b04d;border-radius:9px;color:#80f9b0;background:#80f9b00b;padding:8px}.copy-icon:hover{background:#80f9b026}.copy-icon .icon{width:21px;height:21px}

/* v3.6: Audio/Video share one exact quality lane; advanced owns formats/actions. */
.quality-stage{height:98px;flex-shrink:0;display:block;padding:0;border:0;background:transparent}
.quality-stage .quality-slider{height:98px;padding:4px 0}
.advanced-action{height:35px!important;margin:0!important;font-size:13px!important}
.advanced-controls{display:flex;align-items:center;gap:9px}
.switch-only{height:auto!important;margin:0!important}
.row-copy{width:30px;height:30px;padding:5px;border:1px solid #80f9b03d;border-radius:8px;color:#80f9b0;background:#80f9b008}
.row-copy:hover{background:#80f9b01c}
.row-copy .icon{width:17px;height:17px}
.advanced-action.unavailable{opacity:.55}
.advanced-action.unavailable button:disabled,.advanced-action.unavailable input:disabled{cursor:not-allowed}
.advanced-action.unavailable .row-copy:hover{background:#80f9b008}
.tab-content>.row select{height:35px;width:58%;font-size:13px;background-position:calc(100% - 17px) 15px,calc(100% - 12px) 15px}
.copy-toast{position:absolute;top:72px;right:18px;z-index:10;padding:8px 12px;border:1px solid #80f9b055;border-radius:9px;background:#14241ccc;color:#80f9b0;font-size:12px;font-weight:700;box-shadow:0 8px 24px #0006;opacity:0;transform:translateY(-6px) scale(.98);pointer-events:none;transition:opacity .1s ease,transform .1s ease}.copy-toast.show{opacity:1;transform:translateY(0) scale(1)}
.copy-icon{width:auto;padding:0 10px;gap:6px;white-space:nowrap;font-size:12px}.copy-icon .icon{width:16px;height:16px}
.tab-content{height:auto}.tab-content textarea{height:125px}.panel .status{min-height:1lh}
@media(max-height:620px){.source{height:72px}.source-art{height:72px}.quality-stage,.quality-stage .quality-slider{height:73px}}
@media(max-width:400px){.tabs{gap:0}.tabs button{padding:8px 6px}.bottom-bar{gap:4px}.copy-icon{padding:0 6px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition-duration:0s!important;scroll-behavior:auto!important}}
`;
    const backdrop = node('div', '', { class: 'backdrop' });
    dialog = node('section', '', {
      class: 'panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'yesko-title',
      tabindex: '-1'
    });
    const header = node('header');
    const heading = node('div');
    heading.append(node('h1', 'yt-dlp Command Builder', { id: 'yesko-title' }));
    header.append(heading, button('', close, 'close'));
    header.lastChild.append(icon('close'));
    header.lastChild.setAttribute('aria-label', 'Close downloader');
    const sourceCard = node('div', '', { class: 'source' });
    sourceTitle = node('div', '', { class: 'source-title' });
    sourceHost = node('div', '', { class: 'source-host' });
    const artwork = node('div', '', { class: 'source-art' });
    artwork.append(icon('video'));
    const image = node('img', '', {
      id: 'source-image',
      alt: '',
      referrerpolicy: 'no-referrer',
      hidden: ''
    });
    image.addEventListener('error', () => {
      image.hidden = true;
    });
    artwork.append(image);
    const sourceCopy = node('div', '', { class: 'source-copy' });
    sourceCopy.append(sourceTitle, sourceHost);
    sourceCard.append(artwork, sourceCopy);
    form = node('div');
    const modes = node('div', '', { class: 'segments', role: 'group', 'aria-label': 'Media type' });
    for (const mode of ['audio', 'video']) {
      const control = button(mode === 'audio' ? 'Audio' : 'Video', () => {
        preferences.mode = mode;
        changed();
      });
      control.prepend(icon(mode));
      control.dataset.mode = mode;
      modes.append(control);
    }
    audioRow = node('div', '', { class: 'quality-stage' });
    audioRow.append(
      qualitySlider('audioQuality', ['64', '96', '128', '160', '192', '256', '320', 'best'], (x) =>
        x === 'best' ? 'Best available' : `${x} kbps`
      )
    );

    videoRows = node('div', '', { class: 'quality-stage' });
    videoRows.append(
      qualitySlider('quality', ['360', '480', '720', '1080', '1440', '2160', 'best'], (x) =>
        x === 'best' ? 'Best available' : `Up to ${x}p`
      )
    );

    audioFormatRow = selectRow('Audio format', 'audio', [
      ['opus', 'Opus'],
      ['mp3', 'MP3']
    ]);
    videoFormatRow = selectRow('Format', 'container', [
      ['mp4', 'MP4'],
      ['webm', 'WebM'],
      ['mkv', 'MKV']
    ]);

    videoSourceRow = selectRow('Video source', 'videoSource', [
      ['adaptive', 'Adaptive tracks'],
      ['combined', 'Single combined stream']
    ]);
    videoSourceRow.title =
      'Choose how the website provides its video and audio. A missing profile fails without switching to another.';
    const scope = node('fieldset', '', { class: 'scope' });
    scope.append(node('legend', 'Download'));
    for (const [value, label] of [
      ['single', 'This one video'],
      ['playlist', 'Playlist']
    ]) {
      const wrapper = node('label');
      const radio = node('input', '', { type: 'radio', name: 'scope', value });
      radio.addEventListener('change', () => {
        playlist = value === 'playlist';
        copied = false;
        revision++;
        render();
        message('');
      });
      wrapper.append(radio, document.createTextNode(label));
      scope.append(wrapper);
    }
    const tabArea = node('div', '', { class: 'tab-area' });
    const advanced = node('section', '', {
      id: 'advanced-content',
      role: 'tabpanel',
      'aria-labelledby': 'advanced-tab',
      class: 'tab-content'
    });
    thumbnailQualityRow = selectRow('YouTube image size', 'thumbnailQuality', [
      ['maxres', 'Max (1280×720+)'],
      ['sd', 'SD (640×480)'],
      ['hq', 'HQ (480×360)'],
      ['mq', 'MQ (320×180)'],
      ['default', 'Default (120×90)']
    ]);
    const thumbnailRow = advancedActionRow('Thumbnail', 'thumbnail', 'thumbnail');
    const metadataRow = advancedActionRow('Metadata', 'metadata', 'metadata');
    lyricsLanguageRow = lyricsLanguageControl();
    lyricsRow = advancedActionRow('Captions', 'lyrics', 'lyrics');
    lyricsRow.title =
      'Uses only the selected subtitle language; videos also embed it when included with the main download.';
    advanced.append(
      scope,
      audioFormatRow,
      videoFormatRow,
      videoSourceRow,
      thumbnailQualityRow,
      thumbnailRow,
      metadataRow,
      lyricsLanguageRow,
      lyricsRow
    );
    const commandContent = node('section', '', {
      id: 'command-content',
      role: 'tabpanel',
      'aria-labelledby': 'command-tab',
      class: 'tab-content'
    });
    preview = node('textarea', '', {
      readonly: '',
      'aria-label': 'Generated shell command',
      spellcheck: 'false'
    });
    commandContent.append(
      node(
        'p',
        'Copy this command, then run it in Bash or another POSIX shell. Nothing runs in your browser.',
        { class: 'hint' }
      ),
      preview
    );
    status = node('div', '', {
      class: 'status',
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true'
    });
    toast = node('div', '', { class: 'copy-toast', role: 'status', 'aria-live': 'polite' });
    commandIssue = node('div', '', { class: 'status error', role: 'status', 'aria-live': 'polite' });
    tabArea.prepend(commandIssue);
    tabArea.append(commandContent, advanced, status);
    const bottom = node('div', '', { class: 'bottom-bar' });
    const tabs = node('div', '', {
      class: 'tabs',
      role: 'tablist',
      'aria-label': 'Downloader options'
    });
    for (const [value, title] of [
      ['command', 'Preview'],
      ['advanced', 'Options']
    ]) {
      const tab = button(title, () => {
        activeTab = value;
        render();
      });
      tab.dataset.tab = value;
      tab.id = `${value}-tab`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `${value}-content`);
      tab.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        activeTab =
          event.key === 'Home'
            ? 'command'
            : event.key === 'End'
              ? 'advanced'
              : value === 'command'
                ? 'advanced'
                : 'command';
        render();
        shadow.getElementById(`${activeTab}-tab`).focus();
      });
      tabs.append(tab);
    }
    copyButton = button('', copy, 'copy-icon');
    copyButton.append(icon('copy'), node('span', 'Copy command'));
    copyButton.setAttribute('aria-label', 'Copy command');
    copyButton.title = 'Copy command';
    bottom.append(tabs, copyButton);
    form.append(modes, audioRow, videoRows, tabArea, bottom);
    const content = node('div', '', { class: 'content' });
    content.append(sourceCard, form);
    const success = node('div', '', { id: 'copy-success', class: 'success', hidden: '' });
    const check = node('div', '✓', { class: 'success-check', 'aria-hidden': 'true' });
    const again = button('', copy, 'again');
    again.append(icon('copy'), node('span', 'Copy again'));
    const back = button(
      'Back to options',
      () => {
        copied = false;
        message('');
        render();
      },
      'back-options'
    );
    success.append(
      check,
      node('h2', 'Command copied'),
      node('p', 'Paste into a Bash terminal to choose the download folder.'),
      again,
      back
    );

    dialog.append(header, content, success, toast);
    shadow.append(style, backdrop, dialog);
    backdrop.addEventListener('click', close);
    shadow.addEventListener('keydown', modalKeys);
    document.documentElement.append(host);
  }

  // ── Layout-independent source snapshot ──
  function readSource() {
    const url = new URL(checkedURL(location.href));
    const youtube = /(^|\.)youtube\.com$/.test(url.hostname) || url.hostname === 'youtu.be';
    const rawId = youtube
      ? url.searchParams.get('v') ||
        (url.hostname === 'youtu.be'
          ? url.pathname.slice(1)
          : url.pathname.match(/^\/(?:shorts|live)\/([^/]+)/)?.[1])
      : null;
    const videoId = rawId && /^[A-Za-z0-9_-]{11}$/.test(rawId) ? rawId : null;
    let title = document.title || url.hostname;
    let thumbnail = ''; // Do not request arbitrary images declared by third-party pages.
    if (videoId) {
      thumbnail = youtubeThumbnailURL(videoId, PREVIEW_THUMBNAIL);
      title = `YouTube · ${videoId}`;
      try {
        const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
        const data = page.document.getElementById('movie_player')?.getVideoData?.();
        if (data?.video_id === videoId && data.title) title = String(data.title);
      } catch {
        /* ID remains an honest fallback during navigation. */
      }
    }
    try {
      const image = new URL(thumbnail, url);
      thumbnail = thumbnail && ['https:', 'http:'].includes(image.protocol) ? image.href : '';
    } catch {
      thumbnail = '';
    }
    const subtitleInfo =
      youtube && videoId ? subtitleInfoFor(videoId) : { state: 'unknown', languages: [] };
    return {
      url: url.href,
      title,
      hostname: url.hostname,
      thumbnail,
      videoId,
      captionState: subtitleInfo.state,
      subtitleLanguages: subtitleInfo.languages
    };
  }
  function updateSource() {
    const next = readSource();
    const first = !source;
    const moved = source && source.url !== next.url;
    if (first || moved) {
      playlist = false;
      copied = false;
      revision++;
    }
    source = next;
    const available = source.subtitleLanguages || [];
    const codes = available.map((language) => language.code);
    // v4.0.1: while captions are loading/unknown, do NOT lock in a language. Pick it when the real list arrives
    // (before, a temporary "en" could win over the original language).
    if (source.captionState !== 'available') {
      selectedLyricsLanguage = '';
    } else if (first || moved || !selectedLyricsLanguage || !codes.includes(selectedLyricsLanguage)) {
      selectedLyricsLanguage = chooseLyricsLanguage(available);
    }
    if (moved && opened) message('Page changed. Updated the source and selected This item.');
    return moved;
  }
  // ── Synchronize the UI with the command preview ──
  function render() {
    shadow.querySelector('.content').hidden = copied;
    shadow.getElementById('copy-success').hidden = !copied;
    dialog.classList.toggle('copied', copied);
    dialog.style.width = '';
    for (const control of shadow.querySelectorAll('.again')) {
      control.disabled = busy;
      control.querySelector('span').textContent = busy ? 'Copying…' : 'Copy again';
    }
    sourceTitle.textContent = source.title;
    sourceHost.replaceChildren();
    const youtube = /(^|\.)youtube\.com$/.test(source.hostname) || source.hostname === 'youtu.be';
    sourceHost.append(
      node('span', youtube ? '▶' : '↗', {
        class: youtube ? 'site-icon' : 'site-icon generic',
        'aria-hidden': 'true'
      }),
      node('span', source.hostname)
    );
    const image = shadow.getElementById('source-image');
    const thumbnailURL = source.videoId
      ? youtubeThumbnailURL(source.videoId, PREVIEW_THUMBNAIL)
      : source.thumbnail;
    if (image.dataset.url !== thumbnailURL) {
      image.dataset.url = thumbnailURL;
      image.hidden = !thumbnailURL;
      if (thumbnailURL) image.src = thumbnailURL;
      else image.removeAttribute('src');
    }
    sourceTitle.title = source.url;
    for (const control of shadow.querySelectorAll('[data-mode]')) {
      const selected = control.dataset.mode === preferences.mode;
      control.classList.toggle('active', selected);
      control.setAttribute('aria-pressed', String(selected));
    }
    audioRow.hidden = preferences.mode !== 'audio';
    videoRows.hidden = preferences.mode !== 'video';
    audioFormatRow.hidden = preferences.mode !== 'audio';
    videoFormatRow.hidden = preferences.mode !== 'video';
    videoSourceRow.hidden = preferences.mode !== 'video';
    thumbnailQualityRow.hidden = !source.videoId || playlist;

    const captionState = source.captionState || 'unknown';
    const languages = source.subtitleLanguages || [];
    const hasCaptions = captionState === 'available';
    const pinnedCodes = ['en', 'mn'];
    const orderedLanguages = [
      ...pinnedCodes.flatMap((code) => languages.filter((language) => language.code === code)),
      ...languages.filter((language) => language.original && !pinnedCodes.includes(language.code)),
      ...languages.filter((language) => !language.original && !pinnedCodes.includes(language.code))
    ];
    const signature = JSON.stringify([captionState, orderedLanguages, preferences.lyricsLanguage]);
    if (lyricsLanguageSelect.dataset.signature !== signature) {
      lyricsLanguageSelect.dataset.signature = signature;
      lyricsLanguageSelect.replaceChildren();
      if (orderedLanguages.length) {
        for (const language of orderedLanguages) {
          const pinned = pinnedCodes.includes(language.code) ? '📌 ' : '';
          const original = language.original ? '★ ' : '';
          const preferred = preferences.lyricsLanguage === language.code ? '✓ ' : '';
          lyricsLanguageSelect.append(
            node('option', `${pinned}${original}${preferred}${language.label}`, {
              value: language.code
            })
          );
        }
      } else {
        const text =
          captionState === 'loading'
            ? 'Checking captions…'
            : captionState === 'none'
              ? 'No captions available'
              : 'Choose a language';
        lyricsLanguageSelect.append(node('option', text, { value: '' }));
        if (captionState === 'unknown') {
          const common = new Map([
            ['en', 'English (if available)'],
            ['mn', 'Mongolian (if available)']
          ]);
          if (preferences.lyricsLanguage && !common.has(preferences.lyricsLanguage))
            common.set(preferences.lyricsLanguage, `${preferences.lyricsLanguage} (if available)`);
          for (const [code, label] of common)
            lyricsLanguageSelect.append(node('option', label, { value: code }));
        }
      }
    }
    if (hasCaptions) {
      const languageCodes = [...lyricsLanguageSelect.options].map((option) => option.value);
      if (!languageCodes.includes(selectedLyricsLanguage))
        selectedLyricsLanguage = chooseLyricsLanguage(languages);
      lyricsLanguageSelect.value = selectedLyricsLanguage;
    } else {
      lyricsLanguageSelect.value = captionState === 'unknown' ? preferences.lyricsLanguage : '';
    }
    lyricsLanguageSelect.disabled =
      busy || (captionState !== 'available' && captionState !== 'unknown');
    lyricsLanguageRow.hidden = playlist || (!hasCaptions && captionState !== 'unknown');

    const lyricsBlocked = !playlist && (captionState === 'loading' || captionState === 'none');
    lyricsRow.classList.toggle('unavailable', lyricsBlocked);
    lyricsRow.firstElementChild.textContent = playlist
      ? 'Captions · EN/MN'
      : captionState === 'loading'
        ? 'Captions · Checking…'
        : captionState === 'none'
          ? 'Captions · Unavailable'
          : captionState === 'unknown'
            ? 'Captions · Unverified'
            : 'Captions';
    lyricsRow.title = playlist
      ? 'Playlist: author-uploaded English/Mongolian preferred; automatic English/Mongolian used when manual subtitles are unavailable.'
      : hasCaptions
        ? 'Uses only the selected subtitle language; videos also embed it when included with the main download.'
        : captionState === 'unknown'
          ? 'Caption availability is unverified. Choose the language to request explicitly.'
          : captionState === 'loading'
            ? 'Checking YouTube caption data.'
            : 'This video has no subtitle/caption tracks.';
    for (const control of lyricsRow.querySelectorAll('button'))
      control.disabled = busy || lyricsBlocked;
    for (const control of lyricsRow.querySelectorAll('input')) control.disabled = busy;
    for (const control of shadow.querySelectorAll('.row-copy')) {
      if (busy) control.disabled = true;
      else if (!lyricsRow.contains(control)) control.disabled = false;
    }
    for (const control of shadow.querySelectorAll('.content-copy')) {
      if (playlist) {
        control.disabled = true;
        control.title = 'Copy-content commands are available only for a single item.';
      } else {
        control.title = control.getAttribute('aria-label');
      }
    }

    for (const control of shadow.querySelectorAll('input[name="scope"]'))
      control.checked = playlist === (control.value === 'playlist');
    let commandProblem = '';
    try {
      preview.value = command();
    } catch (error) {
      commandProblem = error.message;
      preview.value = commandProblem;
    }
    for (const tab of shadow.querySelectorAll('[data-tab]')) {
      const selected = tab.dataset.tab === activeTab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    shadow.getElementById('command-content').hidden = activeTab !== 'command';
    shadow.getElementById('advanced-content').hidden = activeTab !== 'advanced';
    copyButton.disabled = busy || !!commandProblem;
    copyButton.title = commandProblem || (busy ? 'Copying…' : 'Copy command');
    copyButton.querySelector('span').textContent = busy ? 'Copying…' : 'Copy command';
    if (commandIssue.textContent !== commandProblem) commandIssue.textContent = commandProblem;
  }
  function open() {
    if (!document.documentElement) return;
    try {
      createUI();
      if (!opened) previousFocus = document.activeElement;
      updateSource();
      copied = false;
      opened = true;
      host.style.setProperty('display', 'block', 'important');
      message(storageWarning);
      render();
      dialog.focus();
      if (source?.captionState === 'loading') navigationRefresh();
    } catch (error) {
      console.error('[YESKO DL] Could not open downloader', error);
      // v4.0.1: throw away a half-built panel, so the next click builds a fresh one (before, it stayed broken until reload).
      try {
        host?.remove();
      } catch {
        /* ignore */
      }
      host = null;
      shadow = null;
      opened = false;
    }
  }
  function close() {
    if (!opened) return;
    opened = false;
    for (const timer of navigationTimers) clearTimeout(timer);
    navigationTimers.clear();
    revision++;
    host.style.setProperty('display', 'none', 'important');
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function')
      previousFocus.focus({ preventScroll: true });
  }
  // ── Clipboard commands and failure feedback ──
  async function writeClipboard(value) {
    let timer;
    try {
      await Promise.race([
        Promise.resolve(GM_setClipboard(value, 'text')),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Clipboard timed out')), 5000);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function copyExtra(buildCommand) {
    if (busy || !opened) return;
    if (updateSource()) {
      render();
      message('Page changed. Review the updated source, then copy again.');
      return;
    }
    const copiedRevision = revision;
    busy = true;
    render();
    try {
      await writeClipboard(buildCommand());
      if (opened && copiedRevision === revision) {
        message('Command copied. Paste it into your Bash terminal.');
        notifyCopied('Command copied');
      }
    } catch (error) {
      if (opened && copiedRevision === revision)
        message(`Copy failed: ${error.message || String(error)}`, true);
    } finally {
      busy = false;
      if (opened) render();
    }
  }

  function copyStandalone(kind) {
    return copyExtra(() => standaloneCommand(kind));
  }

  function copyClipboardContent(kind) {
    if (playlist) return;
    return copyExtra(() => clipboardContentCommand(kind));
  }

  async function copy() {
    if (busy || !opened) return;
    if (updateSource()) {
      render();
      message('Page changed. Review the updated source, then copy again.');
      return;
    }
    let text;
    try {
      text = command();
    } catch (error) {
      render();
      return;
    }
    const copiedRevision = revision;
    busy = true;
    render();
    message('Copying command…');
    try {
      await writeClipboard(text);
      if (opened && copiedRevision === revision) {
        notifyCopied('Copied');
        copied = true;
        render();
        shadow.querySelector('.again').focus();
      }
    } catch (error) {
      if (opened && copiedRevision === revision) {
        copied = false;
        render();
        message(
          `Copy failed: ${error.message || String(error)}\nSelect the Preview tab and copy it manually.`,
          true
        );
      }
    } finally {
      busy = false;
      if (opened) render();
    }
  }
  // ── Keyboard navigation and lifecycle ──
  function modalKeys(event) {
    if (!opened) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
    if (event.key !== 'Tab') return;
    const focusable = [...dialog.querySelectorAll('button, select, input, summary, textarea')].filter(
      (x) => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length
    );
    const first = focusable[0],
      last = focusable[focusable.length - 1];
    const active = shadow.activeElement;
    if (!first || !last) return;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || active === dialog)) {
      event.preventDefault();
      first.focus();
    }
    event.stopPropagation();
  }
  // Open from the Violentmonkey menu; native site and browser shortcuts stay available.
  // No idle polling: refresh after navigation events or when the tab regains focus.
  const refresh = () => {
    if (opened) {
      updateSource();
      render();
    }
  };
  const navigationTimers = new Set();
  function navigationRefresh() {
    for (const timer of navigationTimers) clearTimeout(timer);
    navigationTimers.clear();
    refresh();
    if (!opened) return;
    // Player data can settle after the navigation event; bounded retries, no idle polling.
    // v4.0.1: the last retry is after CAPTION_WAIT_MS, so "loading" always ends.
    for (const delay of [100, 350, 1000, 2000, 3000, 4500]) {
      const timer = setTimeout(() => {
        navigationTimers.delete(timer);
        refresh();
      }, delay);
      navigationTimers.add(timer);
    }
  }
  for (const event of [
    'yt-navigate-finish',
    'yt-player-updated',
    'yt-page-data-updated',
    'yt-page-data-fetched'
  ])
    document.addEventListener(event, navigationRefresh);
  for (const method of ['pushState', 'replaceState']) {
    try {
      const original = history[method];
      history[method] = function (...args) {
        const before = location.href;
        const result = original.apply(this, args);
        if (location.href !== before) queueMicrotask(refresh);
        return result;
      };
    } catch {
      /* Some pages may lock History methods. */
    }
  }
  // v4.0.1: at document-start the <title> does not exist yet, so the old observer was never attached.
  const watchTitle = () => {
    const titleElement = document.querySelector('title');
    if (titleElement)
      new MutationObserver(refresh).observe(titleElement, {
        childList: true,
        characterData: true,
        subtree: true
      });
  };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', watchTitle, { once: true });
  else watchTitle();
  window.addEventListener('popstate', refresh);
  window.addEventListener('hashchange', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  try {
    GM_registerMenuCommand('YESKO · Build yt-dlp command', open);
  } catch (error) {
    console.warn('[YESKO DL] Menu unavailable', error);
  }
})();
