import "./style.css";
import { DEVICE_PROFILES, getProfile } from "./devices";
import type { Orientation } from "./devices/types";
import { DeviceFrame } from "./ui/device-frame";
import { Console } from "./ui/console";
import { ic, logo } from "./ui/icons";
import { MockEngine } from "./engine/mock";
import { QemuEngine, androidAvailable, androidGeometry, androidInstantGeometry, KEY } from "./engine/qemu";
import type { GuestEngine, InstallStep } from "./engine/types";
import { pickGeometry } from "./engine/geometry";
import compat from "./compat.json";
import { apkFromQuery } from "./share-link";
import { assessSupport, currentEnvironment } from "./support";
import { displayedFrom, formatElapsed, installActivity, installHint } from "./ui/install-progress";
import { inspectApk, humanSize, type ApkReport } from "./apk/inspect";

const qs = new URLSearchParams(location.search);
async function enginePresent(): Promise<boolean> {
  if (qs.has("mock")) return false;
  try {
    return (await fetch("/engine/out.js", { method: "HEAD" })).ok;
  } catch {
    return false;
  }
}
const engine: GuestEngine = (await enginePresent()) ? new QemuEngine() : new MockEngine();
const qemu = engine instanceof QemuEngine ? engine : null;
if (new URLSearchParams(location.search).has("debug")) (window as unknown as { wd: unknown }).wd = { qemu };
const isReal = !!qemu;
(window as any).__wd = qemu; // debugging / test harness hook
const hasAndroid = isReal && (await androidAvailable());
const instant = hasAndroid ? await androidInstantGeometry() : null;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const app = $("app");
app.innerHTML = `<nav class="sitenav">
  <a class="brand" href="#top" aria-label="Dropdroid">${logo(30)}
    <span class="brand__word">Dropdroid</span><span class="brand__tag">${isReal ? "Preview" : "Demo"}</span></a>
  <div class="sitenav__links">
    <a href="#how">How it works</a>
    <a href="#apps">Apps</a><a href="#features">Features</a><a href="#limits">Limits</a>
  </div>
  <button class="iconbtn" id="themeBtn" title="Light / dark theme">${ic.theme}</button>
  <a class="btn btn--primary" href="#studio" id="ctaNav">${ic.play}<span>Launch</span></a>
</nav>
<div id="top"></div>
<a class="skip" href="#studio">Skip to the emulator</a>
<header class="site site--hero">
  <section class="hero wrap">
    <div class="hero__copy">
      <span class="eyebrow">${ic.bolt} Instant-on · ARM64 · WebAssembly</span>
      <h1>Real Android apps.<br/><span class="grad">Right in the browser.</span></h1>
      <p class="lead">Dropdroid runs a genuine ARM64 Android 12 entirely on your device — no install, no server,
        no account. A running phone is restored in seconds from static files; drop an APK and it installs for real.</p>
      <div class="cta">
        <a class="btn btn--primary btn--lg" href="#studio" id="ctaTop">${ic.power}<span>Launch the emulator</span></a>
        <a class="btn btn--ghost btn--lg" href="#how">How it works</a>
      </div>
      <ul class="hero__facts">
        <li><b>6–20 s</b><span>to a running phone</span></li>
        <li><b>0</b><span>servers or uploads</span></li>
        <li><b>ARM64</b><span>native app code</span></li>
      </ul>
    </div>
    <div class="hero__visual" aria-hidden="true">
      <div class="hero__phone"><div class="bootlogo">${logo(84)}<b>Dropdroid</b><span>Android, instantly.</span><i class="bootlogo__bar"><i></i></i></div></div>
    </div>
  </section>
  <a class="scrollcue" href="#studio" aria-label="Go to the emulator"><span>Open the emulator</span>${ic.down}</a>
</header>
<section class="studio" id="studio">
<div class="shell" id="shell">
  <header class="top">
    <div class="top__group">
      <label class="pick" title="Device profile: screen size, density and frame">
        ${ic.phone}<select id="device"></select></label>
      <label class="pick" title="Guest system">
        ${ic.layers}<select id="guest">
          <option value="android" ${hasAndroid ? "selected" : "disabled"}>Android 12${hasAndroid ? "" : " (image not served)"}</option>
          <option value="linux" ${hasAndroid ? "" : "selected"}>Linux (engine test)</option>
        </select></label>
    </div>
    <div class="top__meters" id="meters" hidden>
      <span class="meter" title="Frames the guest presented per second"><b id="mFps">0</b> fps</span>
      <span class="meter" title="Last tap → first new frame (end-to-end response time)">tap→frame <b id="mLat">–</b></span>
      <span class="meter" title="System image streamed on demand"><b id="mNet">0</b> MB</span>
    </div>
    <div class="top__actions">
      <button class="btn btn--ghost" id="installBtn" title="Install an APK (or drop it anywhere)">${ic.upload}<span>Install APK</span></button>
      <input id="apkInput" type="file" accept=".apk,application/vnd.android.package-archive" hidden />
      <button class="iconbtn" id="dockBtn" title="Show / hide the side panels">${ic.panel}</button>
      <button class="btn btn--primary" id="boot">${ic.power}<span>Power on</span></button>
    </div>
  </header>

  <div class="main">
    <section class="stage" id="stage">
      <div class="device" id="device-host"></div>
      <nav class="rail" id="rail" aria-label="Device controls">
        <button data-act="back" title="Back">${ic.back}</button>
        <button data-act="home" title="Home">${ic.home}</button>
        <button data-act="recents" title="Recent apps">${ic.recents}</button>
        <i></i>
        <button data-act="rotate" title="Rotate (portrait / landscape)">${ic.rotate}</button>
        <button data-act="volup" title="Volume up">${ic.volUp}</button>
        <button data-act="voldown" title="Volume down">${ic.volDown}</button>
        <i></i>
        <button data-act="shot" title="Screenshot (PNG)">${ic.camera}</button>
        <button data-act="zoom" title="Fit to window / actual pixels">${ic.actual}</button>
        <button data-act="focus" title="Focus mode: full screen phone (Esc to leave)">${ic.expand}</button>
      </nav>
    </section>

    <aside class="dock" id="dock">
      <div class="tabs" role="tablist" id="tabs">
        <button role="tab" data-tab="apps" class="on">Apps</button>
        <button role="tab" data-tab="shell">Shell</button>
        <button role="tab" data-tab="logcat">Logcat</button>
        <button role="tab" data-tab="kernel">Kernel</button>
      </div>
      <div class="tabpanes" id="panes">
        <div class="pane on" data-pane="apps">
          <div class="apps">
            <button class="dropcard" id="dropcard">
              ${ic.upload}
              <b>Drop an APK here</b>
              <span>or click to choose · it never leaves your computer</span>
            </button>
            <div class="report" id="report" hidden></div>
            <div class="steps" id="steps" hidden>
              <div data-step="upload"><i></i><span>Copy into the device</span><em></em></div>
              <div data-step="install"><i></i><span>Install &amp; verify</span><em></em></div>
              <div data-step="launch"><i></i><span>Launch</span><em></em></div>
              <p class="steps__activity" id="activity" aria-live="polite"></p>
              <p class="steps__hint" id="hint"></p>
            </div>
            <div class="installed">
              <div class="installed__head"><span>Installed apps</span>
                <button class="linkbtn" id="refreshApps" title="Refresh">${ic.refresh}</button></div>
              <ul id="appList"><li class="muted">Power on the device to see its apps.</li></ul>
            </div>
          </div>
        </div>
        <div class="pane" data-pane="shell" id="paneShell"></div>
        <div class="pane" data-pane="logcat" id="paneLogcat"></div>
        <div class="pane" data-pane="kernel" id="paneKernel"></div>
      </div>
    </aside>
  </div>

  <footer class="status">
    <span class="status__dot" id="statusDot"></span>
    <span class="status__text" id="status"></span>
    <span class="status__bar" id="statusBar" hidden><i></i></span>
    <span class="status__right">${ic.lock}<span>Runs 100% in your browser · nothing is uploaded</span></span>
  </footer>
  <div class="dropzone" id="dropzone"><div>${ic.upload}<b>Drop to install on the device</b><span>.apk · arm64-v8a or pure Java/Kotlin</span></div></div>
</div>

</section>
<main class="site site--after">
  <section class="wrap how" id="how">
    <h2 class="section-title">How it works</h2>
    <div class="how__step"><span>1</span><h3>Restore, don't boot</h3><p>A phone that already booted is saved once and shipped as compressed, content-addressed chunks. Your browser resumes it — seconds instead of minutes.</p></div>
    <div class="how__step"><span>2</span><h3>Stream only what's touched</h3><p>The 2.7 GB system image is never downloaded whole: the virtual disk fetches 1 MB chunks on demand and caches them forever.</p></div>
    <div class="how__step"><span>3</span><h3>Drop an APK</h3><p>It's inspected in the page (package, ABIs, SDK), copied into the device and installed by Android's own package manager.</p></div>
  </section>

  <section class="wrap" id="features"><h2 class="section-title">Why Dropdroid</h2></section>
  <section class="wrap features">
    <div class="card"><div class="card__ic">${ic.cpu}</div><h3>ARM-native</h3><p>A real AArch64 CPU is emulated, so ARM <code>.so</code> libraries run as-is — no proprietary x86 translation layer.</p></div>
    <div class="card"><div class="card__ic">${ic.lock}</div><h3>Private by design</h3><p>Static files only. The emulator, the phone and your APKs live in this tab — there is no backend to send them to.</p></div>
    <div class="card"><div class="card__ic">${ic.phone}</div><h3>Feels like a device</h3><p>Big, crisp, GPU-presented screen; portrait and landscape; back, home, volume, screenshots and a root shell.</p></div>
    <div class="card"><div class="card__ic">${ic.upload}</div><h3>Shareable demos</h3><p>Open <code>?apk=https://…/app.apk</code> and the device installs that app as soon as it is on: a try-it link for customers, testers or docs.</p></div>
    <div class="card"><div class="card__ic">${ic.layers}</div><h3>Developer tools built in</h3><p>Logcat with filters, a root <code>adb</code>-style shell and the kernel console, side by side with the phone.</p></div>
  </section>

  <section class="wrap compat" id="apps">
    <h2 class="section-title">Tested apps</h2>
    <p class="compat__note">Each one installs, opens and draws in our automated test of this Android image (run on the same emulator built natively, so it does not measure browser speed).</p>
    <ul class="compat__list">${compat.map((a) => `<li><b>${a.name}</b><span>${a.kind}</span></li>`).join("")}</ul>
  </section>

  <section class="wrap faq" id="faq">
    <h2 class="section-title">Questions</h2>
    <details><summary>Is my APK uploaded anywhere?</summary><p>No. The page has no backend: the emulator, Android and your APK all stay in this browser tab. Close the tab and they are gone.</p></details>
    <details><summary>Which APKs work?</summary><p>Apps built for 64-bit ARM (<code>arm64-v8a</code>) or written only in Java/Kotlin, that do not need Google Play Services. Eight open-source and sample apps pass our automated install-and-open test.</p></details>
    <details><summary>Why is a new app slow to show its first screen?</summary><p>Android draws with software rendering on an emulated processor. The first time an app draws, its graphics programs are compiled on that processor, which takes a few minutes. The install itself takes about a minute.</p></details>
    <details><summary>Can I share a live demo of my app?</summary><p>Yes: link to <code>/?apk=https://your-host/app.apk</code>. Visitors press Power on and the app installs itself.</p></details>
    <details><summary>Which browsers and computers?</summary><p>A desktop Chrome, Edge or Firefox with at least 4 GB of free memory. Phones and tablets are not supported.</p></details>
  </section>

  <section class="wrap limits" id="limits">
    <h2>Honest limits</h2>
    <ul>
      <li>Full-system emulation in a tab is many times slower than a phone, and graphics are drawn by the CPU: a new app can take minutes to show its first screen. Not for games.</li>
      <li>Apps that need Google Play Services / SafetyNet won't run (no GMS is shipped).</li>
      <li>Device profiles set the screen, density and frame; underneath it's always Android 12.</li>
      <li>Needs a desktop browser with cross-origin isolation (SharedArrayBuffer) and ~4 GB of free RAM.</li>
    </ul>
  </section>

  <footer class="wrap foot">
    <span class="foot__brand">${logo(22)} <b>Dropdroid</b> — real ARM Android, 100% in your browser.</span>
    <span>Engine: QEMU (GPLv2) compiled to WebAssembly · Android: AOSP (Apache 2.0) · no GMS, no proprietary blobs.</span>
  </footer>
</main>`;

