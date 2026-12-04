import "./style.css";
import { DEVICE_PROFILES, getProfile } from "./devices";
import type { Orientation } from "./devices/types";
import { DeviceFrame } from "./ui/device-frame";
import { Console } from "./ui/console";
import { MockEngine } from "./engine/mock";
import { QemuEngine, androidAvailable } from "./engine/qemu";
import type { GuestEngine } from "./engine/types";
import { inspectApk, humanSize } from "./apk/inspect";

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
const hasAndroid = isReal && (await androidAvailable());

const ic = {
  check: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M20 6L9 17l-5-5" stroke="#35e08a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  cpu: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><rect x="7" y="7" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M10 2v3M14 2v3M10 19v3M14 19v3M2 10h3M2 14h3M19 10h3M19 14h3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  lock: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M8 11V8a4 4 0 118 0v3" stroke="currentColor" stroke-width="1.8"/></svg>`,
  phone: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><rect x="7" y="2" width="10" height="20" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M11 18h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  drop: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M12 3v12m0 0l4-4m-4 4l-4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
};

const app = document.getElementById("app")!;
app.innerHTML = `
  <nav class="nav">
    <div class="brand">
      <img class="brand__logo" src="/brand.svg" alt="" />
      <div class="brand__name"><span class="brand__word">WebDroid</span>
        <span class="brand__tag">${isReal ? "ARM64 · wasmfb" : "preview"}</span>
      </div>
    </div>
    <div class="nav__links">
      <a href="#studio">Emulator</a>
      <a href="#features">Why it's different</a>
      <a href="#limits">Honest limits</a>
    </div>
    <a class="btn btn--primary" href="#studio">Launch</a>
  </nav>

  <header class="hero"><div class="wrap"><div class="hero__grid">
    <div class="hero__copy">
      <span class="eyebrow">ARM64 · WebAssembly · 100% client-side</span>
      <h1>Run real ARM Android apps <span class="grad">in your browser.</span></h1>
      <p class="hero__sub">A real AArch64 Android boots in a tab — framed as the device you pick.
        No install, no backend, no account. Drag in an <b>.apk</b> and it runs natively.</p>
      <div class="hero__cta">
        <a class="btn btn--primary" href="#studio">▶ Launch emulator</a>
        <a class="btn btn--ghost" href="#features">See how it works</a>
      </div>
      <ul class="hero__points">
        <li>${ic.check} ARM-native — no translation</li>
        <li>${ic.check} Private by design</li>
        <li>${ic.check} Any device skin</li>
      </ul>
    </div>
    <div class="hero__art"><div class="hero__phone"></div></div>
  </div></div></header>

  <main class="wrap">
    <section id="studio" class="studio">
      <div class="section-head">
        <h2>Emulator</h2>
        <p>Pick a device, press Boot, then drop an APK onto the screen.</p>
      </div>
      <div class="toolbar">
        <label class="field"><span>Device</span><select id="device"></select></label>
        <label class="field"><span>System</span>
          <select id="guest">
            <option value="android" ${hasAndroid ? "selected" : "disabled"}>Android 12${hasAndroid ? "" : " (image not served)"}</option>
            <option value="linux" ${hasAndroid ? "" : "selected"}>Linux (quick test)</option>
          </select>
        </label>
        <label class="field"><span>Orientation</span>
          <select id="orientation"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select>
        </label>
        <label class="field"><span>Screen size</span>
          <div class="range"><input id="zoom" type="range" min="60" max="200" step="10" value="100" /><span class="range__val" id="zoomVal">100%</span></div>
        </label>
        <div class="toolbar__spacer"></div>
        <button class="btn btn--ghost" id="present" title="Presentation mode (Esc to exit)">⤢ Present</button>
        <button class="btn btn--primary" id="boot">▶ Boot</button>
      </div>
      <div class="stage">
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
      </div>
    </section>

    <section id="features" class="section">
      <div class="section-head"><h2>Why it's different</h2><p>Most "Android in the browser" demos can't run real apps. This one boots a real OS.</p></div>
      <div class="features">
        <div class="card"><div class="card__ic">${ic.cpu}</div><h3>ARM-native</h3><p>An AArch64 guest runs ARM <code>.so</code> libraries directly — no proprietary x86 translation layer.</p></div>
        <div class="card"><div class="card__ic">${ic.lock}</div><h3>Private by design</h3><p>Everything runs in your browser via WebAssembly. Your APK is never uploaded — there is no server.</p></div>
        <div class="card"><div class="card__ic">${ic.phone}</div><h3>Any device skin</h3><p>Pick a device profile for correct screen size, DPI and bezel. Decoupled from the guest OS version.</p></div>
        <div class="card"><div class="card__ic">${ic.drop}</div><h3>Drag &amp; drop APKs</h3><p>Drop an app and get an instant compatibility report; install once the Android guest is live.</p></div>
      </div>
    </section>

    <section id="limits" class="section">
      <div class="limits">
        <h2>Honest limits</h2>
        <p class="lead">Full-system emulation in one browser tab is hard. We'd rather be straight about it.</p>
        <ul>
          <li><span>Boot is slow and the UI can lag — it's real emulation, single-threaded.</span></li>
          <li><span>Not every app runs — anything needing <b>Google Play Services</b> / SafetyNet won't.</span></li>
          <li><span>"Pixel 9" means correct <b>screen &amp; skin</b>; the Android version underneath may lag.</span></li>
          <li><span>Needs a modern desktop browser with cross-origin isolation (<b>SharedArrayBuffer</b>).</span></li>
        </ul>
      </div>
    </section>

    <footer class="foot"><div class="foot__row">
      <div class="foot__brand"><img src="/brand.svg" alt="" /> <span><b>WebDroid</b> — real ARM Android, 100% in your browser.</span></div>
      <div>Engine: QEMU (GPLv2), compiled to WebAssembly. No GMS, no proprietary blobs.</div>
    </div></footer>
  </main>

  <footer class="statusbar" id="statusbar">
    <span class="statusbar__dot" id="statusDot"></span>
    <span id="status"></span>
    <span class="statusbar__badge">100% client-side · no backend · ARM64</span>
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

// Three independent, self-scrolling panels: serial console, logcat, root shell.
const con = new Console("Kernel · QEMU", { tone: "busy" });
const logcatCon = new Console("Logcat", { tone: "live", filter: true, maxLines: 5000, placeholder: "Logcat appears once Android's logd is up…" });
let shellPipe: { write(t: string): boolean } | null = null;
const shellCon = new Console("ADB shell (root)", {
  tone: "live",
  placeholder: "Root shell on the guest (/dev/hvc1) — available once Android's init is up…",
  onInput: (d) => {
    if (!shellPipe || !shellPipe.write(d)) shellCon.log("[shell not available yet]");
  },
});
consoleHost.classList.add("panes");
consoleHost.append(con.el, logcatCon.el, shellCon.el);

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

// presentation mode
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
  document.getElementById("studio")?.scrollIntoView({ behavior: "smooth", block: "start" });
  bootBtn.disabled = true;
  dropHint.style.display = "none";
  con.clear();
  frame.showOverlay("Starting…");
  setStatus(`Booting ${profile.name} …`, "busy");
  setLive("idle", "Booting…");
  const guestSel = document.getElementById("guest") as HTMLSelectElement;
  let diskTimer = 0;
  try {
    frame.setOrientation(orientationSel.value as Orientation);
    if (engine instanceof QemuEngine) {
      engine.guest = guestSel.value as "android" | "linux";
      guestSel.disabled = true;
      if (engine.guest === "android") {
        const t0 = performance.now();
        diskTimer = window.setInterval(() => {
          const secs = Math.round((performance.now() - t0) / 1000);
          const rs = engine.restoring ? engine.restoreStats() : null;
          if (rs && rs[1] > 0 && rs[0] < rs[1]) {
            const pct = Math.floor((100 * rs[0]) / rs[1]);
            setStatus(`Instant-on · restoring the running Android · ${pct}% · ${(rs[3] / 1048576).toFixed(0)} MB downloaded · ${secs}s`, "busy");
            return;
          }
          const st = engine.diskStats();
          if (!st) return;
          const mb = (st[2] / 1048576).toFixed(0);
          if (rs && rs[1] > 0) {
            setStatus(`Android running · instant-on (${(rs[3] / 1048576).toFixed(0)} MB state) · ${mb} MB of system image streamed on demand`, "live");
            return;
          }
          setStatus(`Android booting · ${secs}s · streamed ${mb} MB of system image (${st[0]} chunks, ${st[1]} cache hits)`, "busy");
        }, 1000);
      }
    }
    await engine.boot(profile, frame.canvas, con.log);
    if (engine instanceof QemuEngine && engine.guest === "android") {
      engine.openPipe(0, logcatCon.write);
      shellPipe = engine.openPipe(1, shellCon.write);
    }
    booted = true;
    setLive("live", "Running");
    if (isReal) {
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
    if (diskTimer) clearInterval(diskTimer);
    frame.showOverlay("Boot failed");
    setLive("err", "Failed");
    setStatus(`Boot failed: ${(e as Error).message}`, "err");
    bootBtn.disabled = false;
  }
});

// drag & drop + file picker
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
    ? "Ready — pick a device and press Boot to run a real ARM64 guest in your browser."
    : "Ready — pick a device and press Boot. Simulated guest (engine drop not found).",
);
