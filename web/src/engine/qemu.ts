import { WdPipe, ShellChannel } from "./pipes";
import { Presenter, type FrameStats, type PixelOrder } from "./present";
import type { DeviceProfile, Orientation } from "../devices/types";
import { pickGeometry } from "./geometry";
import { engineBase, gpuRequested } from "./mode";
import type { GuestEngine, InstallResult, InstallStep, LogFn } from "./types";

/**
 * Real engine: qemu-system-aarch64 compiled to WebAssembly (fork of
 * ktock/qemu-wasm) with our custom `wasmfb` display/input backend.
 *
 * The engine is a prebuilt drop in /engine/ (served from web/public/engine/,
 * git-ignored — build with scripts/build-wasm-display.sh and copy the artifacts
 * there: out.js, qemu-system-aarch64.{wasm,worker.js,data}, load.js).
 *
 * Display/input do NOT use SDL (which deadlocks under qemu-wasm's pthread model).
 * Instead ui/wasmfb.c publishes the virtio-gpu surface into the shared wasm heap;
 * we read it here and putImageData() to the canvas, and push input events into a
 * shared ring the guest drains. See docs/09-display-blocker.md.
 */

const ENGINE_BASE = engineBase(location.search);
const GPU_MODE = gpuRequested(location.search);
/** Android guest assets (kernel + lazily-fetched chunked rootfs), see scripts/build-android-web.sh. */
export const ANDROID_BASE = "/android/";

export type GuestKind = "linux" | "android";

/** Is the Android guest image being served? (wd-serve.py mounts .build/android-web at /android) */
/** Current Android image build: { id } -> /android/disk-<id>/ (content-versioned,
 *  so chunks can be cached forever without ever mixing two builds). */
/** disk.json: current image build, plus the saved running VM if the build has one. */
interface AndroidBuild {
  id: string;
  /** "instant-on": a VM saved natively once the app was up, for this display geometry. */
  state?: { w: number; h: number; dpi: number };
  /** Pixel order wd-fbsink writes into fb0 (newer builds ship raw RGBA rows). */
  fb?: PixelOrder;
  /** The VM has the raw virtio-serial port "webdroid.data" (fast page -> guest copies). */
  data?: boolean;
}

