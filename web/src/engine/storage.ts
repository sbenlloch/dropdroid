/**
 * Persistent, client-side disk overlay (Phase 3).
 *
 * The guest's writes (installed apps, settings) must survive a page reload with
 * no backend. The only durable client-side store large enough is IndexedDB, used
 * as a sparse block overlay on top of the read-only, range-fetched base image.
 *
 * This is a stub: the real implementation lands with the QEMU-WASM disk backend.
 */
export interface DiskOverlay {
  readBlock(index: number): Promise<Uint8Array | null>;
  writeBlock(index: number, data: Uint8Array): Promise<void>;
  flush(): Promise<void>;
}

export async function openOverlay(_profileId: string): Promise<DiskOverlay> {
  throw new Error("DiskOverlay not implemented yet (Phase 3 — see docs/01, docs/03).");
}
