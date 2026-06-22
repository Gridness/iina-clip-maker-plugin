const {
  core,
  event,
  input,
  mpv,
  overlay,
  sidebar,
  console,
  menu,
  preferences,
  utils,
} = iina;

const MIN_CLIP_SECONDS = 0.15;
const MAX_RECENT_EXPORTS = 12;
const DEFAULTS = {
  ffmpeg_path: "ffmpeg",
  output_folder: "~/Movies/IINA Clips",
  quick_clip_seconds: 30,
  filename_template: "{title} {start}-{end}.mp4",
  crf: 18,
  preset: "veryfast",
  mark_shortcut: "Alt+c",
  quick_shortcut: "Alt+x",
  reset_shortcut: "Alt+r",
};
const LEGACY_SHORTCUTS = {
  mark_shortcut: "Shift+Alt+C",
  quick_shortcut: "Shift+Alt+X",
  reset_shortcut: "Shift+Alt+R",
};

let draft = emptyDraft();
let recentExports = [];
let isExporting = false;
let lastSeekAt = 0;
let wasPausedBeforeDrag = true;
let menuBound = false;
let uiMessagesBound = false;
let shortcutsBound = false;
let subtitleFilterSupport = {};

function emptyDraft() {
  return {
    in: null,
    out: null,
    sourcePath: null,
    title: null,
    subtitleTrack: null,
  };
}

function pref(key) {
  const value = preferences.get(key);
  return value === undefined || value === null || value === "" ? DEFAULTS[key] : value;
}

function shortcutPref(key) {
  const value = String(pref(key) || "");
  return value === LEGACY_SHORTCUTS[key] ? DEFAULTS[key] : value;
}

function statusNumber(name, fallback = 0) {
  try {
    const value = mpv.getNumber(name);
    return Number.isFinite(value) ? value : fallback;
  } catch (error) {
    return fallback;
  }
}

function statusString(name, fallback = "") {
  try {
    return mpv.getString(name) || fallback;
  } catch (error) {
    return fallback;
  }
}

function statusFlag(name, fallback = false) {
  try {
    return Boolean(mpv.getFlag(name));
  } catch (error) {
    return fallback;
  }
}