// ---------------------------------------------------------------- elements
const shellEl = $("shell");
const deviceSel = $<HTMLSelectElement>("device");
const guestSel = $<HTMLSelectElement>("guest");
const bootBtn = $<HTMLButtonElement>("boot");
const stage = $("stage");
const deviceHost = $("device-host");
const rail = $("rail");
const status = $("status");
const statusDot = $("statusDot");
const statusBar = $("statusBar");
const apkInput = $<HTMLInputElement>("apkInput");

for (const p of DEVICE_PROFILES) {
  const o = document.createElement("option");
  o.value = p.id;
  const fast = instant && pickGeometry(androidGeometry(p), instant) === instant;
  o.textContent = p.name + (fast ? "  ⚡ instant" : instant ? "  · cold boot (slow)" : "");
  deviceSel.appendChild(o);
}

// ---------------------------------------------------------------- panes
const kernelCon = new Console("Kernel · QEMU serial", { tone: "busy", maxLines: 4000 });
const logcatCon = new Console("Logcat", { tone: "live", filter: true, maxLines: 5000, placeholder: "Logcat streams here once Android's logd is up…" });
let shellCh: { type(t: string): boolean } | null = null;
const shellCon = new Console("Root shell (adb shell)", {
  tone: "live",
  placeholder: "A root shell on the device (/dev/hvc1) — available once Android is up…",
  onInput: (d) => {
    if (!shellCh || !shellCh.type(d)) shellCon.log("[shell not available yet]");
  },
});
$("paneShell").append(shellCon.el);
$("paneLogcat").append(logcatCon.el);
$("paneKernel").append(kernelCon.el);
const log = kernelCon.log;

