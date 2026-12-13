# `scripts/` — build, image and test tooling

Shell/Python tooling to build the engine, assemble the Android image, snapshot it for
instant-on, and test the whole thing off-browser. Most build scripts need **Docker with
`buildx`**; they keep their heavy workspace in `.build/` (git-ignored). Run from the repo
root, e.g. `bash scripts/build-wasm-android.sh`.

## Build the engine (QEMU → WASM)

| Script | What |
|---|---|
| `build-wasm.sh` | Builds the base `qemu-system-aarch64` wasm toolchain image + engine. |
| `build-wasm-display.sh` | Engine with the `wasmfb` display backend (Gate 2). |
| `build-wasm-android.sh` | The Android engine drop: wasmfb + `wdchunk` disk + ~3.9 GB heap. |
| `build-native-engine.sh` | Native QEMU build — the fast way to validate guest configs. |
| `deploy-gpu-engine.sh`, `fix-ffi-2gb.py` | GPU-path engine build helpers. |

## Build & snapshot the Android image

| Script | What |
|---|---|
| `build-android-web.sh`, `prepare-image.sh` | Build the redroid ext4 image (unprivileged). |
| `apply-overlay.sh` | Graft [`../guest/redroid-overlay/`](../guest/) onto the image. |
| `patch-framework.py`, `patch-hwui.py`, `patch-surfaceflinger.py`, `patch-worker-crash.py` | Targeted guest patches for browser-only issues. |
| `wd-snapshot.py` | Boot once, then snapshot a *running* Android for instant-on restore. |
| `mkchunks.py`, `unchunk.py`, `precompress.py` | Content-addressed chunking of the disk/snapshot for static HTTP streaming. |

## Test & serve

| Script | What |
|---|---|
| `apk-test.py` | End-to-end: restore the snapshot on the native engine, install + open each APK, judge PASS/BLANK/CRASH from a screenshot. |
| `apk-bench.sh` | Timing benchmarks for install/first-render. |
| `redroid-native-boot.sh`, `redroid-virgl-boot.sh`, `validate-android-native.sh` | Boot/validate the guest natively (incl. the GPU path). |
| `gpu-native-test.py`, `wd-restore-test.py`, `qemu-mon.py` | GPU probe, restore check, QEMU monitor helper. |
| `wd-serve.py` | Local static server that sends the COOP/COEP headers the app requires. |
| `tests/` | Unit tests for the Python tooling (`python3 -m unittest discover -s scripts/tests`). |

Build and reproduction details per milestone live in [`../docs/`](../docs/) — start with
[`02-engine-build.md`](../docs/02-engine-build.md) and [`03-android-image.md`](../docs/03-android-image.md).
