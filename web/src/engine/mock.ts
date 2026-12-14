import type { DeviceProfile, Orientation } from "../devices/types";
import type { GuestEngine, InstallResult, LogFn } from "./types";
import { validateApk } from "../apk/validate";

/**
 * Mock guest engine for Phase 0: no emulator, no WASM. It simulates a boot
 * sequence and paints a fake Android home screen so the whole UX (device frame,
 * orientation, drag-and-drop install) can be built and demoed before the real
 * QEMU-WASM engine exists. Swapped out wholesale once QemuEngine works.
 */
export class MockEngine implements GuestEngine {
  readonly kind = "mock" as const;
  onProgress?: (text: string) => void;
  onReady?: () => void;
  private ctx: CanvasRenderingContext2D | null = null;
  private profile!: DeviceProfile;
  private orientation: Orientation = "portrait";
  private apps: string[] = ["Settings", "Browser", "Files", "Clock"];

  async boot(profile: DeviceProfile, canvas: HTMLCanvasElement, log: LogFn): Promise<void> {
    this.profile = profile;
    this.orientation = profile.defaultOrientation;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    this.ctx = ctx;

    const steps = [
      "[mock] NOTE: this is a simulated guest — no real Android is running yet.",
      `[mock] target image: ${profile.targetImage}`,
      "[    0.000000] Booting Linux on physical CPU 0x0 (cortex-a72)",
      "[    0.420000] virtio-gpu: initialised framebuffer",
      "[    1.100000] init: starting service 'servicemanager'...",
      "[    2.300000] init: starting service 'surfaceflinger'...",
      "[    3.900000] ActivityManager: System now ready",
      "[    4.200000] Zygote: preloaded classes",
      "[    5.000000] Launcher: home screen up",
    ];
    for (const s of steps) {
      log(s);
      this.onProgress?.(s.replace(/^\[.*?\]\s*/, "").slice(0, 60));
      this.drawBootSplash(s);
      await delay(260);
    }
    this.render();
    this.onReady?.();
    log("[mock] boot complete — drag an .apk onto the screen to 'install' it.");
  }

  async installApk(file: File, log: LogFn): Promise<InstallResult> {
    log(`[mock] received ${file.name} (${(file.size / 1024).toFixed(0)} KB)`);
    const check = await validateApk(file);
    if (!check.ok) {
      log(`[mock] rejected: ${check.reason}`);
      return { ok: false, detail: check.reason ?? "invalid APK" };
    }
    log("[mock] writing to /mnt/shared …");
    await delay(400);
    log("[mock] pm install -r /mnt/shared/app.apk");
    await delay(700);
    const label = prettyLabel(file.name);
    this.apps.push(label);
    this.render();
    log(`[mock] Success: '${label}' added to launcher (simulated).`);
    return { ok: true, detail: label };
  }

  setOrientation(o: Orientation): void {
    this.orientation = o;
    this.render();
  }

  dispose(): void {
    this.ctx = null;
  }

  // ---- drawing -----------------------------------------------------------

  private dims(): { w: number; h: number } {
    const { width, height } = this.profile;
    return this.orientation === "portrait"
      ? { w: width, h: height }
      : { w: height, h: width };
  }

  private drawBootSplash(line: string): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { w, h } = this.dims();
    ctx.canvas.width = w;
    ctx.canvas.height = h;
    ctx.fillStyle = "#07090d";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = this.profile.accent;
    ctx.font = `bold ${Math.round(w * 0.11)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("Dropdroid", w / 2, h * 0.44);
    ctx.fillStyle = "#5b6472";
    ctx.font = `${Math.round(w * 0.028)}px ui-monospace, monospace`;
    ctx.fillText(line.slice(0, 64), w / 2, h * 0.52);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { w, h } = this.dims();
    ctx.canvas.width = w;
    ctx.canvas.height = h;

    // wallpaper
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#121826");
    g.addColorStop(1, "#05070b");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // status bar
    const sb = Math.max(this.profile.safeInsets.top, Math.round(h * 0.03));
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `${Math.round(w * 0.03)}px system-ui, sans-serif`;
    ctx.textAlign = "left";
    ctx.fillText("12:00", w * 0.05, sb * 0.72);
    ctx.textAlign = "right";
    ctx.fillText("▲  ◆  100%", w * 0.95, sb * 0.72);

    // app grid
    const cols = this.orientation === "portrait" ? 4 : 6;
    const pad = w * 0.06;
    const cell = (w - pad * 2) / cols;
    const icon = cell * 0.62;
    const top = sb + h * 0.04;
    ctx.textAlign = "center";
    this.apps.forEach((label, i) => {
      const cx = pad + (i % cols) * cell + cell / 2;
      const cy = top + Math.floor(i / cols) * cell + cell / 2;
      roundRect(ctx, cx - icon / 2, cy - icon / 2, icon, icon, icon * 0.26);
      ctx.fillStyle = seededColor(label);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = `bold ${Math.round(icon * 0.42)}px system-ui, sans-serif`;
      ctx.fillText(label[0]?.toUpperCase() ?? "?", cx, cy + icon * 0.15);
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.font = `${Math.round(w * 0.024)}px system-ui, sans-serif`;
      ctx.fillText(trunc(label, 12), cx, cy + icon * 0.78);
    });

    // nav bar
    const nb = h - Math.max(this.profile.safeInsets.bottom, h * 0.02);
    ctx.strokeStyle = "rgba(255,255,255,0.6)";
    ctx.lineWidth = Math.max(2, w * 0.004);
    ctx.beginPath();
    ctx.roundRect(w * 0.38, nb - h * 0.006, w * 0.24, h * 0.006, 4);
    ctx.stroke();
  }
}

// ---- helpers -------------------------------------------------------------

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function prettyLabel(filename: string): string {
  return filename
    .replace(/\.apk$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim() || "App";
}

function trunc(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function seededColor(s: string): string {
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return `hsl(${hash % 360}, 55%, 48%)`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