const tabs = $("tabs");
function showTab(name: string): void {
  tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  $("panes").querySelectorAll<HTMLElement>(".pane").forEach((p) => p.classList.toggle("on", p.dataset.pane === name));
}
tabs.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (b?.dataset.tab) showTab(b.dataset.tab);
});
$("dockBtn").addEventListener("click", () => {
  shellEl.classList.toggle("nodock");
  fitDevice();
});
if (window.innerWidth < 1100) shellEl.classList.add("nodock");

// ---------------------------------------------------------------- the phone
const welcome = document.createElement("div");
welcome.className = "welcome";
welcome.innerHTML = `${logo(56)}
  <h2>Android 12</h2>
  <p>${hasAndroid ? (instant ? "Instant-on · ready in seconds" : "Cold boot · a few minutes") : isReal ? "Linux test guest" : "Simulated preview"}</p>
  <button class="btn btn--primary btn--lg" id="welcomeBoot">${ic.power}<span>Power on</span></button>
  <small>ARM64 · runs on your device</small>`;
let frame = new DeviceFrame(getProfile(deviceSel.value), welcome);
deviceHost.appendChild(frame.el);
if (qemu) qemu.mapPointer = (x, y) => frame.toGuest(x, y);

function fitDevice(): void {
  const r = stage.getBoundingClientRect();
  const railW = rail.getBoundingClientRect().width;
  const pad = 20;
  frame.setRoom(r.width - railW - 3 * pad, r.height - 2 * pad);
}
new ResizeObserver(fitDevice).observe(stage);
window.addEventListener("resize", fitDevice);

