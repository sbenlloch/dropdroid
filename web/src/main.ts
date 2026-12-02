import "./style.css";
import { DEVICE_PROFILES, getProfile } from "./devices";
import type { Orientation } from "./devices/types";
import { DeviceFrame } from "./ui/device-frame";
import { Console } from "./ui/console";
import { MockEngine } from "./engine/mock";
import { QemuEngine } from "./engine/qemu";
import type { GuestEngine } from "./engine/types";
import { inspectApk, humanSize } from "./apk/inspect";

// Use the real QEMU-WASM engine when its prebuilt drop is present under /engine/;
// otherwise fall back to the mock so the UI still demos. `?mock` forces the mock.
async function enginePresent(): Promise<boolean> {
  if (new URLSearchParams(location.search).has("mock")) return false;
  try {
    const r = await fetch("/engine/out.js", { method: "HEAD" });
    return r.ok;
  } catch {
    return false;
  }
}
const engine: GuestEngine = (await enginePresent()) ? new QemuEngine() : new MockEngine();
const isReal = engine.kind === "qemu-wasm";

const app = document.getElementById("app")!;
app.innerHTML = `
  <header class="topbar">
    <div class="brand">
      <img class="brand__logo" src="/brand.svg" alt="" />
      <div class="brand__meta">
        <div class="brand__name"><span class="brand__word">WebDroid</span>
          <span class="brand__tag">${isReal ? "ARM64 · wasmfb" : "mock preview"}</span>
        </div>
        <div class="brand__sub">Real ARM Android, 100% in your browser — no backend.</div>
      </div>
    </div>
    <div class="controls">
      <label class="field"><span>Device</span>
        <select id="device"></select>
      </label>
      <label class="field"><span>Orientation</span>
        <select id="orientation">
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
      </label>
      <label class="field"><span>Screen size</span>
        <div class="range">
          <input id="zoom" type="range" min="60" max="200" step="10" value="100" />
          <span class="range__val" id="zoomVal">100%</span>
        </div>
      </label>
      <button class="btn btn--ghost" id="present" title="Presentation mode (Esc to exit)">⤢ Present</button>
      <button class="btn btn--primary" id="boot">▶ Boot</button>
    </div>
  </header>
  <main class="stage">
    <section id="viewport" class="viewport">
      <div class="hud">
        <span class="chip" id="chipEngine"><span class="chip__dot"></span>${isReal ? "qemu-system-aarch64" : "mock engine"}</span>
        <span class="chip" id="chipRes"></span>
        <span class="chip" id="chipLive"><span class="chip__dot"></span>Idle</span>
      </div>
      <div id="frameHost"></div>
      <div id="dropHint" class="drop-hint">Drag an <b>.apk</b> onto the screen, or <button id="pickApk" class="linklike">choose a file</button>
        <input id="apkInput" type="file" accept=".apk,application/vnd.android.package-archive" hidden />
      </div>
    </section>
    <aside id="consoleHost"></aside>
  </main>
  <footer class="statusbar" id="statusbar">
    <span class="statusbar__dot" id="statusDot"></span>
    <span id="status"></span>
    <span class="statusbar__link">100% client-side · no backend · ARM64</span>
  </footer>
  <button class="btn btn--ghost present-exit" id="presentExit">✕ Exit</button>
`;

const deviceSel = document.getElementById("device") as HTMLSelectElement;
const orientationSel = document.getElementById("orientation") as HTMLSelectElement;
const zoomSel = document.getElementById("zoom") as HTMLInputElement;
const zoomVal = document.getElementById("zoomVal") as HTMLSpanElement;
const bootBtn = document.getElementById("boot") as HTMLButtonElement;
const presentBtn = document.getElementById("present") as HTMLButtonElement;
const presentExit = document.getElementById("presentExit") as HTMLButtonElement;
const frameHost = document.getElementById("frameHost") as HTMLDivElement;
const dropHint = document.getElementById("dropHint") as HTMLDivElement;
const viewport = document.getElementById("viewport") as HTMLElement;
const consoleHost = document.getElementById("consoleHost") as HTMLElement;
const status = document.getElementById("status") as HTMLSpanElement;
const statusDot = document.getElementById("statusDot") as HTMLSpanElement;
const chipRes = document.getElementById("chipRes") as HTMLSpanElement;
const chipLive = document.getElementById("chipLive") as HTMLSpanElement;

for (const p of DEVICE_PROFILES) {
  const o = document.createElement("option");
  o.value = p.id;
  o.textContent = p.name;
  deviceSel.appendChild(o);
}

const con = new Console();
consoleHost.appendChild(con.el);

let frame = new DeviceFrame(getProfile(deviceSel.value));
frameHost.appendChild(frame.el);
let booted = false;

engine.onProgress = (t) => frame.showOverlay(t);
engine.onReady = () => {
  frame.hideOverlay();
  setLive("live", "Ready");
};

type Phase = "idle" | "busy" | "live" | "err";
function setStatus(msg: string, phase: Phase = "idle"): void {
  status.textContent = msg;
  statusDot.className = "statusbar__dot" + (phase === "idle" ? "" : ` statusbar__dot--${phase}`);
}
function setLive(phase: Phase, label: string): void {
  chipLive.className = "chip" + (phase === "live" ? " chip--live" : "");
  chipLive.innerHTML = `<span class="chip__dot"></span>${label}`;
}
function refreshResChip(): void {
  const p = getProfile(deviceSel.value);
  const [w, h] = frame.getOrientation() === "portrait" ? [p.width, p.height] : [p.height, p.width];
  chipRes.innerHTML = `<span class="chip__dot"></span>${w}×${h} · ${p.dpi}dpi`;
}

