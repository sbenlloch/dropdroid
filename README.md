# WebDroid — run ARM Android APKs in your browser

> **Status: real Android 12 (ARM64) runs in the browser, with a real app.**
> The page restores an Android that was already running, with the app open
> ("instant-on", our own technique). The app is on screen about 10 s after
> pressing Boot, instead of a 30-minute cold boot under emulation. Touch, live
> logcat and a root shell all work. This is a research-grade project: the UI
> responds about 20× slower than a phone. Read ["Honest limits"](#honest-limits)
> before expecting it to run your favorite app.

WebDroid is a **100% static web app** (no backend, all compute in the browser)
that aims to let you **drag & drop an APK and run it for real** on an emulated
**ARM (AArch64) Android**, inside a chosen **device frame** (Pixel-class phone,
tablet, …) with correct screen size, DPI, bezel skin, and portrait/landscape.

Everything runs client-side: the emulator is **QEMU compiled to WebAssembly**,
and the guest is a **real ARM Android** image. Because the guest is ARM-native,
ARM APKs run **without** any proprietary translation layer.

## Why this is hard (the honest version)

An APK is **not** a self-contained program. It is Dalvik/ART bytecode that needs
the **entire Android framework** (ART runtime, `system_server`, SurfaceFlinger,
Binder) plus, usually, native ARM `.so` libraries. So "run just the APK, not a
whole system" is physically impossible — **to run the APK for real you must boot
a real Android.** WebDroid does exactly that, in the browser, and makes the
install *feel* like dropping an app onto a phone.

## How it works

```
Browser tab (static site)
 ├─ Frontend (TypeScript + Vite): device dropdown, skin, orientation, APK drop zone
 └─ Engine (WebAssembly): qemu-system-aarch64.wasm  →  boots ARM Android
         • display  : virtio-gpu → <canvas> (WebGL/WebGPU)
         • input    : pointer/keyboard → virtio-input
         • APK drop : file → shared virtio-9p/blk → `pm install`
         • storage  : IndexedDB-backed disk overlay (installs persist)
```

See [`docs/01-architecture.md`](docs/01-architecture.md) for the full design and
[`docs/00-feasibility.md`](docs/00-feasibility.md) for the research behind the
approach.

## Honest limits

- **Not every APK runs.** Apps that hard-depend on Google Play Services /
  SafetyNet / specific hardware will fail. We deliberately do **not** ship GMS.
- **It's slow.** Full-system emulation in a single browser thread: boot takes
  seconds-to-minutes and the UI can lag. Newest-Android (Pixel-9-era) at usable
  speed is a **stretch goal and may not be reachable**.
- **"Pixel 9 exactly"** means the correct *screen geometry + bezel skin*. The
  Android version actually booting underneath may lag what a real Pixel ships.
- **Browser requirements:** modern browser with WASM threads and cross-origin
  isolation (`COOP`/`COEP` headers → `SharedArrayBuffer`). Some mobile browsers
  will run out of memory.

## Measured speed (Chrome, desktop, this repo's test image)

| What | Time |
|---|---|
| Android restored and on screen | 6–20 s |
| Install an APK (2.7 MB) | about 70 s (was about 11 min) |
| First screen of a newly installed app | 2.5–3.5 min |

The last row is the weak spot: the first time an app draws, SwiftShader compiles
its shaders on the emulated CPU. See [`docs/07-status.md`](docs/07-status.md).

## Sharing a demo

`/?apk=https://example.com/app.apk` powers the device on and installs that app.
The APK's server must allow cross-origin downloads (or serve it from the same
origin, e.g. `/?apk=/apks/app.apk`).

## Testing APKs

```
python3 scripts/unchunk.py .build/android-web/disk-<id> .build/apk-tests/disk.ext4
python3 scripts/apk-test.py [apks/*.apk]      # native: install, open, screenshot
bash scripts/apk-bench.sh NAME --setprop k=v  # compare guest settings
python3 -m unittest discover -s scripts/tests # harness logic
node --test web/tests/*.test.ts               # web logic (Node 22+)
```

`apk-test.py` restores the served snapshot on the native build of the engine,
reuses one boot for every APK, and reports PASS / BLANK / CRASH per app in
`.build/apk-tests/report.md`. It does not measure browser speed.

## Project layout

| Path        | What                                                           |
|-------------|---------------------------------------------------------------|
| `web/`      | Static frontend (Vite + TypeScript). The product UI.          |
| `engine/`   | Fork of `ktock/qemu-wasm` (git submodule) + our patches.      |
| `scripts/`  | Build the WASM engine, prepare/fetch the Android image.       |
| `docs/`     | Feasibility, architecture, engine build, image, APK install.  |

## Develop

```bash
cd web
npm install
npm run dev                 # mock UI only — Vite's dev server can't serve the
                            #   engine from /public as a module (see below)
# To run the REAL engine (requires the engine drop in web/public/engine/):
npm run build && npm run preview   # then open the printed URL, pick a device, Boot
```

**Why `preview`, not `dev`, for the real engine:** the WASM engine is a static
drop under `web/public/engine/` loaded via a runtime `import()`. Vite's *dev*
server refuses to transform `/public` files as ES modules, so the engine only
loads from a production build (`preview` serves `/public` statically — which is
also the real static-hosting path). Without the engine drop, the UI auto-falls
back to the mock. See [`docs/07-status.md`](docs/07-status.md).

The engine drop (5 files, ~108 MB) is git-ignored; build it with
[`scripts/build-wasm-display.sh`](scripts/build-wasm-display.sh) and copy the
artifacts into `web/public/engine/`.

## Roadmap (gated)

0. **Scaffold & docs** ✅
1. **Gate 1:** boot a real AArch64 Linux in-browser (prove the engine) ✅
2. **Gate 2:** graphical + interactive ARM64 guest in-browser (display + input,
   the custom `wasmfb` backend — SDL doesn't work under qemu-wasm) ✅ —
   see [`docs/07-status.md`](docs/07-status.md), [`docs/09-display-blocker.md`](docs/09-display-blocker.md)
4. **Product:** real engine framed in the device UI (Pixel-class skin, dropdown,
   orientation, boot console, APK drop zone) ✅
3. **Android in the browser** ✅ (redroid Android 12, software rendering).
   - The page shows three panes: kernel log, logcat and a root shell.
   - **Instant-on**: the page restores a saved VM, streamed as compressed
     static chunks (see [`docs/10`](docs/10-android-in-browser.md)).
   - **Build-time APK install**, pre-booted and AOT-compiled ✅.
   - **Runtime drag-and-drop install + persistence** ⏭ (you are here).
5. Stretch: newer Android, GPU accel, audio, faster TCG→wasm

## Licensing

Original code is MIT (`LICENSE`). The engine (QEMU, GPLv2) and Android images are
third-party under their own licenses — see [`THIRD_PARTY.md`](THIRD_PARTY.md). We
never bundle proprietary components (GMS, `libhoudini`).
