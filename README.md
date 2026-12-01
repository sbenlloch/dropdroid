# WebDroid — run ARM Android APKs in your browser

> **Status: early / experimental (Phase 0 — scaffold).** This is a research-grade
> project. Read ["Honest limits"](#honest-limits) before expecting it to run your
> favorite app.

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
npm run dev      # mock UI runs without the engine (Phase 0)
```

The engine and a real guest arrive in Phases 1–2 — see the roadmap in
[`docs/00-feasibility.md`](docs/00-feasibility.md).

## Roadmap (gated)

0. **Scaffold & docs** ✅
1. **Gate 1:** boot a real AArch64 Linux in-browser (prove the engine) ✅ —
   see [`docs/07-status.md`](docs/07-status.md)
2. **Gate 2:** boot real ARM Android to a touch-responsive launcher (the crux) ⏭ (you are here)
3. APK drag-and-drop install + persistence
4. Device profiles, skins, orientation
5. Stretch: newer Android, GPU accel, audio, boot snapshots

## Licensing

Original code is MIT (`LICENSE`). The engine (QEMU, GPLv2) and Android images are
third-party under their own licenses — see [`THIRD_PARTY.md`](THIRD_PARTY.md). We
never bundle proprietary components (GMS, `libhoudini`).
