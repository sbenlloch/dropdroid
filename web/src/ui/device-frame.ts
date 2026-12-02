import type { DeviceProfile, Orientation } from "../devices/types";

/**
 * Renders the device bezel/skin around the guest <canvas> and scales it to fit.
 * The screen is the real guest framebuffer; the bezel (notch, side buttons,
 * rounded corners) is CSS so it stays crisp at any zoom.
 */
export class DeviceFrame {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private shell: HTMLDivElement;
  private overlay: HTMLDivElement;
  private overlayText: HTMLDivElement;
  private profile: DeviceProfile;
  private orientation: Orientation;
  private scale = 1;

  constructor(profile: DeviceProfile) {
    this.profile = profile;
    this.orientation = profile.defaultOrientation;

    this.el = document.createElement("div");
    this.el.className = "frame-wrap";

    this.shell = document.createElement("div");
    this.shell.className = "frame-shell";

    this.canvas = document.createElement("canvas");
    this.canvas.className = "frame-screen";

    const notch = document.createElement("div");
    notch.className = "frame-notch";
    const power = document.createElement("div");
    power.className = "frame-btn frame-btn--power";
    const vol = document.createElement("div");
    vol.className = "frame-btn frame-btn--vol";

    this.overlay = document.createElement("div");
    this.overlay.className = "frame-overlay";
    this.overlay.hidden = true;
    const brand = document.createElement("img");
    brand.className = "frame-overlay__brand";
    brand.src = "/brand.svg";
    brand.alt = "";
    const spinner = document.createElement("div");
    spinner.className = "frame-spinner";
    this.overlayText = document.createElement("div");
    this.overlayText.className = "frame-overlay__text";
    this.overlay.append(brand, spinner, this.overlayText);

    this.shell.append(this.canvas, notch, power, vol, this.overlay);
    this.el.appendChild(this.shell);
    this.layout();
  }

  /** Show a centered status over the screen (download/boot progress). */
  showOverlay(text: string): void {
    this.overlayText.textContent = text;
    this.overlay.hidden = false;
  }

  hideOverlay(): void {
    this.overlay.hidden = true;
  }

  setProfile(profile: DeviceProfile): void {
    this.profile = profile;
    this.orientation = profile.defaultOrientation;
    this.layout();
  }

  setOrientation(o: Orientation): void {
    this.orientation = o;
    this.layout();
  }

  getOrientation(): Orientation {
    return this.orientation;
  }

  /** User zoom factor for readability (1 = default fit). */
  setScale(s: number): void {
    this.scale = s;
    this.layout();
  }

  /** Size the shell to the device aspect ratio within a display budget. */
  private layout(): void {
    const { width, height, cornerRadius } = this.profile;
    const [w, h] = this.orientation === "portrait" ? [width, height] : [height, width];
    const aspect = w / h;

    // Base budget is generous so the guest console is readable; the zoom
    // control multiplies it.
    const BOX_H = 680 * this.scale;
    const BOX_W = 520 * this.scale;
    let dispH = BOX_H;
    let dispW = dispH * aspect;
    if (dispW > BOX_W) {
      dispW = BOX_W;
      dispH = dispW / aspect;
    }

    this.shell.style.width = `${dispW}px`;
    this.shell.style.height = `${dispH}px`;
    const s = dispW / w;
    this.shell.style.setProperty("--radius", `${cornerRadius * s + 12}px`);
    this.canvas.style.borderRadius = `${cornerRadius * s}px`;
    this.el.style.setProperty("--accent", this.profile.accent);
  }
}
