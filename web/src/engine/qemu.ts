import { WdPipe } from "./pipes";
import type { DeviceProfile, Orientation } from "../devices/types";
import type { GuestEngine, InstallResult, LogFn } from "./types";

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

const ENGINE_BASE = "/engine/";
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
}

async function androidBuild(): Promise<AndroidBuild | null> {
  try {
    const r = await fetch(ANDROID_BASE + "disk.json", { cache: "no-cache" });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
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
};
const RING_CAP = 512;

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
  private ctx: CanvasRenderingContext2D | null = null;
  private raf = 0;
  private readyFired = false;
  private cleanup: Array<() => void> = [];

  /** Which guest to boot; set before boot(). */
  guest: GuestKind = "linux";

  async boot(profile: DeviceProfile, canvas: HTMLCanvasElement, log: LogFn): Promise<void> {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");

    const Module: any = ((window as any).Module = (window as any).Module || {});
    Module.locateFile = (p: string) => ENGINE_BASE + p;
    Module.mainScriptUrlOrBlob = location.origin + ENGINE_BASE + "out.js";
    Module.print = (t: string) => log(t);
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
    log("[engine] running — presenting framebuffer + input");
    this.onProgress?.(this.guest === "android" ? "Booting Android 12 — first boot takes a few minutes…" : "Booting Linux kernel…");

    this.startFramebuffer();
    this.startInput();
  }

  /** Android 12 (redroid) on our binder kernel; rootfs streamed by the wdchunk driver. */
  private async prepareAndroid(profile: DeviceProfile, Module: any, log: LogFn): Promise<void> {
    const g = androidGeometry(profile);
    this.onProgress?.("Downloading Android kernel…");
    const build = await androidBuild();
    if (!build) throw new Error(`Android image not served (${ANDROID_BASE}disk.json missing)`);
    const DISK = `${ANDROID_BASE}disk-${build.id}/`;
    const res = await fetch(DISK + "Image");
    if (!res.ok) throw new Error(`Android kernel missing (${res.status}) at ${DISK}Image`);
    const kernel = new Uint8Array(await res.arrayBuffer());
    log(`[android] image build ${build.id}`);
    // Instant-on: restore the saved VM (same QEMU, machine and devices, booted
    // natively until the app was on screen) instead of booting for minutes.
    // Only valid for the geometry it was saved with; ?cold=1 forces a boot.
    const qs0 = new URLSearchParams(location.search);
    const st = build.state;
    this.restoring = !!st && st.w === g.w && st.h === g.h && st.dpi === g.dpi && !qs0.has("cold");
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
      "console=ttyAMA0", "root=/dev/vda", "rw", "init=/init", "printk.devkmsg=on", "--",
      "androidboot.hardware=redroid",
      `androidboot.redroid_width=${g.w}`, `androidboot.redroid_height=${g.h}`,
      `androidboot.redroid_dpi=${g.dpi}`,
      // hwcomposer.redroid streams frames to /ipc/hwcomposer.sock; our wd-fbsink
      // (in place of vncserver) copies them to /dev/fb0 -> virtio-gpu -> wasmfb -> canvas.
      "androidboot.use_redroid_stream=1",
      "androidboot.use_memfd=1", "androidboot.selinux=permissive",
      "androidboot.redroid_gpu_mode=guest",
      "androidboot.webdroid_debug=1",
    ].join(" ");
    const qs = new URLSearchParams(location.search);
    Module.arguments = [
      "-nic", "none",
      // QEMU on a 32-bit host (wasm32) caps guest RAM at 2047 MB; zram covers the rest.
      "-M", "virt", "-cpu", "cortex-a57", "-m", `${qs.get("mem") || "2000"}M`,
      "-accel", `tcg,tb-size=${qs.get("tb") || "256"}`, "-smp", qs.get("smp") || "4",
      "-kernel", "/pack/Image",
      "-drive", `file=wdchunk:${location.origin}${DISK.slice(0, -1)},format=raw,if=virtio`,
      "-device", `virtio-gpu-pci,xres=${g.w},yres=${g.h}`,
      "-device", "virtio-keyboard-pci",
      "-device", "virtio-tablet-pci",
      // page panels: wdpipe chardevs (shared-memory rings) -> /dev/hvc0 logcat, /dev/hvc1 shell
      ...(qs.has("nopipes") ? [] : [
        "-device", "virtio-serial-pci",
        "-chardev", "wdpipe,id=wdpipe0", "-device", "virtconsole,chardev=wdpipe0,name=webdroid.logcat",
        "-chardev", "wdpipe,id=wdpipe1", "-device", "virtconsole,chardev=wdpipe1,name=webdroid.shell",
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
    return p;
  }

  /** True while the page restores a saved VM instead of booting. */
  restoring = false;

  /** wdstate restore progress: [bytes consumed, stream size, chunks fetched, bytes fetched]. */
  restoreStats(): number[] | null {
    const M = this.module;
    if (!M || !M._wdstate_get_stats) return null;
    const p = M._wdstate_get_stats() >>> 0;
    return Array.from((M.HEAPF64 as Float64Array).subarray(p >> 3, (p >> 3) + 4));
  }

  /** wdchunk progress counters: [chunks fetched, cache hits, bytes fetched, dirty bytes]. */
  diskStats(): number[] | null {
    const M = this.module;
    if (!M || !M._wdchunk_get_stats) return null;
    const p = M._wdchunk_get_stats() >>> 0;
    return Array.from((M.HEAPF64 as Float64Array).subarray(p >> 3, (p >> 3) + 4));
  }

  private startFramebuffer(): void {
    const M = this.module;
    let infoPtr = 0;
    let lastGen = -1;
    let img: ImageData | null = null;
    let iw = 0, ih = 0;

    const draw = () => {
      if (!this.canvas || !this.ctx) return;
      if (!infoPtr) {
        try { infoPtr = M._wasmfb_get_info ? M._wasmfb_get_info() : 0; } catch { infoPtr = 0; }
      }
      if (infoPtr) {
        const U32 = M.HEAPU32;
        const base = (infoPtr >>> 0) >> 2;
        const magic = U32[base + 0];
        const gen = U32[base + 1];
        const data = U32[base + 2];
        const w = U32[base + 3];
        const h = U32[base + 4];
        const stride = U32[base + 5];
        if (magic === 0x57465231 && w > 0 && h > 0 && data && gen !== lastGen) {
          lastGen = gen;
          if (w !== iw || h !== ih) {
            this.canvas.width = w;
            this.canvas.height = h;
            img = this.ctx.createImageData(w, h);
            iw = w; ih = h;
          }
          const u8 = M.HEAPU8;
          const d = img!.data;
          for (let y = 0; y < h; y++) {
            let src = data + y * stride;
            let dst = y * w * 4;
            for (let x = 0; x < w; x++) {
              d[dst] = u8[src + 2];
              d[dst + 1] = u8[src + 1];
              d[dst + 2] = u8[src];
              d[dst + 3] = 255;
              src += 4; dst += 4;
            }
          }
          this.ctx.putImageData(img!, 0, 0);
          if (!this.readyFired) {
            this.readyFired = true;
            this.onReady?.();
          }
        }
      }
      this.raf = requestAnimationFrame(draw);
    };
    this.raf = requestAnimationFrame(draw);
  }

  private startInput(): void {
    const M = this.module;
    const canvas = this.canvas!;
    let inputPtr = 0;
    const getPtr = () => {
      try { return M._wasmfb_get_input ? M._wasmfb_get_input() : 0; } catch { return 0; }
    };
    const push = (type: number, a: number, b: number, c = 0) => {
      if (!inputPtr) inputPtr = getPtr();
      if (!inputPtr) return;
      const U32 = M.HEAPU32 as Uint32Array, I32 = M.HEAP32 as Int32Array;
      const base = inputPtr >> 2;
      const head = Atomics.load(U32, base + 0);
      const tail = Atomics.load(U32, base + 1);
      if (((head + 1) >>> 0) % RING_CAP === tail % RING_CAP) return;
      const slot = head % RING_CAP;
      const ev = (inputPtr + 16 + slot * 16) >> 2;
      I32[ev + 0] = type; I32[ev + 1] = a | 0; I32[ev + 2] = b | 0; I32[ev + 3] = c | 0;
      Atomics.store(U32, base + 0, (head + 1) >>> 0);
    };

    const onKey = (down: boolean) => (e: KeyboardEvent) => {
      const q = QK[e.code];
      if (q !== undefined) { push(1, q, down ? 1 : 0); e.preventDefault(); }
    };
    const toGuest = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(canvas.width - 1, Math.round((e.clientX - r.left) * canvas.width / r.width)));
      const y = Math.max(0, Math.min(canvas.height - 1, Math.round((e.clientY - r.top) * canvas.height / r.height)));
      return { x, y };
    };
    const kd = onKey(true), ku = onKey(false);
    const mm = (e: MouseEvent) => { const p = toGuest(e); push(2, p.x, p.y); };
    const md = (e: MouseEvent) => { const p = toGuest(e); push(2, p.x, p.y); push(3, 0, 1); canvas.focus(); };
    const mu = (e: MouseEvent) => { const p = toGuest(e); push(2, p.x, p.y); push(3, 0, 0); };

    canvas.tabIndex = 0;
    canvas.addEventListener("keydown", kd);
    canvas.addEventListener("keyup", ku);
    canvas.addEventListener("mousemove", mm);
    canvas.addEventListener("mousedown", md);
    canvas.addEventListener("mouseup", mu);
    canvas.addEventListener("click", () => canvas.focus());
    canvas.focus();

    this.cleanup.push(() => {
      canvas.removeEventListener("keydown", kd);
      canvas.removeEventListener("keyup", ku);
      canvas.removeEventListener("mousemove", mm);
      canvas.removeEventListener("mousedown", md);
      canvas.removeEventListener("mouseup", mu);
    });
  }

  async installApk(file: File, log: LogFn): Promise<InstallResult> {
    // APK install needs a booted Android guest + a control channel (Phase 3).
    // The current guest is a minimal Linux (engine bring-up). Keep the APK bytes
    // so the install path can consume them once the Android guest lands.
    log(`[apk] received ${file.name} (${(file.size / 1048576).toFixed(1)} MB)`);
    log("[apk] current guest is Linux (engine bring-up); Android guest + pm install is Phase 3.");
    return { ok: false, detail: "needs Android guest (Phase 3) — see docs/05-apk-install.md" };
  }

  setOrientation(_o: Orientation): void {
    // Linux fbcon has a fixed orientation; the device frame rotates visually.
    // Real guest rotation (Android `wm set-rotation`) lands with the Android guest.
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    // The emscripten runtime has no clean teardown mid-run; a reload resets it.
    this.module = null;
    this.canvas = null;
    this.ctx = null;
  }
}
