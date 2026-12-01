import type { DeviceProfile, Orientation } from "../devices/types";
import type { GuestEngine, InstallResult, LogFn } from "./types";

/**
 * Real engine: qemu-system-aarch64 compiled to WebAssembly (fork of
 * ktock/qemu-wasm). NOT implemented yet — this is the Phase 1/2 target.
 *
 * Intended responsibilities:
 *   - load web/public/engine/qemu-system-aarch64.wasm in a Worker
 *   - configure -M virt -cpu cortex-a72, virtio-{blk,gpu,input,9p,serial}
 *   - range-fetch the guest image; writes → IndexedDB overlay (storage.ts)
 *   - present virtio-gpu frames to the canvas; forward pointer/keyboard
 *   - APK install via virtio-9p share + `pm install` over the control channel
 *
 * See docs/02-engine-build.md and docs/01-architecture.md.
 */
export class QemuEngine implements GuestEngine {
  readonly kind = "qemu-wasm" as const;

  async boot(_profile: DeviceProfile, _canvas: HTMLCanvasElement, log: LogFn): Promise<void> {
    log("[qemu] engine not built yet — see docs/02-engine-build.md");
    throw new Error("QemuEngine.boot not implemented (Phase 1/2).");
  }

  async installApk(_file: File, _log: LogFn): Promise<InstallResult> {
    throw new Error("QemuEngine.installApk not implemented (Phase 3).");
  }

  setOrientation(_o: Orientation): void {
    /* real impl: issue guest rotation over control channel */
  }

  dispose(): void {
    /* real impl: terminate worker, flush overlay */
  }
}
