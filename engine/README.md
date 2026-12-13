# `engine/` — the WebAssembly emulator

Emuldroid's emulator is a **fork of [`ktock/qemu-wasm`](https://github.com/ktock/qemu-wasm)**
(QEMU → WebAssembly, **GPLv2**). The upstream source is large and is *not* vendored
here; it is cloned into `.build/qemu-wasm` (git-ignored) at build time. What lives in
this directory is **our changes to QEMU, as readable patches** — the GPLv2-compliant way
to keep them in an otherwise-MIT repository.

## `patches/`

Each patch is one self-contained change on top of the fork. In order:

| Patch | What it adds |
|---|---|
| `0001-dockerfile-zlib-mirror` | Build fix: upstream pulled zlib from a dead URL. |
| `0002-wasmfb-display-backend` | `ui/wasmfb.c` — publishes the virtio-gpu framebuffer into the shared wasm heap so the page can draw it to a `<canvas>` (SDL can't run under qemu-wasm). |
| `0003-wdchunk-lazy-http-disk` | `block/wdchunk.c` — a block backend that streams a multi-GB ext4 disk on demand over static HTTP range requests. |
| `0004-tcg-wasm32-unsigned-pointers-2gb` | Lets the wasm32 TCG backend use the full ≥2 GB guest heap Android needs. |
| `0005-chardev-wdpipe-shared-memory` | `chardev/char-wdpipe.c` — byte-ring channels in shared memory (logcat, root shell, APK transfer). |
| `0006-wasmfb-btn-touch` | Touch/button input events through the wasmfb ring. |
| `0007-migration-wdstate-instant-on` | Restore a pre-booted VM snapshot from static chunks — the "instant-on" path. |
| `0008-tcg-wasm32-correctness` | Correctness fixes for the wasm32 TCG backend. |
| `0009-wasm-jit-cap-display-damage-data-port` | JIT tuning, damage-tracked display, and a raw data port. |
| `0010-wasm-virgl-webgl2` | Prototype GPU path: virgl → WebGL2 (see [`../docs/08-gpu.md`](../docs/08-gpu.md)). |

`wasmfb-bridge-reference.html` is the minimal page-side reference for the `wasmfb`
framebuffer/input protocol — the contract the production frontend in
[`../web/`](../web/) implements.

## Building

The engine is built by the scripts in [`../scripts/`](../scripts/) (Docker + `buildx`);
the entry point for the Android engine is `scripts/build-wasm-android.sh`. Full
instructions: [`../docs/02-engine-build.md`](../docs/02-engine-build.md). The build output
(`.wasm`, `.data`, glue JS) is a large, git-ignored "engine drop" placed under
`web/public/engine/`.

## Licensing

These patches are **GPLv2**, like QEMU. Keep engine changes here as published patches,
never as opaque blobs merged into the MIT frontend. See [`../THIRD_PARTY.md`](../THIRD_PARTY.md).
