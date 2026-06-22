const byId = (id) => document.getElementById(id);

const els = {
  title: byId("title"),
  rangeLabel: byId("rangeLabel"),
  positionLabel: byId("positionLabel"),
  timeline: byId("timeline"),
  range: byId("range"),
  playhead: byId("playhead"),
  inHandle: byId("inHandle"),
  outHandle: byId("outHandle"),
  inTime: byId("inTime"),
  outTime: byId("outTime"),
  inBack: byId("inBack"),
  inForward: byId("inForward"),
  outBack: byId("outBack"),
  outForward: byId("outForward"),
  markInBtn: byId("markInBtn"),
  markOutBtn: byId("markOutBtn"),
  quickBtn: byId("quickBtn"),
  quickSeconds: byId("quickSeconds"),
  saveBtn: byId("saveBtn"),
  resetBtn: byId("resetBtn"),
  revealBtn: byId("revealBtn"),
  recent: byId("recent"),
  debug: byId("debug"),
};

let state = null;
let dragging = null;
let activeMark = "in";
let iinaApi = null;
let bridgeTimer = null;

function bridge() {
  if (typeof iina !== "undefined") return iina;
  if (globalThis.iina) return globalThis.iina;
  if (globalThis.window && globalThis.window.iina) return globalThis.window.iina;
  return null;
}

function debug(text) {
  if (els.debug) els.debug.textContent = text;
}

function post(name, data = {}) {
  const api = iinaApi || bridge();
  debug(api ? `Sent: ${name}` : `No IINA bridge for: ${name}`);
  if (api) api.postMessage(name, data);
}

function secondsToPercent(seconds) {
  const duration = Math.max(Number(state && state.duration) || 0, 0.001);
  return Math.min(Math.max((Number(seconds) || 0) / duration, 0), 1) * 100;
}

function percentToSeconds(clientX) {
  const rect = els.timeline.getBoundingClientRect();
  const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
  return ratio * (Number(state.duration) || 0);
}

function formatTime(seconds) {
  if (!Number.isFinite(Number(seconds))) return "--";
  const safe = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const ss = s.toFixed(3).padStart(6, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function render(nextState) {
  state = nextState;
  debug(`State received: ${formatTime(state.current || 0)}`);
  const draft = state.draft || {};
  const range = state.range;
  const duration = Number(state.duration) || 0;
  const current = Number(state.current) || 0;
  const inSeconds = Number.isFinite(draft.in) ? draft.in : current;
  const outSeconds = Number.isFinite(draft.out) ? draft.out : current;
  const start = range ? range.start : Math.min(inSeconds, outSeconds);
  const end = range ? range.end : Math.max(inSeconds, outSeconds);

  els.title.textContent = draft.title || "No clip draft";
  els.positionLabel.textContent = `${formatTime(current)} / ${formatTime(duration)}`;
  els.rangeLabel.textContent = range ? `Duration ${formatTime(range.duration)}` : "Set in and out marks";
  els.inTime.textContent = formatTime(draft.in);
  els.outTime.textContent = formatTime(draft.out);
  els.quickSeconds.value = String((state.prefs && state.prefs.quickClipSeconds) || 30);

  els.playhead.style.left = `${secondsToPercent(current)}%`;
  els.inHandle.style.left = `${secondsToPercent(inSeconds)}%`;
  els.outHandle.style.left = `${secondsToPercent(outSeconds)}%`;
  els.inHandle.dataset.active = activeMark === "in" ? "true" : "false";
  els.outHandle.dataset.active = activeMark === "out" ? "true" : "false";
  els.range.style.left = `${secondsToPercent(start)}%`;
  els.range.style.width = `${Math.max(0, secondsToPercent(end) - secondsToPercent(start))}%`;

  const hasMarks = Number.isFinite(draft.in) || Number.isFinite(draft.out);
  els.saveBtn.disabled = !state.canExport;
  els.resetBtn.disabled = !hasMarks || state.exporting;
  els.revealBtn.disabled = !firstDoneExport();
  renderRecent(state.recentExports || []);
}

function renderRecent(exports) {
  if (!exports.length) {
    els.recent.className = "empty";
    els.recent.textContent = "No exports yet.";
    return;
  }
  els.recent.className = "";
  els.recent.innerHTML = "";
  for (const item of exports) {
    const row = document.createElement("div");
    row.className = "export";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = item.title || "Clip";
    const status = document.createElement("div");
    status.className = "status";
    status.textContent = `${formatTime(item.start)} - ${formatTime(item.end)} · ${item.status}`;
    const button = document.createElement("button");
    button.textContent = item.status === "done" ? "Reveal in Finder" : "Reveal";
    button.disabled = item.status !== "done";
    button.addEventListener("click", () => post("reveal", { path: item.outputPath }));
    row.append(name, status, button);
    els.recent.append(row);
  }
}

function firstDoneExport() {
  if (!state || !Array.isArray(state.recentExports)) return null;
  return state.recentExports.find((item) => item.status === "done");
}

function beginHandleDrag(event) {
  const target = event.currentTarget;
  dragging = target.dataset.name;
  activeMark = dragging;
  target.setPointerCapture(event.pointerId);
  post("drag-start");
  post("set-mark", { name: dragging, seconds: percentToSeconds(event.clientX) });
}

function moveHandle(event) {
  if (!dragging) return;
  post("set-mark", { name: dragging, seconds: percentToSeconds(event.clientX) });
}

function endHandleDrag(event) {
  if (!dragging) return;
  event.currentTarget.releasePointerCapture(event.pointerId);
  post("drag-end");
  dragging = null;
}

function nudge(name, direction) {
  activeMark = name;
  post("nudge", { name, direction });
}

els.inHandle.addEventListener("pointerdown", beginHandleDrag);
els.outHandle.addEventListener("pointerdown", beginHandleDrag);
els.inHandle.addEventListener("pointermove", moveHandle);
els.outHandle.addEventListener("pointermove", moveHandle);
els.inHandle.addEventListener("pointerup", endHandleDrag);
els.outHandle.addEventListener("pointerup", endHandleDrag);
els.inHandle.addEventListener("pointercancel", endHandleDrag);
els.outHandle.addEventListener("pointercancel", endHandleDrag);

els.inBack.addEventListener("click", () => nudge("in", -1));
els.inForward.addEventListener("click", () => nudge("in", 1));
els.outBack.addEventListener("click", () => nudge("out", -1));
els.outForward.addEventListener("click", () => nudge("out", 1));
els.markInBtn.addEventListener("click", () => post("mark-current", { name: "in" }));
els.markOutBtn.addEventListener("click", () => post("mark-current", { name: "out" }));
els.quickBtn.addEventListener("click", () => post("quick", { seconds: Number(els.quickSeconds.value) || 30 }));
els.saveBtn.addEventListener("click", () => post("save"));
els.resetBtn.addEventListener("click", () => post("reset"));
els.revealBtn.addEventListener("click", () => {
  const item = firstDoneExport();
  if (item) post("reveal", { path: item.outputPath });
});

function connectBridge() {
  const api = bridge();
  if (!api) {
    debug("Waiting for IINA bridge...");
    return false;
  }
  iinaApi = api;
  iinaApi.onMessage("state", render);
  debug("Connected to IINA");
  post("ready");
  return true;
}

if (!connectBridge()) {
  bridgeTimer = setInterval(() => {
    if (connectBridge()) clearInterval(bridgeTimer);
  }, 100);
}