async function androidBuild(): Promise<AndroidBuild | null> {
  try {
    const r = await fetch(ANDROID_BASE + "disk.json", { cache: "no-cache" });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** Geometry of the saved running VM (instant-on), if the current build has one. */
export async function androidInstantGeometry(): Promise<{ w: number; h: number; dpi: number } | null> {
  if (new URLSearchParams(location.search).has("cold")) return null;
  return (await androidBuild())?.state ?? null;
}

export async function androidAvailable(): Promise<boolean> {
  try {
    const b = await androidBuild();
    if (!b) return false;
    const r = await fetch(`${ANDROID_BASE}disk-${b.id}/manifest.bin`, { method: "HEAD" });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Android renders in software inside the guest, so we keep the logical width
 * at ~720px but preserve the chosen device's aspect ratio and density.
 */
export function androidGeometry(p: DeviceProfile): { w: number; h: number; dpi: number } {
  const portraitW = Math.min(p.width, p.height), portraitH = Math.max(p.width, p.height);
  const w = Math.min(720, portraitW);
  const h = Math.round((portraitH * w) / portraitW / 2) * 2;
  const dpi = Math.max(160, Math.round((p.dpi * w) / portraitW));
  return { w, h, dpi };
}

// QKeyCode indices for the current engine build (dumped from qapi-types-ui.h).
const QK: Record<string, number> = {
  Enter: 35, Backspace: 21, Tab: 22, Escape: 8, Space: 60,
  Minus: 19, Equal: 20, BracketLeft: 33, BracketRight: 34, Backslash: 48,
  Semicolon: 45, Quote: 46, Backquote: 47, Comma: 56, Period: 57, Slash: 58,
  Digit1: 9, Digit2: 10, Digit3: 11, Digit4: 12, Digit5: 13, Digit6: 14,
  Digit7: 15, Digit8: 16, Digit9: 17, Digit0: 18,
  KeyA: 36, KeyB: 53, KeyC: 51, KeyD: 38, KeyE: 25, KeyF: 39, KeyG: 40, KeyH: 41,
  KeyI: 30, KeyJ: 42, KeyK: 43, KeyL: 44, KeyM: 55, KeyN: 54, KeyO: 31, KeyP: 32,
  KeyQ: 23, KeyR: 26, KeyS: 37, KeyT: 27, KeyU: 29, KeyV: 52, KeyW: 24, KeyX: 50,
  KeyY: 28, KeyZ: 49,
  ShiftLeft: 1, ShiftRight: 2, ControlLeft: 5, ControlRight: 6,
  AltLeft: 3, AltRight: 4, CapsLock: 61,
  ArrowLeft: 99, ArrowUp: 100, ArrowDown: 101, ArrowRight: 102,
  Home: 95, End: 98, PageUp: 96, PageDown: 97, Delete: 104,
};
/** Hardware buttons (QKeyCode -> virtio-keyboard -> Linux KEY_* -> Android). */
export const KEY = { back: 144, home: 143, volUp: 137, volDown: 138, power: 129, menu: 7 };
const RING_CAP = 512;
/** Defaults for the engine's TB->wasm JIT (see tcg/wasm32.c wasm32_set_tuning). */
const JIT_THRESHOLD = 200;  // transitions run mostly interpreted above this; 200 ~20% faster tap->frame
const JIT_CAP = 40000;      // a lower threshold compiles more TBs; give the live cap headroom

function loadClassicScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.appendChild(s);
  });
}

export class QemuEngine implements GuestEngine {
  readonly kind = "qemu-wasm" as const;
  onProgress?: (text: string) => void;
  onReady?: () => void;

  private module: any = null;
  private canvas: HTMLCanvasElement | null = null;
  private pixelOrder: PixelOrder = "bgrx";
  private readyFired = false;
  private cleanup: Array<() => void> = [];

  /** Which guest to boot; set before boot(). */
  guest: GuestKind = "linux";

  async boot(profile: DeviceProfile, canvas: HTMLCanvasElement, log: LogFn): Promise<void> {
    this.canvas = canvas;
    // A previous power-off disposed this instance; re-arm it so this boot's
    // memory is released again on the next power-off/page-hide.
    this.disposed = false;

    const Module: any = ((window as any).Module = (window as any).Module || {});
    Module.locateFile = (p: string) => ENGINE_BASE + p;
    Module.mainScriptUrlOrBlob = location.origin + ENGINE_BASE + "out.js";
    Module.print = (t: string) => log(t);
    Module.virglDebug = new URLSearchParams(location.search).get("virgldebug") || "";
    Module.printErr = (t: string) => log("[err] " + t);
    Module.onAbort = (t: string) => log("[ABORT] " + t);
    // Emscripten download/instantiate status → on-screen overlay + log.
    Module.setStatus = (t: string) => {
      if (!t) return;
      log("[engine] " + t);
      this.onProgress?.(t);
    };
    if (this.guest === "android") {
      await this.prepareAndroid(profile, Module, log);
    } else {
      Module.arguments = [
        "-nic", "none",
        "-M", "virt", "-cpu", "cortex-a57", "-m", "512M",
        "-accel", "tcg,tb-size=256", "-smp", "4",
        "-kernel", "/pack/Image",
        "-drive", "file=/pack/rootfs.bin,format=raw,if=virtio",
        "-device", "virtio-gpu-pci",
        "-device", "virtio-keyboard-pci",
        "-device", "virtio-tablet-pci",
        "-display", "none",
        "-serial", "null",
        "-append", "console=tty0 root=/dev/vda rootwait loglevel=8",
      ];
    }

    log(`[engine] loading qemu-system-aarch64 (wasmfb) for ${profile.name} — guest: ${this.guest}`);
    this.onProgress?.("Downloading engine…");
    // load.js registers the Linux guest-image preload into Module.preRun.
    if (this.guest === "linux") await loadClassicScript(ENGINE_BASE + "load.js");
    const mod = await import(/* @vite-ignore */ ENGINE_BASE + "out.js");
    this.onProgress?.("Starting ARM64 guest…");
    this.module = await mod.default(Module);
    // JIT tuning: TB runs before compiling to wasm, and how many compiled TBs stay live
    const tq = new URLSearchParams(location.search);
    const jit = Number(tq.get("jit") || JIT_THRESHOLD), cap = Number(tq.get("cap") || JIT_CAP);
    this.module._wasm32_set_tuning?.(jit, cap);
    log("[engine] running — presenting framebuffer + input");
    this.onProgress?.(this.guest === "android" ? "Booting Android 12 — first boot takes a few minutes…" : "Booting Linux kernel…");

    this.startFramebuffer();
    this.startInput();
  }

  /** Android 12 (redroid) on our binder kernel; rootfs streamed by the wdchunk driver. */
  private async prepareAndroid(profile: DeviceProfile, Module: any, log: LogFn): Promise<void> {
    this.onProgress?.("Downloading Android kernel…");
    const build = await androidBuild();
    if (!build) throw new Error(`Android image not served (${ANDROID_BASE}disk.json missing)`);
    const DISK = `${ANDROID_BASE}disk-${build.id}/`;
    const res = await fetch(DISK + "Image");
    if (!res.ok) throw new Error(`Android kernel missing (${res.status}) at ${DISK}Image`);
    const kernel = new Uint8Array(await res.arrayBuffer());
    log(`[android] image build ${build.id}`);
    this.pixelOrder = build.fb === "rgba" ? "rgba" : "bgrx";
    const qs0 = new URLSearchParams(location.search);
    const st = build.state;
    const wanted = androidGeometry(profile);
    const g = qs0.has("cold") ? wanted : pickGeometry(wanted, st);
    this.geometry = g;
    this.hasDataPort = !!build.data;
    // Instant-on: restore the saved VM (same QEMU, machine and devices, booted
    // natively until the app was on screen) instead of booting for minutes.
    // Only valid for the geometry it was saved with; ?cold=1 forces a boot.
    // GPU mode cannot restore a saved VM: virgl's host-side GL state cannot be saved
    this.restoring = !!st && st.w === g.w && st.h === g.h && st.dpi === g.dpi && !qs0.has("cold") && !GPU_MODE;
    log(this.restoring
      ? `[android] instant-on: restoring the saved VM (${DISK}state/)`
      : `[android] cold boot${st ? " (saved VM is for another display geometry)" : ""}`);
    log(`[android] kernel ${(kernel.length / 1048576).toFixed(1)} MB; display ${g.w}x${g.h} @ ${g.dpi}dpi`);
    Module.preRun = Module.preRun || [];
    Module.preRun.push((m: any) => {
      const FS = (m && m.FS) || Module.FS;
      try { FS.mkdir("/pack"); } catch { /* exists */ }
      FS.writeFile("/pack/Image", kernel);
    });
    // redroid's init reads androidboot.* from its *argv* (the container CMD), not
    // from /proc/cmdline: everything after "--" is handed to /init as arguments.
    const append = [
      "console=ttyAMA0", "root=/dev/vda", "rw", "init=/init", "printk.devkmsg=on", "vt.global_cursor_default=0", "--",
      "androidboot.hardware=redroid",
      `androidboot.redroid_width=${g.w}`, `androidboot.redroid_height=${g.h}`,
      `androidboot.redroid_dpi=${g.dpi}`,
      // hwcomposer.redroid streams frames to /ipc/hwcomposer.sock; our wd-fbsink
      // (in place of vncserver) copies them to /dev/fb0 -> virtio-gpu -> wasmfb -> canvas.
      "androidboot.use_redroid_stream=1",
      "androidboot.use_memfd=1", "androidboot.selinux=permissive",
      `androidboot.redroid_gpu_mode=${GPU_MODE ? "host" : "guest"}`,
      "androidboot.webdroid_debug=1",
      ...(new URLSearchParams(location.search).has("watch") ? ["androidboot.webdroid_watch=1"] : []),
    ].join(" ");
    const qs = new URLSearchParams(location.search);
    Module.arguments = [
      "-nic", "none",
      // QEMU on a 32-bit host (wasm32) caps guest RAM at 2047 MB; zram covers the rest.
      "-M", "virt", "-cpu", "cortex-a57", "-m", `${qs.get("mem") || (GPU_MODE ? "1800" : "2000")}M`,
      "-accel", `tcg,tb-size=${qs.get("tb") || "256"}`, "-smp", qs.get("smp") || "4",
      "-kernel", "/pack/Image",
      "-drive", `file=wdchunk:${location.origin}${DISK.slice(0, -1)},format=raw,if=virtio`,
      "-device", `${GPU_MODE ? "virtio-gpu-gl-pci" : "virtio-gpu-pci"},xres=${g.w},yres=${g.h}${GPU_MODE && qs.has("gpustats") ? ",stats=on" : ""}`,
      "-device", "virtio-keyboard-pci",
      "-device", "virtio-tablet-pci",
      // page panels: wdpipe chardevs (shared-memory rings) -> /dev/hvc0 logcat, /dev/hvc1 shell
      ...(qs.has("nopipes") ? [] : [
        "-device", "virtio-serial-pci",
        "-chardev", "wdpipe,id=wdpipe0", "-device", "virtconsole,chardev=wdpipe0,name=webdroid.logcat",
        "-chardev", "wdpipe,id=wdpipe1", "-device", "virtconsole,chardev=wdpipe1,name=webdroid.shell",
        // raw data port (builds with "data": the saved VM must have the same devices)
        ...(build.data ? ["-chardev", "wdpipe,id=wdpipe2", "-device", "virtserialport,chardev=wdpipe2,name=webdroid.data"] : []),
      ]),
      "-display", "none",
      "-serial", "file:/dev/stdout",
      "-append", append,
      ...(this.restoring ? ["-incoming", `file:wdstate:${location.origin}${DISK}state`] : []),
    ];
  }

  /** Shared-memory channel to a guest virtconsole port (0 = logcat, 1 = shell). */
  openPipe(chan: number, onData: (text: string) => void): WdPipe | null {
    if (!this.module) return null;
    const p = new WdPipe(this.module, chan, onData);
    p.start();
    // The poll timer pins the shared wasm Module; stop it on dispose or it
    // keeps the whole ~4 GB heap reachable after power-off.
    this.cleanup.push(() => p.stop());
    return p;
  }

  private hasDataPort = false;
  /** Android display geometry of this boot. */
  geometry: { w: number; h: number; dpi: number } | null = null;

  /** True while the page restores a saved VM instead of booting. */
  restoring = false;

  /** wdstate restore progress: [bytes consumed, stream size, chunks fetched, bytes fetched]. */
  restoreStats(): number[] | null {
    const M = this.module;
    if (!M || !M._wdstate_get_stats) return null;
    const p = M._wdstate_get_stats() >>> 0;
    return Array.from((M.HEAPF64 as Float64Array).subarray(p >> 3, (p >> 3) + 4));
  }

  /** JIT counters: [interp runs, compiled runs, compiled TBs, evictions, cap-interp, ms compiling]. */
  jitStats(): number[] | null {
    const M = this.module;
    if (!M || !M._wasm32_get_stats) return null;
    const p = M._wasm32_get_stats() >>> 0;
    return Array.from((M.HEAPF64 as Float64Array).subarray(p >> 3, (p >> 3) + 6));
  }

  /** wdchunk progress counters: [chunks fetched, cache hits, bytes fetched, dirty bytes]. */
  diskStats(): number[] | null {
    const M = this.module;
    if (!M || !M._wdchunk_get_stats) return null;
    const p = M._wdchunk_get_stats() >>> 0;
    return Array.from((M.HEAPF64 as Float64Array).subarray(p >> 3, (p >> 3) + 4));
  }

  private presenter: Presenter | null = null;
  private shell: ShellChannel | null = null;
  /** Maps a pointer position to guest pixels (set by the page: rotation-aware). */
  mapPointer: (clientX: number, clientY: number) => { x: number; y: number } | null = () => null;
  /** Fired after each presented frame (stats for the page). */
  onFrame?: (s: FrameStats) => void;
  /** Latency probe: ms from the last pointer-down to the first frame after it. */
  lastTapLatency = 0;
  private tapAt = 0;

  get frameStats(): FrameStats | null {
    return this.presenter?.stats ?? null;
  }

  get renderer(): string {
    return this.presenter?.backend ?? "-";
  }

  private startFramebuffer(): void {
    const p = new Presenter(this.module, this.canvas!);
    p.order = this.pixelOrder;
    p.onFrame = () => {
      if (this.tapAt) {
        this.lastTapLatency = p.stats.lastFrameAt - this.tapAt;
        this.tapAt = 0;
      }
      if (!this.readyFired) {
        this.readyFired = true;
        this.onReady?.();
      }
      this.onFrame?.(p.stats);
    };
    p.start();
    this.presenter = p;
  }

  /** Raw input ring (ui/wasmfb.c): 1 = key(qcode, down), 2 = abs(x, y), 3 = button(0, down). */
  private push(type: number, a: number, b: number, c = 0): boolean {
    const M = this.module;
    if (!M) return false;
    if (!this.inputPtr) {
      try { this.inputPtr = M._wasmfb_get_input ? M._wasmfb_get_input() >>> 0 : 0; } catch { this.inputPtr = 0; }
      if (!this.inputPtr) return false;
    }
    const U32 = M.HEAPU32 as Uint32Array, I32 = M.HEAP32 as Int32Array;
    const base = this.inputPtr >> 2;
    const head = Atomics.load(U32, base + 0);
    const tail = Atomics.load(U32, base + 1);
    if (((head + 1) >>> 0) % RING_CAP === tail % RING_CAP) return false;
    const ev = (this.inputPtr + 16 + (head % RING_CAP) * 16) >> 2;
    I32[ev + 0] = type; I32[ev + 1] = a | 0; I32[ev + 2] = b | 0; I32[ev + 3] = c | 0;
    Atomics.store(U32, base + 0, (head + 1) >>> 0);
    return true;
  }
  private inputPtr = 0;

  /** Press + release a key by QKeyCode (hardware buttons: back, home, volume…). */
  tapKey(qcode: number): void {
    this.push(1, qcode, 1);
    setTimeout(() => this.push(1, qcode, 0), 60);
  }

  private startInput(): void {
    const canvas = this.canvas!;
    const target = canvas.parentElement ?? canvas; // the screen box (rotation-aware mapping)
    target.tabIndex = 0;
    let down = false;
    let downAt = 0;
    let pendingMove: { x: number; y: number } | null = null;
    let moveRaf = 0;
    // Only *touches* go to the guest. Hover motion is dropped: every event costs
    // the guest an interrupt + an InputReader pass, at ~20x slower than a phone.
    // Moves while pressed are coalesced to one per display frame.
    const flushMove = () => {
      moveRaf = 0;
      if (pendingMove && down) this.push(2, pendingMove.x, pendingMove.y);
      pendingMove = null;
    };
    const pd = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const p = this.mapPointer(e.clientX, e.clientY);
      if (!p) return;
      target.setPointerCapture(e.pointerId);
      target.focus({ preventScroll: true });
      down = true;
      downAt = this.tapAt = performance.now();
      this.push(2, p.x, p.y);
      this.push(3, 0, 1);
      e.preventDefault();
    };
    const pm = (e: PointerEvent) => {
      if (!down) return;
      const p = this.mapPointer(e.clientX, e.clientY) ?? pendingMove;
      if (!p) return;
      pendingMove = p;
      if (!moveRaf) moveRaf = requestAnimationFrame(flushMove);
    };
    const pu = (e: PointerEvent) => {
      if (!down) return;
      down = false;
      if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
      const p = this.mapPointer(e.clientX, e.clientY) ?? pendingMove;
      pendingMove = null;
      // A press shorter than one QEMU refresh lands in the same batch as its
      // release and Android drops it: keep every touch down >= 70 ms.
      const release = () => {
        if (down) return; // a new press started meanwhile
        if (p) this.push(2, p.x, p.y);
        this.push(3, 0, 0);
      };
      const held = performance.now() - downAt;
      if (held < 70) setTimeout(release, 70 - held);
      else release();
    };
    // Mouse wheel -> a short touch drag (Android has no wheel on a touchscreen).
    // The finger rests before lifting so lists scroll by the drag, without a fling.
    let wheelBusy = false;
    const wh = (e: WheelEvent) => {
      const p = this.mapPointer(e.clientX, e.clientY);
      if (!p || down) return;
      e.preventDefault();
      if (wheelBusy) return;
      wheelBusy = true;
      const land = canvas.style.transform.includes("rotate");
      const dist = Math.max(-260, Math.min(260, -e.deltaY * 1.2));
      // in landscape the guest's "vertical" is the buffer's x axis
      const steps = 6;
      this.push(2, p.x, p.y);
      this.push(3, 0, 1);
      let i = 0;
      const step = () => {
        i++;
        const d = (dist * i) / steps;
        const x = land ? p.x - d : p.x, y = land ? p.y : p.y + d;
        this.push(2, Math.max(0, Math.round(x)), Math.max(0, Math.round(y)));
        if (i < steps) setTimeout(step, 24);
        else setTimeout(() => { this.push(3, 0, 0); wheelBusy = false; }, 140);
      };
      setTimeout(step, 24);
    };
    const onKey = (isDown: boolean) => (e: KeyboardEvent) => {
      const q = QK[e.code];
      if (q !== undefined) { this.push(1, q, isDown ? 1 : 0); e.preventDefault(); }
    };
    const kd = onKey(true), ku = onKey(false);
    target.addEventListener("pointerdown", pd);
    target.addEventListener("pointermove", pm);
    target.addEventListener("pointerup", pu);
    target.addEventListener("pointercancel", pu);
    target.addEventListener("wheel", wh, { passive: false });
    target.addEventListener("keydown", kd);
    target.addEventListener("keyup", ku);
    this.cleanup.push(() => {
      target.removeEventListener("pointerdown", pd);
      target.removeEventListener("pointermove", pm);
      target.removeEventListener("pointerup", pu);
      target.removeEventListener("pointercancel", pu);
      target.removeEventListener("wheel", wh);
      target.removeEventListener("keydown", kd);
      target.removeEventListener("keyup", ku);
    });
  }

  /** Root shell (/dev/hvc1) shared by the page's terminal and its automation. */
  attachShell(onData: (text: string) => void): ShellChannel | null {
    if (!this.module) return null;
    const ch = new ShellChannel(onData);
    const p = new WdPipe(this.module, 1, ch.feed);
    ch.pipe = p;
    if (this.hasDataPort) ch.dataPipe = new WdPipe(this.module, 2, () => {});
    p.start(30);
    // Stop both shell pipes on dispose so their timers release the Module.
    this.cleanup.push(() => { p.stop(); ch.dataPipe?.stop(); });
    this.shell = ch;
    return ch;
  }

  async installApk(file: File, log: LogFn, onStep?: (step: InstallStep, pct?: number) => void, pkgHint?: string): Promise<InstallResult> {
    if (this.guest !== "android" || !this.shell) {
      return { ok: false, detail: "boot the Android guest first" };
    }
    const sh = this.shell;
    const dst = "/data/local/tmp/wd-drop.apk";
    log(`[apk] sending ${file.name} (${(file.size / 1048576).toFixed(1)} MB) to the guest…`);
    onStep?.("upload", 0);
    const before = new Set((await sh.exec("cmd package list packages -3")).out.split(/\s+/).filter(Boolean));
    const t0 = performance.now();
    const up = await sh.upload(file, dst, (n) => onStep?.("upload", (100 * n) / file.size));
    if (!up.ok) return { ok: false, detail: `transfer failed (${up.detail})` };
    const secs = (performance.now() - t0) / 1000;
    log(`[apk] transferred in ${secs.toFixed(1)} s (${(file.size / 1048576 / secs).toFixed(1)} MB/s)`);
    onStep?.("install");
    log("[apk] pm install -r -g (verify only, no ahead-of-time compile)…");
    // compiling the whole app under emulation takes many times longer than the
    // install itself and does not make it start any faster
    const inst = await sh.exec(`setprop pm.dexopt.install verify; pm install -r -g ${dst}; rm -f ${dst}`, 30 * 60_000);
    const msg = inst.out.trim().split("\n").pop() ?? "";
    log(`[apk] pm install: ${msg}`);
    if (!/Success/.test(inst.out)) return { ok: false, detail: msg || "pm install failed" };
    const after = (await sh.exec("cmd package list packages -3")).out.split(/\s+/).filter(Boolean);
    const added = after.find((p) => !before.has(p));
    const pkg = (added ?? (pkgHint ? `package:${pkgHint}` : "")).replace(/^package:/, "");
    if (!pkg) return { ok: true, detail: "installed" };
    onStep?.("launch");
    const act = (await sh.exec(`cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${pkg} | tail -1`)).out.trim();
    if (act.includes("/")) {
      log(`[apk] launching ${act}`);
      await sh.exec(`am start -n ${act} >/dev/null`);
    }
    onStep?.("done");
    return { ok: true, detail: pkg };
  }

  /** Android rotation (the display stays portrait; Android rotates its UI). */
  setOrientation(o: Orientation): void {
    if (this.guest !== "android" || !this.shell) return;
    void this.shell.exec(`settings put system accelerometer_rotation 0; settings put system user_rotation ${o === "landscape" ? 1 : 0}`);
  }

  /** Run a command in the guest's root shell (output shown in the shell pane). */
  run(cmd: string, timeoutMs?: number): Promise<{ rc: number; out: string }> {
    if (!this.shell) return Promise.resolve({ rc: -1, out: "shell not attached" });
    return this.shell.exec(cmd, timeoutMs);
  }

  screenshot(): Promise<Blob | null> {
    return this.presenter ? this.presenter.screenshot() : Promise.resolve(null);
  }

  private disposed = false;

  /**
   * Best-effort stop: halt the render loop, input, pipes and the proxied QEMU
   * threads, and drop our references to the Module.
   *
   * NOTE: this does NOT by itself reclaim the ~4 GB WebAssembly.Memory. The
   * emscripten runtime has no clean mid-run teardown — the shared buffer stays
   * pinned (measureUserAgentSpecificMemory shows it attributed to the window even
   * after terminateAllThreads and dropping Module), and a second boot stacks
   * another ~4 GB on top. The only reliable way to free it is a document reload,
   * which the UI does on power-off (see main.ts powerOff). This method still runs
   * so the guest CPU and timers stop immediately before that reload, and so
   * page-hide stops the engine cleanly. Safe to call more than once.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.presenter?.stop();
    this.presenter = null;
    this.cleanup.forEach((f) => { try { f(); } catch { /* ignore */ } });
    this.cleanup = [];
    this.shell = null;
    const M = this.module;
    this.module = null;
    if (M) {
      try { M.PThread?.terminateAllThreads?.(); } catch { /* ignore */ }
    }
    const w = window as any;
    if (w.Module === M) { try { delete w.Module; } catch { w.Module = undefined; } }
    this.canvas = null;
  }
}