let booted = false;
type Phase = "idle" | "busy" | "live" | "err";
function setStatus(msg: string, phase: Phase = "idle", pct?: number): void {
  status.textContent = msg;
  statusDot.className = "status__dot" + (phase === "idle" ? "" : ` status__dot--${phase}`);
  statusBar.hidden = pct === undefined;
  if (pct !== undefined) (statusBar.firstElementChild as HTMLElement).style.width = `${Math.max(1, Math.min(100, pct))}%`;
}

deviceSel.addEventListener("change", () => {
  const profile = getProfile(deviceSel.value);
  frame.el.remove();
  frame = new DeviceFrame(profile, welcome);
  deviceHost.appendChild(frame.el);
  fitDevice();
  setStatus(`${profile.name}: ${profile.width}×${profile.height} @ ${profile.dpi} dpi. Press Power on.`);
});

engine.onProgress = (t) => frame.showOverlay(t);
// The screen is shown once the guest painted AND (instant-on) the saved RAM is in.
let painted = false, restored = false, bootT0 = 0;
// Boot-progress interval, module-scoped so power-off can stop it.
let bootTimer = 0;
function maybeReveal(): void {
  if (!painted || !restored) return;
  frame.hideOverlay();
  if (qemu?.geometry) frame.setFramebuffer(qemu.geometry.w, qemu.geometry.h);
  // keep the phone framed (the engine start-up can nudge the page scroll)
  const st = $("studio").getBoundingClientRect().top;
  if (Math.abs(st - 60) < 200) $("studio").scrollIntoView({ block: "start" });
  const secs = ((performance.now() - bootT0) / 1000).toFixed(1);
  log(`[webdroid] on screen after ${secs} s`);
  setStatus(`${getProfile(deviceSel.value).name} is running (on screen in ${secs} s). Drop an APK anywhere to install it.`, "live");
}
engine.onReady = () => { painted = true; maybeReveal(); };

// ---------------------------------------------------------------- boot
const sharedApk = apkFromQuery(location.search, location.href);

