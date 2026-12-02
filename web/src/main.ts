import "./style.css";
import { DEVICE_PROFILES, getProfile } from "./devices";
import type { Orientation } from "./devices/types";
import { DeviceFrame } from "./ui/device-frame";
import { Console } from "./ui/console";
import { MockEngine } from "./engine/mock";
import { QemuEngine } from "./engine/qemu";
import type { GuestEngine } from "./engine/types";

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

const app = document.getElementById("app")!;
app.innerHTML = `
  <header class="topbar">
    <div class="brand">🤖 WebDroid <span class="tag">${engine.kind === "qemu-wasm" ? "ARM64 · wasmfb" : "mock preview"}</span></div>
    <div class="controls">
      <label>Device
        <select id="device"></select>
      </label>
      <label>Orientation
        <select id="orientation">
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
      </label>
      <button id="boot">Boot</button>
    </div>
  </header>
  <main class="stage">
    <div id="frameHost" class="frame-host">
      <div id="dropHint" class="drop-hint">Boot, then drag an <b>.apk</b> here</div>
    </div>
    <aside id="consoleHost" class="console-host"></aside>
  </main>
  <footer class="statusbar" id="status">${
    engine.kind === "qemu-wasm"
      ? "Idle — pick a device and press Boot to run a real ARM64 guest in your browser."
      : "Idle — pick a device and press Boot. Simulated guest (engine drop not found; see docs/)."
  }</footer>
`;

const deviceSel = document.getElementById("device") as HTMLSelectElement;
const orientationSel = document.getElementById("orientation") as HTMLSelectElement;
const bootBtn = document.getElementById("boot") as HTMLButtonElement;
const frameHost = document.getElementById("frameHost") as HTMLDivElement;
const dropHint = document.getElementById("dropHint") as HTMLDivElement;
const consoleHost = document.getElementById("consoleHost") as HTMLDivElement;
const status = document.getElementById("status") as HTMLDivElement;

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

function setStatus(msg: string): void {
  status.textContent = msg;
}

function syncOrientationControl(): void {
  orientationSel.value = frame.getOrientation();
}

deviceSel.addEventListener("change", () => {
  const profile = getProfile(deviceSel.value);
  frame.el.remove();
  frame = new DeviceFrame(profile);
  frameHost.insertBefore(frame.el, dropHint);
  syncOrientationControl();
  booted = false;
  con.clear();
  setStatus(`Selected ${profile.name} (${profile.width}×${profile.height} @ ${profile.dpi}dpi). Press Boot.`);
});

orientationSel.addEventListener("change", () => {
  const o = orientationSel.value as Orientation;
  frame.setOrientation(o);
  if (booted) engine.setOrientation(o);
});

engine.onProgress = (t) => frame.showOverlay(t);
engine.onReady = () => frame.hideOverlay();

bootBtn.addEventListener("click", async () => {
  const profile = getProfile(deviceSel.value);
  bootBtn.disabled = true;
  dropHint.style.display = "none";
  con.clear();
  frame.showOverlay("Starting…");
  setStatus(`Booting ${profile.name} …`);
  try {
    frame.setOrientation(orientationSel.value as Orientation);
    await engine.boot(profile, frame.canvas, con.log);
    booted = true;
    if (engine.kind === "qemu-wasm") {
      // The emscripten runtime can't be cleanly re-initialised in the same page,
      // so once a real guest is live we lock device/orientation/boot and point
      // the user at a reload to switch. (The mock can re-boot freely.)
      deviceSel.disabled = true;
      orientationSel.disabled = true;
      bootBtn.textContent = "Running";
      setStatus(`${profile.name} running (ARM64). Drag an .apk onto the screen. Reload the page to switch device.`);
    } else {
      frame.hideOverlay();
      bootBtn.disabled = false;
      setStatus(`${profile.name} running (${engine.kind}). Drag an .apk onto the screen.`);
    }
  } catch (e) {
    frame.showOverlay("Boot failed");
    setStatus(`Boot failed: ${(e as Error).message}`);
    bootBtn.disabled = false;
  }
});

// --- drag & drop APK ---
["dragenter", "dragover"].forEach((ev) =>
  frameHost.addEventListener(ev, (e) => {
    e.preventDefault();
    frameHost.classList.add("dragging");
  }),
);
["dragleave", "drop"].forEach((ev) =>
  frameHost.addEventListener(ev, (e) => {
    e.preventDefault();
    frameHost.classList.remove("dragging");
  }),
);

frameHost.addEventListener("drop", async (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!booted) {
    setStatus("Boot the device first, then drop the APK.");
    return;
  }
  setStatus(`Installing ${file.name} …`);
  const res = await engine.installApk(file, con.log);
  setStatus(res.ok ? `Installed: ${res.detail}` : `Install failed: ${res.detail}`);
});

syncOrientationControl();
