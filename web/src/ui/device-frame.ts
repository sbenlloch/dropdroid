import type { DeviceProfile, Orientation } from "../devices/types";

/**
 * Renders the device bezel/skin around the guest <canvas> and scales it to fit.
 * The skin is currently a CSS frame; per-device SVG art slots in at docs/04 time.
 */
export class DeviceFrame {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private shell: HTMLDivElement;
  private overlay: HTMLDivElement;
  private overlayText: HTMLDivElement;
  private profile: DeviceProfile;
  private orientation: Orientation;

  constructor(profile: DeviceProfile) {
    this.profile = profile;
    this.orientation = profile.defaultOrientation;

    this.el = document.createElement("div");
    this.el.className = "frame-wrap";

    this.shell = document.createElement("div");
    this.shell.className = "frame-shell";

    this.canvas = document.createElement("canvas");
    this.canvas.className = "frame-screen";

    this.overlay = document.createElement("div");
    this.overlay.className = "frame-overlay";
    this.overlay.hidden = true;
    const spinner = document.createElement("div");
    spinner.className = "frame-spinner";
    this.overlayText = document.createElement("div");
    this.overlayText.className = "frame-overlay__text";
    this.overlay.append(spinner, this.overlayText);

    this.shell.append(this.canvas, this.overlay);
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

  /** Size the shell to the device aspect ratio within a fixed display box. */
  private layout(): void {
    const { width, height, cornerRadius } = this.profile;
    const [w, h] = this.orientation === "portrait" ? [width, height] : [height, width];
    const aspect = w / h;

    const BOX_H = 560; // px of on-screen height budget for the device
    const BOX_W = 420;
    let dispH = BOX_H;
    let dispW = dispH * aspect;
    if (dispW > BOX_W) {
      dispW = BOX_W;
      dispH = dispW / aspect;
    }

    this.shell.style.width = `${dispW}px`;
    this.shell.style.height = `${dispH}px`;
    const scale = dispW / w;
    this.shell.style.setProperty("--radius", `${cornerRadius * scale + 10}px`);
    this.canvas.style.borderRadius = `${cornerRadius * scale}px`;
    this.el.style.setProperty("--accent", this.profile.accent);
  }
}
