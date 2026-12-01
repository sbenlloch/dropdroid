export type Orientation = "portrait" | "landscape";

/** A device profile makes the emulator look & measure like a specific phone. */
export interface DeviceProfile {
  id: string;
  name: string;
  /** Logical screen pixels in portrait. */
  width: number;
  height: number;
  /** Display density (applied to the guest via `wm density`). */
  dpi: number;
  /** Rounded-corner radius of the screen, in CSS px (before scaling). */
  cornerRadius: number;
  /** Safe-area insets (notch / gesture bar), CSS px. */
  safeInsets: { top: number; bottom: number; left: number; right: number };
  defaultOrientation: Orientation;
  /** Which guest image this profile prefers (resolved by the engine). */
  targetImage: string;
  /** Accent color used for the mock home screen / UI hint. */
  accent: string;
}
