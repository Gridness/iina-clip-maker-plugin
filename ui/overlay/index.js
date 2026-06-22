const hud = document.getElementById("hud");
const message = document.getElementById("message");
const detail = document.getElementById("detail");
let hideTimer = null;
let bridgeTimer = null;

function bridge() {
  if (typeof iina !== "undefined") return iina;
  if (globalThis.iina) return globalThis.iina;
  if (globalThis.window && globalThis.window.iina) return globalThis.window.iina;
  return null;
}

function handleHud(data) {
  message.textContent = data.message || "";
  detail.textContent = data.detail || "";
  detail.hidden = !data.detail;
  hud.dataset.type = data.type || "mark";
  hud.classList.add("visible");

  clearTimeout(hideTimer);
  if (data.type !== "progress" && data.type !== "error") {
    hideTimer = setTimeout(() => {
      hud.classList.remove("visible");
    }, 2200);
  }
}

function connectBridge() {
  const api = bridge();
  if (!api) return false;
  api.onMessage("hud", handleHud);
  return true;
}

if (!connectBridge()) {
  bridgeTimer = setInterval(() => {
    if (connectBridge()) clearInterval(bridgeTimer);
  }, 100);
}