function nativeProp(name, fallback) {
  try {
    const value = mpv.getNative(name);
    return value === undefined || value === null ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function currentPosition() {
  return statusNumber("time-pos", core.status && core.status.position ? core.status.position : 0);
}

function currentDuration() {
  return statusNumber("duration", core.status && core.status.duration ? core.status.duration : 0);
}

function sourcePath() {
  const mpvPath = statusString("path") || statusString("stream-open-filename");
  if (mpvPath && !/^(https?|ftp|smb|rtmp|rtsp):\/\//i.test(mpvPath)) {
    return decodeFileUrl(mpvPath);
  }
  if (core.status && core.status.url && !/^(https?|ftp|smb|rtmp|rtsp):\/\//i.test(String(core.status.url))) {
    return decodeFileUrl(core.status.url);
  }
  return mpvPath;
}

function decodeFileUrl(value) {
  const text = String(value || "");
  if (!text.startsWith("file://")) return text;
  try {
    return decodeURIComponent(text.replace(/^file:\/\//, ""));
  } catch (error) {
    return text.replace(/^file:\/\//, "");
  }
}

function isNetworkResource() {
  if (core.status && core.status.isNetworkResource) return true;
  const path = sourcePath();
  return /^(https?|ftp|smb|rtmp|rtsp):\/\//i.test(path);
}

function mediaTitle() {
  const title = statusString("media-title");
  const path = sourcePath();
  if (title) return stripExtension(title);
  if (!path) return "Clip";
  const file = path.split("/").pop() || "Clip";
  return stripExtension(file);
}

function stripExtension(value) {
  return String(value || "Clip").replace(/\.[A-Za-z0-9]{2,5}$/, "") || "Clip";
}

function range() {
  if (!Number.isFinite(draft.in) || !Number.isFinite(draft.out)) return null;
  const start = Math.min(draft.in, draft.out);
  const end = Math.max(draft.in, draft.out);
  return { start, end, duration: end - start };
}

function refreshDraftSource() {
  draft.sourcePath = sourcePath();
  draft.title = mediaTitle();
  draft.subtitleTrack = activeSubtitleTrack();
}

function snapshot() {
  const duration = currentDuration();
  const current = currentPosition();
  const r = range();
  return {
    draft,
    recentExports,
    duration,
    current,
    exporting: isExporting,
    range: r,
    canExport: Boolean(r && r.duration >= MIN_CLIP_SECONDS && !isExporting),
    frameStep: frameStep(),
    prefs: {
      quickClipSeconds: Number(pref("quick_clip_seconds")) || DEFAULTS.quick_clip_seconds,
    },
  };
}

function postState() {
  try {
    sidebar.postMessage("state", snapshot());
  } catch (error) {
    console.log(`Could not post Clip Maker state: ${error}`);
  }
}

function hud(type, message, extra = {}) {
  try {
    overlay.postMessage("hud", { type, message, ...extra });
    overlay.show();
  } catch (error) {
    console.log(`Could not show Clip Maker HUD: ${error}`);
  }
  if (type !== "progress") {
    try {
      core.osd(message);
    } catch (error) {
      console.log(message);
    }
  }
  if (type === "error") {
    console.log(message);
  }
}

function alertUser(message) {
  hud("error", message);
  try {
    utils.ask(message);
  } catch (error) {
    console.log(message);
  }
}

function showEditor() {
  refreshDraftSource();
  try {
    if (typeof sidebar.show === "function") sidebar.show();
  } catch (error) {
    console.log(`Could not show Clip Maker sidebar: ${error}`);
  }
  postState();
}

function setInAt(seconds) {
  const duration = currentDuration();
  refreshDraftSource();
  draft.in = clamp(seconds, 0, duration || seconds);
  hud("mark", `In: ${formatTime(draft.in)}`);
  showEditor();
}

function setOutAt(seconds) {
  const duration = currentDuration();
  refreshDraftSource();
  draft.out = clamp(seconds, 0, duration || seconds);
  const r = range();
  hud("mark", r ? `Range: ${formatTime(r.duration)}` : `Out: ${formatTime(draft.out)}`);
  showEditor();
}

function handleMarkShortcut() {
  if (!Number.isFinite(draft.in)) {
    setInAt(currentPosition());
    return;
  }
  if (!Number.isFinite(draft.out)) {
    setOutAt(currentPosition());
    return;
  }
  showEditor();
}

function handleQuickClip(secondsOverride) {
  const duration = currentDuration();
  const end = clamp(currentPosition(), 0, duration || currentPosition());
  const seconds = Math.max(Number(secondsOverride) || Number(pref("quick_clip_seconds")) || DEFAULTS.quick_clip_seconds, MIN_CLIP_SECONDS);
  refreshDraftSource();
  draft.in = clamp(end - seconds, 0, duration || end);
  draft.out = end;
  hud("mark", `Last ${formatTime(draft.out - draft.in)} drafted`);
  showEditor();
}

function resetDraft() {
  draft = emptyDraft();
  hud("mark", "Clip draft reset");
  postState();
}

function updateMark(name, seconds, seek = true) {
  const duration = currentDuration();
  if (name !== "in" && name !== "out") return;
  refreshDraftSource();
  draft[name] = clamp(Number(seconds), 0, duration || Number(seconds));
  if (seek) previewSeek(draft[name]);
  postState();
}

function previewSeek(seconds) {
  const now = Date.now();
  if (now - lastSeekAt < 45) return;
  lastSeekAt = now;
  try {
    mpv.command("seek", [String(seconds), "absolute+exact"]);
  } catch (error) {
    core.seekTo(seconds);
  }
}

function frameStep() {
  const fps = statusNumber("container-fps", 0) || statusNumber("estimated-vf-fps", 0) || statusNumber("display-fps", 0);
  return fps > 0 ? 1 / fps : 1 / 30;
}

function nudgeMark(name, direction) {
  const current = Number.isFinite(draft[name]) ? draft[name] : currentPosition();
  updateMark(name, current + frameStep() * direction, true);
}

function beginDrag() {
  wasPausedBeforeDrag = statusFlag("pause", true);
  core.pause();
  showEditor();
}

function endDrag() {
  if (!wasPausedBeforeDrag) core.resume();
  postState();
}

function activeSubtitleTrack() {
  const tracks = nativeProp("track-list", []);
  if (!Array.isArray(tracks)) return null;
  const selected = tracks.find((track) => track && track.type === "sub" && track.selected);
  if (!selected) return null;
  return {
    id: selected.id,
    title: selected.title || selected.lang || `Subtitle ${selected.id}`,
    external: Boolean(selected.external),
    externalFilename: selected["external-filename"] || selected.externalFilename || null,
    srcId: selected["src-id"] === undefined ? null : selected["src-id"],
  };
}

function resolveSubtitleFilter(track, source, videoSize) {
  if (!track) return null;
  const options = [];
  if (track.external && track.externalFilename) {
    options.push(`filename=${quoteFilterValue(track.externalFilename)}`);
  } else {
    options.push(`filename=${quoteFilterValue(source)}`);
    const ordinal = embeddedSubtitleOrdinal(track);
    if (ordinal !== null) options.push(`si=${ordinal}`);
  }
  if (videoSize.width && videoSize.height) {
    options.push(`original_size=${videoSize.width}x${videoSize.height}`);
  }
  return `subtitles=${options.join(":")}`;
}

function embeddedSubtitleOrdinal(track) {
  const tracks = nativeProp("track-list", []);
  if (!Array.isArray(tracks)) return null;
  let subOrdinal = 0;
  for (const candidate of tracks) {
    if (!candidate || candidate.type !== "sub") continue;
    if (candidate.id === track.id) return subOrdinal;
    subOrdinal += 1;
  }
  return null;
}

function videoSize() {
  const params = nativeProp("video-params", {});
  return {
    width: Number(params.w || params.dw || 0),
    height: Number(params.h || params.dh || 0),
  };
}

function quoteFilterValue(value) {
  return `'${String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

function sanitizeFilename(value) {
  return String(value || "Clip").replace(/[/:]/g, "-").replace(/[\\?%*"<>|]/g, "").trim() || "Clip";
}

function formatTime(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const ss = s.toFixed(3).padStart(6, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function formatStamp(seconds) {
  return formatTime(seconds).replace(/:/g, "-");
}

function buildOutputPath(r) {
  const folder = utils.resolvePath(pref("output_folder"));
  const template = String(pref("filename_template") || DEFAULTS.filename_template);
  const base = template
    .replace(/\{title\}/g, sanitizeFilename(draft.title || mediaTitle()))
    .replace(/\{start\}/g, formatStamp(r.start))
    .replace(/\{end\}/g, formatStamp(r.end))
    .replace(/\{duration\}/g, formatStamp(r.duration));
  const name = base.toLowerCase().endsWith(".mp4") ? base : `${base}.mp4`;
  return `${folder}/${sanitizeFilename(name)}`;
}

async function uniqueOutputPath(path) {
  const dir = path.slice(0, path.lastIndexOf("/"));
  const file = path.slice(path.lastIndexOf("/") + 1);
  const stem = file.replace(/\.mp4$/i, "");
  const ext = file.toLowerCase().endsWith(".mp4") ? ".mp4" : "";
  let candidate = path;
  for (let index = 1; index < 100; index += 1) {
    const exists = await commandStatus("/bin/test", ["-e", candidate]);
    if (exists !== 0) return candidate;
    candidate = `${dir}/${stem} ${index + 1}${ext}`;
  }
  return candidate;
}

async function commandStatus(file, args) {
  try {
    const result = await utils.exec(file, args);
    return result.status;
  } catch (error) {
    return -1;
  }
}

function ffmpegPath() {
  const configured = String(pref("ffmpeg_path") || "ffmpeg").trim();
  if (utils.fileInPath(configured)) return configured;
  if (configured === "ffmpeg" && utils.fileInPath("/opt/homebrew/bin/ffmpeg")) {
    return "/opt/homebrew/bin/ffmpeg";
  }
  return null;
}

async function ffmpegHasSubtitleFilter(ffmpeg) {
  if (subtitleFilterSupport[ffmpeg] === true) return true;
  try {
    const result = await utils.exec(ffmpeg, ["-hide_banner", "-filters"]);
    const text = `${result.stdout || ""}\n${result.stderr || ""}`;
    const supported = /(^|\n)\s*[A-Z.]{2,4}\s+subtitles\s+/m.test(text);
    subtitleFilterSupport[ffmpeg] = supported;
    return supported;
  } catch (error) {
    return false;
  }
}

async function exportClip() {
  if (isExporting) return;
  refreshDraftSource();
  const r = range();
  if (!r || r.duration < MIN_CLIP_SECONDS) {
    alertUser("Set a clip range of at least 0.15 seconds before exporting.");
    return;
  }
  if (isNetworkResource() || !draft.sourcePath) {
    alertUser("Clip Maker v1 exports local files only.");
    return;
  }
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) {
    alertUser("FFmpeg was not found. Set its path in Clip Maker preferences.");
    return;
  }

  isExporting = true;
  postState();

  const outputFolder = utils.resolvePath(pref("output_folder"));
  await utils.exec("/bin/mkdir", ["-p", outputFolder]);
  const outputPath = await uniqueOutputPath(buildOutputPath(r));
  const exportItem = {
    id: String(Date.now()),
    title: draft.title || mediaTitle(),
    start: r.start,
    end: r.end,
    outputPath,
    status: "exporting",
  };
  recentExports.unshift(exportItem);
  recentExports = recentExports.slice(0, MAX_RECENT_EXPORTS);

  const subtitleFilter = resolveSubtitleFilter(draft.subtitleTrack, draft.sourcePath, videoSize());
  if (!subtitleFilter) hud("warn", "No active subtitles; exporting video and audio only.");
  if (subtitleFilter && !(await ffmpegHasSubtitleFilter(ffmpeg))) {
    exportItem.status = "error";
    exportItem.error = "FFmpeg was built without the subtitles/libass filter.";
    isExporting = false;
    alertUser(`This FFmpeg cannot burn subtitles: ${ffmpeg}. Install or select an FFmpeg build with libass/subtitles support, or disable subtitles before exporting.`);
    postState();
    return;
  }

  const args = [
    "-hide_banner",
    "-y",
    "-i",
    draft.sourcePath,
    "-ss",
    String(r.start),
    "-t",
    String(r.duration),
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-crf",
    String(Number(pref("crf")) || DEFAULTS.crf),
    "-preset",
    String(pref("preset") || DEFAULTS.preset),
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
  ];
  if (subtitleFilter) args.push("-vf", subtitleFilter);
  args.push(outputPath);

  hud("progress", "Exporting MP4...", { detail: outputPath });
  postState();

  try {
    const result = await utils.exec(
      ffmpeg,
      args,
      undefined,
      undefined,
      (chunk) => exportProgress(chunk, exportItem),
    );
    if (result.status !== 0) {
      throw new Error(result.stderr || `FFmpeg exited with status ${result.status}`);
    }
    exportItem.status = "done";
    hud("success", "Clip exported", { detail: outputPath });
  } catch (error) {
    exportItem.status = "error";
    exportItem.error = String(error && error.message ? error.message : error);
    alertUser(`Clip export failed: ${exportItem.error}`);
  } finally {
    isExporting = false;
    postState();
  }
}

function exportProgress(chunk, exportItem) {
  const text = String(chunk || "").trim();
  if (!text) return;
  const time = (text.match(/time=([0-9:.]+)/) || [])[1];
  const speed = (text.match(/speed=\s*([0-9.]+x)/) || [])[1];
  const detail = [time && `time ${time}`, speed && `speed ${speed}`].filter(Boolean).join(", ");
  exportItem.status = detail || "exporting";
  hud("progress", "Exporting MP4...", { detail: detail || text.slice(-160) });
  postState();
}

function revealExport(path) {
  if (!path) return;
  utils.open(path);
}

function bindUiMessages() {
  if (uiMessagesBound) return;
  uiMessagesBound = true;
  sidebar.onMessage("ready", postState);
  sidebar.onMessage("mark-current", ({ name }) => {
    if (name === "in") setInAt(currentPosition());
    if (name === "out") setOutAt(currentPosition());
  });
  sidebar.onMessage("set-mark", ({ name, seconds }) => updateMark(name, Number(seconds), true));
  sidebar.onMessage("drag-start", beginDrag);
  sidebar.onMessage("drag-end", endDrag);
  sidebar.onMessage("nudge", ({ name, direction }) => nudgeMark(name, Number(direction) || 0));
  sidebar.onMessage("quick", ({ seconds }) => handleQuickClip(seconds));
  sidebar.onMessage("save", exportClip);
  sidebar.onMessage("reset", resetDraft);
  sidebar.onMessage("reveal", ({ path }) => revealExport(path));
}

function bindShortcuts() {
  if (shortcutsBound) return;
  shortcutsBound = true;
  const bindings = [
    [shortcutPref("mark_shortcut"), handleMarkShortcut],
    [shortcutPref("quick_shortcut"), handleQuickClip],
    [shortcutPref("reset_shortcut"), resetDraft],
  ];
  for (const [key, action] of bindings) {
    if (!key) continue;
    try {
      input.onKeyDown(String(key), (data) => {
        if (data && data.isRepeat) return true;
        action();
        return true;
      });
    } catch (error) {
      console.log(`Could not register shortcut ${key}: ${error}`);
    }
  }
}

function bindMenu() {
  if (menuBound) return;
  menuBound = true;
  try {
    menu.removeAllItems();
  } catch (error) {
    console.log(`Could not clear Clip Maker menu: ${error}`);
  }

  const root = menu.item("Clip Maker");
  root.addSubmenuItem(menu.item("Mark In / Out", handleMarkShortcut));
  root.addSubmenuItem(menu.item("Draft Last Seconds", handleQuickClip));
  root.addSubmenuItem(menu.item("Show Editor", showEditor));
  root.addSubmenuItem(menu.item("Reset Draft", resetDraft));
  menu.addItem(root);
  try {
    menu.forceUpdate();
  } catch (error) {
    console.log(`Could not refresh Clip Maker menu: ${error}`);
  }
}

event.on("iina.window-loaded", () => {
  overlay.loadFile("ui/overlay/index.html");
  overlay.setOpacity(1);
  overlay.setClickable(false);
  sidebar.loadFile("ui/sidebar/index.html");
  bindUiMessages();
  bindShortcuts();
  bindMenu();
  postState();
});

event.on("iina.file-loaded", () => {
  refreshDraftSource();
  postState();
});

event.on("iina.media-title-changed", () => {
  refreshDraftSource();
  postState();
});

console.log("Clip Maker plugin loaded");
