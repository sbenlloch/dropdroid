# 02 — Building the WASM engine

*Status: not yet implemented (Phase 1). This is the intended procedure.*

## Goal

Produce `qemu-system-aarch64.wasm` (+ its JS glue) that runs an AArch64 guest in
the browser, from our fork of [`ktock/qemu-wasm`](https://github.com/ktock/qemu-wasm).

## Source layout

- `engine/` — git submodule → **our fork** of `ktock/qemu-wasm`.
- `engine/patches/` — our changes as readable `.patch` files (GPLv2 compliance;
  see `THIRD_PARTY.md`). Keep QEMU changes here, not vendored as blobs.

## Toolchain

`ktock/qemu-wasm` builds with **Emscripten** inside a **Docker** environment it
provides. Follow the upstream README's build instructions for the AArch64 target
(`qemu-system-aarch64`), then copy artifacts into `web/public/engine/`.

Sketch (to be turned into `scripts/build-wasm.sh`):

```bash
# 1. init submodule
git submodule update --init --recursive engine

# 2. build the aarch64 system emulator to wasm (via the project's docker env)
cd engine
# ... follow ktock/qemu-wasm README: docker build + emconfigure/emmake for
#     qemu-system-aarch64, producing qemu-system-aarch64.wasm + .js glue ...

# 3. publish artifacts to the static frontend
cp build/qemu-system-aarch64.wasm   ../web/public/engine/
cp build/qemu-system-aarch64.js     ../web/public/engine/
```

## Build-time decisions to make in Phase 1

- **Threads/pthreads:** enable; requires cross-origin isolation at serve time.
- **Memory model:** QEMU-WASM uses a 32-bit model — mind guest RAM limits.
- **Devices to compile in:** virtio-blk, virtio-gpu, virtio-input, virtio-9p,
  virtio-serial (control channel). Trim unused boards/devices to shrink the binary.
- **Disk backend:** the range-fetch/lazy backend so images stream from static
  hosting; wire writes to our IndexedDB overlay (`web/src/engine/storage.ts`).

## Output contract (what the frontend expects)

`web/src/engine/qemu.ts` loads the module in a Worker and expects to configure:
machine (`virt`), CPU (`cortex-a72`), RAM, `-kernel`/`-drive`, virtio devices,
and the control + 9p channels. Exact option surface is pinned once the first
successful Alpine boot (Gate 1) lands.

## Verification (Gate 1)

Boot **Alpine arm64** to a shell in a browser tab:
- no cross-origin-isolation errors in the console,
- `SharedArrayBuffer` available,
- virtio-gpu renders, keyboard input echoes in the guest shell.