function syncOrientationControl(): void {
  orientationSel.value = frame.getOrientation();
}

deviceSel.addEventListener("change", () => {
  const profile = getProfile(deviceSel.value);
  frame.el.remove();
  frame = new DeviceFrame(profile);
  frame.setScale(Number(zoomSel.value) / 100);
  frameHost.appendChild(frame.el);
  syncOrientationControl();
  refreshResChip();
  booted = false;
  con.clear();
  setLive("idle", "Idle");
  setStatus(`Selected ${profile.name} (${profile.width}×${profile.height} @ ${profile.dpi}dpi). Press Boot.`);
});

orientationSel.addEventListener("change", () => {
  const o = orientationSel.value as Orientation;
  frame.setOrientation(o);
  refreshResChip();
  if (booted) engine.setOrientation(o);
});

zoomSel.addEventListener("input", () => {
  zoomVal.textContent = `${zoomSel.value}%`;
  frame.setScale(Number(zoomSel.value) / 100);
});

// --- presentation mode ---
function enterPresent(): void {
  app.classList.add("present");
  presentBtn.textContent = "⤢ Presenting";
  document.documentElement.requestFullscreen?.().catch(() => {});
}
function exitPresent(): void {
  app.classList.remove("present");
  presentBtn.textContent = "⤢ Present";
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
presentBtn.addEventListener("click", () => (app.classList.contains("present") ? exitPresent() : enterPresent()));
presentExit.addEventListener("click", exitPresent);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && app.classList.contains("present")) exitPresent();
});
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && app.classList.contains("present")) exitPresent();
});

bootBtn.addEventListener("click", async () => {
  const profile = getProfile(deviceSel.value);
  bootBtn.disabled = true;
  dropHint.style.display = "none";
  con.clear();
  frame.showOverlay("Starting…");
  setStatus(`Booting ${profile.name} …`, "busy");
  setLive("idle", "Booting…");
  try {
    frame.setOrientation(orientationSel.value as Orientation);
    await engine.boot(profile, frame.canvas, con.log);
    booted = true;
    setLive("live", "Running");
    if (isReal) {
      // The emscripten runtime can't be cleanly re-initialised in the same page,
      // so once a real guest is live we lock device/orientation/boot.
      deviceSel.disabled = true;
      orientationSel.disabled = true;
      bootBtn.textContent = "● Running";
      bootBtn.className = "btn btn--running";
      setStatus(`${profile.name} running (ARM64). Drag an .apk onto the screen · reload to switch device.`, "live");
    } else {
      frame.hideOverlay();
      bootBtn.disabled = false;
      setStatus(`${profile.name} running (mock). Drag an .apk onto the screen.`, "live");
    }
  } catch (e) {
    frame.showOverlay("Boot failed");
    setLive("err", "Failed");
    setStatus(`Boot failed: ${(e as Error).message}`, "err");
    bootBtn.disabled = false;
  }
});

// --- drag & drop APK ---
["dragenter", "dragover"].forEach((ev) =>
  viewport.addEventListener(ev, (e) => {
    e.preventDefault();
    viewport.classList.add("dragging");
  }),
);
["dragleave", "drop"].forEach((ev) =>
  viewport.addEventListener(ev, (e) => {
    e.preventDefault();
    viewport.classList.remove("dragging");
  }),
);
viewport.addEventListener("drop", (e) => {
  const file = (e as DragEvent).dataTransfer?.files?.[0];
  if (file) void handleApk(file);
});

const pickApk = document.getElementById("pickApk") as HTMLButtonElement;
const apkInput = document.getElementById("apkInput") as HTMLInputElement;
pickApk.addEventListener("click", () => apkInput.click());
apkInput.addEventListener("change", () => {
  const file = apkInput.files?.[0];
  if (file) void handleApk(file);
  apkInput.value = "";
});

async function handleApk(file: File): Promise<void> {
  setStatus(`Inspecting ${file.name} …`, "busy");
  // Client-side compatibility report — works today, no Android guest needed.
  const r = await inspectApk(file);
  if (!r.ok) {
    con.log(`[apk] ✗ ${file.name}: ${r.reason}`);
    setStatus(`Not an installable APK: ${r.reason}`, "err");
    return;
  }
  con.log(`[apk] ${file.name} · ${humanSize(file.size)} on disk, ${humanSize(r.uncompressedBytes)} unpacked`);
  con.log(`[apk] native ABIs: ${r.abis.length ? r.abis.join(", ") : "(none — pure Java/Kotlin)"}`);
  con.log(
    r.arm64Native
      ? "[apk] ✓ ships arm64-v8a — runs NATIVELY on the ARM64 guest (no translation)."
      : r.abis.length
        ? "[apk] ⚠ no arm64-v8a native libs — would need translation (not supported)."
        : "[apk] ✓ no native libs — ABI-independent.",
  );
  con.log(`[apk] ${r.dexCount} dex file(s), ${r.entryCount} entries total.`);

  if (!booted) {
    setStatus(`${file.name}: arm64 ${r.arm64Native ? "✓" : "—"}. Boot the device, then drop it to install.`, "busy");
    return;
  }
  setStatus(`Installing ${file.name} …`, "busy");
  const res = await engine.installApk(file, con.log);
  setStatus(res.ok ? `Installed: ${res.detail}` : `Install: ${res.detail}`, res.ok ? "live" : "err");
}

syncOrientationControl();
refreshResChip();
setLive("idle", "Idle");
setStatus(
  isReal
    ? "Idle — pick a device and press Boot to run a real ARM64 guest in your browser."
    : "Idle — pick a device and press Boot. Simulated guest (engine drop not found).",
);