async function installShared(url: URL): Promise<void> {
  setStatus(`Downloading ${url.pathname.split("/").pop()}…`, "busy");
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const name = decodeURIComponent(url.pathname.split("/").pop() || "app.apk");
    await handleApk(new File([await res.blob()], name));
  } catch (e) {
    setStatus(`Could not load the linked app (${(e as Error).message}). The server must allow cross-origin downloads.`, "err");
  }
}

let bootRetried = false;
async function boot(): Promise<void> {
  if (booted || bootBtn.disabled) return;
  const profile = getProfile(deviceSel.value);
  $("studio").scrollIntoView({ behavior: "smooth", block: "start" });
  bootBtn.disabled = true;
  frame.showOverlay("Starting…", 1);
  setStatus(`Powering on ${profile.name}…`, "busy", 1);
  bootT0 = performance.now();
  if (bootTimer) clearInterval(bootTimer);
  try {
    frame.setOrientation("portrait");
    if (qemu) {
      qemu.guest = guestSel.value as "android" | "linux";
      guestSel.disabled = true;
      deviceSel.disabled = true;
      if (qemu.guest === "android") {
        const t0 = performance.now();
        bootTimer = window.setInterval(() => {
          const secs = Math.round((performance.now() - t0) / 1000);
          const rs = qemu.restoring ? qemu.restoreStats() : null;
          if (!restored && (!qemu.restoring || (rs && rs[1] > 0 && rs[0] >= rs[1]))) {
            restored = true;
            maybeReveal();
          }
          if (!restored && rs && rs[1] > 0) {
            const pct = (100 * rs[0]) / rs[1];
            frame.showOverlay(`Restoring a running Android · ${Math.floor(pct)}%`, pct);
            setStatus(`Instant-on · restoring the saved device · ${Math.floor(pct)}% · ${(rs[3] / 1048576).toFixed(0)} MB fetched · ${secs}s`, "busy", pct);
          } else if (!booted || !painted) {
            const st = qemu.diskStats();
            const mb = st ? (st[2] / 1048576).toFixed(0) : "0";
            if (!qemu.restoring) setStatus(`Booting Android · ${secs}s · ${mb} MB of system image streamed`, "busy");
          }
          updateMeters();
        }, 500);
      }
    }
    await engine.boot(profile, frame.canvas, log);
    if (qemu && qemu.guest === "android") {
      qemu.openPipe(0, (text) => { logcatCon.write(text); noteActivity(text); });
      shellCh = qemu.attachShell(shellCon.write);
      setTimeout(refreshApps, 1500);
    }
    booted = true;
    if (sharedApk) setTimeout(() => void installShared(sharedApk), 3000);
    bootBtn.innerHTML = `<span class="live-dot"></span><span>Running</span>`;
    bootBtn.className = "btn btn--running";
    // Re-enable so the Running button can power the device off (frees the ~4 GB).
    bootBtn.disabled = false;
    $("meters").hidden = !qemu;
    if (!qemu || qemu.guest !== "android") { restored = true; maybeReveal(); }
    if (!qemu) { frame.hideOverlay(); bootBtn.disabled = false; }
  } catch (e) {
    if (bootTimer) { clearInterval(bootTimer); bootTimer = 0; }
    const msg = (e as Error).message || "";
    // A fresh reload while a guest was running can fail because the previous
    // ~4 GB WebAssembly.Memory has not been released yet. Give the browser a
    // moment to reclaim it and retry once before giving up.
    if (/allocate memory|out of memory/i.test(msg) && !bootRetried) {
      bootRetried = true;
      frame.showOverlay("Freeing memory…");
      setStatus("Low on memory from a previous run — retrying in a few seconds…", "busy");
      bootBtn.disabled = false;
      setTimeout(() => void boot(), 4000);
      return;
    }
    frame.showOverlay("Boot failed");
    const hint = /allocate memory|out of memory/i.test(msg)
      ? "Out of memory. Close other tabs and reload — the engine needs a few GB free."
      : msg;
    setStatus(`Boot failed: ${hint}`, "err");
    bootBtn.disabled = false;
  }
}
const POWERED_OFF_KEY = "wd-powered-off";
function powerOff(): void {
  if (!booted) return;
  if (bootTimer) { clearInterval(bootTimer); bootTimer = 0; }
  // Stop the guest CPU, timers and pipes right away.
  try { engine.dispose(); } catch { /* ignore */ }
  booted = false;
  shellCh = null;
  // The engine's ~4 GB WebAssembly.Memory cannot be reclaimed in-page (emscripten
  // has no mid-run teardown; it stays pinned and a second boot would stack another
  // ~4 GB). A document reload is the only reliable way to give it back to the OS,
  // so power-off reloads and a flag restores the powered-off studio view.
  try { sessionStorage.setItem(POWERED_OFF_KEY, "1"); } catch { /* ignore */ }
  setStatus("Powering off — freeing memory…", "busy");
  frame.showOverlay("Freeing memory…");
  bootBtn.disabled = true;
  location.reload();
}

