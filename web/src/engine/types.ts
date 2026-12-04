import type { DeviceProfile, Orientation } from "../devices/types";

export type InstallStep = "upload" | "install" | "launch" | "done";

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
  /** Optional: download/boot status text for an on-screen overlay. */
  onProgress?: (text: string) => void;
  /** Optional: fired once the guest has painted its first real frame / is ready. */
  onReady?: () => void;
  boot(profile: DeviceProfile, canvas: HTMLCanvasElement, log: LogFn): Promise<void>;
  installApk(file: File, log: LogFn, onStep?: (step: InstallStep, pct?: number) => void, pkgHint?: string): Promise<InstallResult>;
  setOrientation(o: Orientation): void;
  dispose(): void;
}
