import type { DeviceProfile, Orientation } from "../devices/types";

export type LogFn = (line: string) => void;

export interface InstallResult {
  ok: boolean;
  /** Package name on success, or the failure reason (e.g. INSTALL_FAILED_*). */
  detail: string;
}

/**
 * A guest engine boots an Android into a canvas and installs APKs.
 * The mock implementation (Phase 0) and the real QEMU-WASM engine (Phase 1+)
 * both satisfy this interface, so the UI never needs to know which is running.
 */
export interface GuestEngine {
  readonly kind: "mock" | "qemu-wasm";
  boot(profile: DeviceProfile, canvas: HTMLCanvasElement, log: LogFn): Promise<void>;
  installApk(file: File, log: LogFn): Promise<InstallResult>;
  setOrientation(o: Orientation): void;
  dispose(): void;
}