bootBtn.addEventListener("click", () => (booted ? powerOff() : boot()));
// On close/reload the browser tears the page down and frees the engine memory;
// dispose() just stops the guest cleanly first.
window.addEventListener("pagehide", () => { try { engine.dispose(); } catch { /* ignore */ } });
welcome.querySelector("#welcomeBoot")!.addEventListener("click", boot);
for (const id of ["ctaTop", "ctaNav"]) $(id).addEventListener("click", (e) => {
  e.preventDefault();
  $("studio").scrollIntoView({ behavior: "smooth", block: "start" });
});

// ---------------------------------------------------------------- theme
const themeKey = "webdroid-theme";
function applyTheme(t: string): void {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "light" ? "#f5f7fb" : "#06080d");
}
applyTheme(localStorage.getItem(themeKey) ?? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
$("themeBtn").addEventListener("click", () => {
  const t = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  localStorage.setItem(themeKey, t);
  applyTheme(t);
});

// ---------------------------------------------------------------- meters
let lastFrames = 0, lastT = performance.now();
function updateMeters(): void {
  if (!qemu) return;
  const st = qemu.frameStats;
  const now = performance.now();
  if (st) {
    const fps = ((st.frames - lastFrames) * 1000) / Math.max(1, now - lastT);
    $("mFps").textContent = fps < 10 ? fps.toFixed(1) : fps.toFixed(0);
    lastFrames = st.frames;
    lastT = now;
  }
  if (qemu.lastTapLatency) $("mLat").textContent = `${Math.round(qemu.lastTapLatency)} ms`;
  const d = qemu.diskStats();
  if (d) $("mNet").textContent = ((d[2] + (qemu.restoreStats()?.[3] ?? 0)) / 1048576).toFixed(0);
}
setInterval(() => booted && updateMeters(), 1000);

// ---------------------------------------------------------------- rail
let rotating = false;
rail.addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  const act = b.dataset.act;
  if (act === "zoom") {
    frame.setZoom(frame.getZoom() === "fit" ? "1:1" : "fit");
    b.innerHTML = frame.getZoom() === "fit" ? ic.actual : ic.fit;
    return fitDevice();
  }
  if (act === "focus") return toggleFocus();
  if (act === "shot") return screenshot();
  if (!booted) return setStatus("Power on the device first.", "idle");
  if (!qemu) return;
  if (act === "back") qemu.tapKey(KEY.back);
  else if (act === "home") qemu.tapKey(KEY.home);
  else if (act === "volup") qemu.tapKey(KEY.volUp);
  else if (act === "voldown") qemu.tapKey(KEY.volDown);
  else if (act === "recents") void qemu.run("input keyevent KEYCODE_APP_SWITCH");
  else if (act === "rotate" && !rotating) {
    rotating = true;
    const o: Orientation = frame.getOrientation() === "portrait" ? "landscape" : "portrait";
    setStatus(`Rotating to ${o}…`, "busy");
    qemu.setOrientation(o);
    frame.setOrientation(o);
    fitDevice();
    setTimeout(() => { rotating = false; setStatus(`${o[0].toUpperCase() + o.slice(1)}.`, "live"); }, 800);
  }
});

