import type { DeviceProfile, Orientation } from "../devices/types";
import { logo } from "./icons";

/**
 * The phone on the page: a thin CSS bezel around the guest <canvas>, sized to
 * use all the room the stage gives it (keeping the device's aspect ratio).
 *
 * Rotation: the guest framebuffer stays portrait (the display is fixed-size);
 * in landscape Android draws its UI rotated inside it (user_rotation 1), so the
 * canvas is turned -90deg here and pointer positions are mapped back.
 */
export type Zoom = "fit" | "1:1";

export class DeviceFrame {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private shell: HTMLDivElement;
  private screen: HTMLDivElement;
  private overlay: HTMLDivElement;
  private overlayText: HTMLDivElement;
  private welcome: HTMLDivElement;
  private profile: DeviceProfile;
  private orientation: Orientation;
  private zoom: Zoom = "fit";
  private room = { w: 400, h: 700 };
  /** Guest framebuffer size in pixels (portrait); defaults to the profile's. */
  private fb: { w: number; h: number } | null = null;

  constructor(profile: DeviceProfile, welcome: HTMLElement) {
    this.profile = profile;
    this.orientation = profile.defaultOrientation;

    this.el = document.createElement("div");
    this.el.className = "frame-wrap";
    this.shell = document.createElement("div");
    this.shell.className = "frame-shell";
    this.screen = document.createElement("div");
    this.screen.className = "frame-screen";
    this.canvas = document.createElement("canvas");
    this.canvas.className = "frame-canvas";
    this.canvas.width = 720;
    this.canvas.height = 1600;
    this.screen.appendChild(this.canvas);

    const cam = document.createElement("div");
    cam.className = "frame-cam";

    this.overlay = document.createElement("div");
    this.overlay.className = "frame-overlay";
    this.overlay.hidden = true;
    // branded boot screen: what every visitor sees while the phone comes up
    const mark = document.createElement("div");
    mark.className = "bootlogo";
    mark.innerHTML = `${logo(76)}<b>Emuldroid</b><span>Android, instantly.</span>`;
    this.overlayText = document.createElement("div");
    this.overlayText.className = "frame-overlay__text";
    const bar = document.createElement("div");
    bar.className = "frame-progress";
    bar.innerHTML = `<i></i>`;
    this.overlay.append(mark, bar, this.overlayText);

    this.welcome = document.createElement("div");
    this.welcome.className = "frame-welcome";
    this.welcome.appendChild(welcome);

    this.screen.append(this.overlay, this.welcome);
    this.shell.append(this.screen, cam);
    this.el.appendChild(this.shell);
    this.layout();
  }

  showOverlay(text: string, progress?: number): void {
    this.overlayText.textContent = text;
    this.overlay.hidden = false;
    this.welcome.hidden = true;
    const i = this.overlay.querySelector("i") as HTMLElement;
    this.overlay.classList.toggle("frame-overlay--progress", progress !== undefined);
    if (progress !== undefined) i.style.width = `${Math.max(2, Math.min(100, progress))}%`;
  }

  hideOverlay(): void {
    this.overlay.hidden = true;
    this.welcome.hidden = true;
  }

  showWelcome(on: boolean): void {
    this.welcome.hidden = !on;
  }

  setProfile(profile: DeviceProfile): void {
    this.profile = profile;
    this.orientation = profile.defaultOrientation;
    this.layout();
  }

  /** The guest framebuffer geometry (portrait), once known. */
  setFramebuffer(w: number, h: number): void {
    this.fb = { w: Math.min(w, h), h: Math.max(w, h) };
    this.layout();
  }

  setOrientation(o: Orientation): void {
    this.orientation = o;
    this.layout();
  }

  getOrientation(): Orientation {
    return this.orientation;
  }

  setZoom(z: Zoom): void {
    this.zoom = z;
    this.layout();
  }

  getZoom(): Zoom {
    return this.zoom;
  }

  /** Space available for the phone (the stage minus padding/toolbars). */
  setRoom(w: number, h: number): void {
    if (Math.abs(w - this.room.w) < 1 && Math.abs(h - this.room.h) < 1) return;
    this.room = { w, h };
    this.layout();
  }

  /** Map a pointer position to guest framebuffer pixels (null = outside). */
  toGuest(clientX: number, clientY: number): { x: number; y: number } | null {
    const r = this.screen.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    let u = (clientX - r.left) / r.width;
    let v = (clientY - r.top) / r.height;
    if (u < 0 || v < 0 || u > 1 || v > 1) return null;
    if (this.orientation === "landscape") {
      // canvas turned -90deg: screen (u, v) <- buffer (1 - v, u)
      [u, v] = [1 - v, u];
    }
    const cw = this.canvas.width, ch = this.canvas.height;
    return {
      x: Math.max(0, Math.min(cw - 1, Math.round(u * cw))),
      y: Math.max(0, Math.min(ch - 1, Math.round(v * ch))),
    };
  }

  private layout(): void {
    const pw = this.fb?.w ?? Math.min(this.profile.width, this.profile.height);
    const ph = this.fb?.h ?? Math.max(this.profile.width, this.profile.height);
    const land = this.orientation === "landscape";
    const [w, h] = land ? [ph, pw] : [pw, ph];
    const aspect = w / h;
    const BEZEL = 10;
    let dispW: number, dispH: number;
    if (this.zoom === "1:1") {
      dispW = w / (window.devicePixelRatio || 1);
      dispH = h / (window.devicePixelRatio || 1);
    } else {
      const maxW = Math.max(120, this.room.w - 2 * BEZEL);
      const maxH = Math.max(160, this.room.h - 2 * BEZEL);
      dispH = maxH;
      dispW = dispH * aspect;
      if (dispW > maxW) {
        dispW = maxW;
        dispH = dispW / aspect;
      }
    }
    dispW = Math.floor(dispW);
    dispH = Math.floor(dispH);
    this.shell.style.width = `${dispW + 2 * BEZEL}px`;
    this.shell.style.height = `${dispH + 2 * BEZEL}px`;
    this.screen.style.width = `${dispW}px`;
    this.screen.style.height = `${dispH}px`;
    // corner radius scales with the phone (profile radius is in device px)
    // profile radius is in device px of the profile's own portrait width
    const rad = Math.max(8, (this.profile.cornerRadius * Math.min(dispW, dispH)) / Math.min(this.profile.width, this.profile.height));
    this.screen.style.borderRadius = `${rad}px`;
    this.shell.style.borderRadius = `${rad + BEZEL}px`;
    // the canvas always holds the portrait buffer
    const [cw, ch] = land ? [dispH, dispW] : [dispW, dispH];
    this.canvas.style.width = `${cw}px`;
    this.canvas.style.height = `${ch}px`;
    this.canvas.style.transform = land
      ? `translate(${(dispW - cw) / 2}px, ${(dispH - ch) / 2}px) rotate(-90deg)`
      : "none";
    this.el.classList.toggle("frame-wrap--land", land);
    this.el.style.setProperty("--accent", this.profile.accent);
  }
}