async function screenshot(): Promise<void> {
  const blob = qemu ? await qemu.screenshot() : null;
  if (!blob) return setStatus("Nothing on screen yet.", "idle");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `dropdroid-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  setStatus("Screenshot saved.", "live");
}

function toggleFocus(): void {
  const on = !shellEl.classList.contains("focus");
  shellEl.classList.toggle("focus", on);
  if (on) shellEl.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  requestAnimationFrame(fitDevice);
}
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && shellEl.classList.contains("focus")) {
    shellEl.classList.remove("focus");
    requestAnimationFrame(fitDevice);
  }
});

// ---------------------------------------------------------------- apps
const appList = $("appList");
async function refreshApps(): Promise<void> {
  if (!qemu || !booted) return;
  const r = await qemu.run("cmd package list packages -3");
  const pkgs = r.out.split(/\s+/).filter((l) => l.startsWith("package:")).map((l) => l.slice(8)).sort();
  appList.innerHTML = pkgs.length ? "" : `<li class="muted">No apps installed yet — drop an APK.</li>`;
  for (const p of pkgs) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="app__ic">${p.split(".").pop()!.slice(0, 1).toUpperCase()}</span><span class="app__pkg">${p}</span>
      <button class="iconbtn iconbtn--sm" data-launch title="Open">${ic.play}</button>
      <button class="iconbtn iconbtn--sm" data-rm title="Uninstall (click twice)">${ic.trash}</button>`;
    li.querySelector("[data-launch]")!.addEventListener("click", async () => {
      setStatus(`Opening ${p}…`, "busy");
      const act = (await qemu.run(`cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${p} | tail -1`)).out.trim();
      if (act.includes("/")) await qemu.run(`am start -n ${act} >/dev/null`);
      setStatus(`${p} opened.`, "live");
    });
    const rm = li.querySelector<HTMLButtonElement>("[data-rm]")!;
    rm.addEventListener("click", async () => {
      if (!rm.classList.contains("armed")) {
        rm.classList.add("armed");
        rm.title = "Click again to uninstall";
        setTimeout(() => rm.classList.remove("armed"), 3000);
        return;
      }
      setStatus(`Uninstalling ${p}…`, "busy");
      const out = (await qemu.run(`pm uninstall ${p}`)).out.trim();
      setStatus(`${p}: ${out}`, /Success/.test(out) ? "live" : "err");
      void refreshApps();
    });
    appList.appendChild(li);
  }
}
$("refreshApps").addEventListener("click", () => void refreshApps());

// ---------------------------------------------------------------- APK drop / install
$("installBtn").addEventListener("click", () => apkInput.click());
$("dropcard").addEventListener("click", () => apkInput.click());
apkInput.addEventListener("change", () => {
  const f = apkInput.files?.[0];
  if (f) void handleApk(f);
  apkInput.value = "";
});
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  shellEl.classList.add("dragging");
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) { dragDepth = 0; shellEl.classList.remove("dragging"); }
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  shellEl.classList.remove("dragging");
  const f = e.dataTransfer?.files?.[0];
  if (f) void handleApk(f);
});

const report = $("report");
const steps = $("steps");
function renderReport(file: File, r: ApkReport): void {
  report.hidden = false;
  const abi = r.arm64Native
    ? `<span class="pill pill--ok">arm64-v8a · native</span>`
    : r.abis.length ? `<span class="pill pill--warn">${r.abis.join(", ")} · no arm64</span>` : `<span class="pill pill--ok">no native code</span>`;
  report.innerHTML = `
    <div class="report__head"><span class="app__ic app__ic--lg">${(r.packageName ?? file.name).split(".").slice(-1)[0].slice(0, 1).toUpperCase()}</span>
      <div><b>${r.packageName ?? file.name}</b><span>${r.versionName ? "v" + r.versionName + " · " : ""}${humanSize(file.size)}</span></div></div>
    <div class="report__grid">
      <span>ABI</span><span>${abi}</span>
      <span>SDK</span><span>min ${r.minSdk ?? "?"} · target ${r.targetSdk ?? "?"} ${r.minSdk && r.minSdk > 31 ? `<span class="pill pill--warn">needs Android ${r.minSdk}</span>` : ""}</span>
      <span>Code</span><span>${r.dexCount} dex · ${humanSize(r.uncompressedBytes)} unpacked</span>
    </div>`;
}
function setStep(step: InstallStep | "reset", pct?: number, err?: string): void {
  steps.hidden = false;
  const order: InstallStep[] = ["upload", "install", "launch", "done"];
  const cur = step === "reset" ? -1 : order.indexOf(step);
  steps.querySelectorAll<HTMLElement>("[data-step]").forEach((el) => {
    const i = order.indexOf(el.dataset.step as InstallStep);
    el.className = i < cur ? "done" : i === cur ? (err ? "err" : "doing") : "";
    const em = el.querySelector("em")!;
    em.textContent = i === cur && pct !== undefined ? `${Math.floor(pct)}%` : i === cur && err ? err : "";
  });
}

let watch: { step: InstallStep; since: number; timer: number } | null = null;

let displayWaiter: { pkg: string; resolve: (took: string) => void } | null = null;

/** Resolves with Android's own "Displayed" time once the app has drawn. */
function waitDisplayed(pkg: string, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { displayWaiter = null; resolve(null); }, timeoutMs);
    displayWaiter = { pkg, resolve: (took) => { clearTimeout(timer); displayWaiter = null; resolve(took); } };
  });
}

function noteActivity(text: string): void {
  const shown = displayWaiter && displayedFrom(text);
  if (shown && displayWaiter?.pkg === shown.pkg) displayWaiter.resolve(shown.took);
  if (!watch) return;
  const what = installActivity(text);
  if (what) $("activity").textContent = what;
}

/** Ticks the elapsed time of the running step; null stops it. */
function watchStep(step: InstallStep | null): void {
  if (watch && watch.step === step) return;
  if (watch) clearInterval(watch.timer);
  watch = null;
  $("activity").textContent = "";
  $("hint").textContent = "";
  if (!step || step === "done") return;
  const since = performance.now();
  const timer = window.setInterval(() => {
    const ms = performance.now() - since;
    const em = steps.querySelector<HTMLElement>(`[data-step="${step}"] em`)!;
    if (step !== "upload") em.textContent = formatElapsed(ms);
    $("hint").textContent = installHint(step, ms);
  }, 1000);
  watch = { step, since, timer };
}

async function handleApk(file: File): Promise<void> {
  showTab("apps");
  if (shellEl.classList.contains("nodock")) { shellEl.classList.remove("nodock"); fitDevice(); }
  setStatus(`Inspecting ${file.name}…`, "busy");
  const r = await inspectApk(file);
  if (!r.ok) {
    report.hidden = false;
    report.innerHTML = `<div class="report__err"><b>${file.name}</b><span>${r.reason}</span></div>`;
    steps.hidden = true;
    return setStatus(`Not an installable APK: ${r.reason}`, "err");
  }
  renderReport(file, r);
  log(`[apk] ${file.name}: ${r.packageName ?? "?"} ${r.versionName ?? ""} · ABIs ${r.abis.join(",") || "none"} · ${r.dexCount} dex`);
  if (!booted) {
    steps.hidden = true;
    return setStatus(`${r.packageName ?? file.name} checked. Power on the device to install it.`, "idle");
  }
  setStep("reset");
  const res = await engine.installApk(file, log, (step, pct) => {
    if (step === "done") return; // done = the app has drawn, see below
    setStep(step, pct);
    watchStep(step);
    if (step === "upload") setStatus(`Copying ${file.name} into the device…`, "busy", pct);
    if (step === "install") setStatus(`Android is installing ${r.packageName ?? file.name} (verifying)…`, "busy");
    if (step === "launch") setStatus(`Launching ${r.packageName ?? ""}…`, "busy");
  }, r.packageName);
  if (res.ok) {
    void refreshApps();
    setStatus(`Installed ${res.detail}. Waiting for its first screen…`, "busy");
    const took = await waitDisplayed(res.detail, 15 * 60_000);
    watchStep(null);
    setStep("done");
    setStatus(took ? `${res.detail} is open (first screen after ${took}).` : `Installed ${res.detail}.`, "live");
  } else {
    watchStep(null);
    const cur = steps.querySelector<HTMLElement>(".doing")?.dataset.step as InstallStep | undefined;
    setStep(cur ?? "upload", undefined, "failed");
    setStatus(`Install failed: ${res.detail}`, "err");
  }
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && shellEl.classList.contains("focus") && !document.fullscreenElement) toggleFocus();
});

fitDevice();
setStatus(
  hasAndroid
    ? instant ? "Ready. Power on to restore a running Android in seconds." : "Ready. Power on to boot Android."
    : isReal ? "Ready. The Android image isn't served here — Linux test guest available." : "Preview mode (engine not found): simulated device.",
);
if (sharedApk) setStatus(`This link installs ${sharedApk.pathname.split("/").pop()} once the device is on. Power on to start.`, "idle");
const support = qemu ? assessSupport(currentEnvironment()) : { blocking: [], warnings: [] };
support.warnings.forEach((w) => log(`[support] ${w}`));
if (support.blocking.length) {
  bootBtn.disabled = true;
  setStatus(support.blocking[0], "err");
  support.blocking.forEach((b) => log(`[support] ${b}`));
} else if (support.warnings.length) {
  setStatus(`${support.warnings[0]} You can still try.`, "idle");
}
if (qs.has("autoboot") && !support.blocking.length) void boot();

// Came back from a power-off reload: override the init status to show the studio
// powered off, memory freed. Done last so it wins over the "Ready" message above.
if (sessionStorage.getItem(POWERED_OFF_KEY)) {
  try { sessionStorage.removeItem(POWERED_OFF_KEY); } catch { /* ignore */ }
  frame.showOverlay("Powered off");
  setStatus("Powered off — memory released. Press Power on to restore.", "idle");
  $("studio").scrollIntoView({ block: "start" });
}
