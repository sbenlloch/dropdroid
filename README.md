<div align="center">

# Dropdroid

**Run real ARM Android apps in a browser tab — no install, no backend, no account.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Engine: GPLv2](https://img.shields.io/badge/engine-QEMU%20GPLv2-8a2be2.svg)](THIRD_PARTY.md)
[![Platform](https://img.shields.io/badge/platform-WebAssembly-654ff0.svg)](#how-it-works)
[![Guest](https://img.shields.io/badge/guest-Android%2012%20(ARM64)-3ddc84.svg)](#how-it-works)
[![Frontend](https://img.shields.io/badge/frontend-TypeScript%20%2B%20Vite-3178c6.svg)](web/)
[![Status](https://img.shields.io/badge/status-research%20preview-orange.svg)](#honest-limits)

<br/>

<img src="docs/images/dropdroid-hero.jpg" alt="Dropdroid — a real ARM Android phone running in a browser tab" width="880" />

</div>

Dropdroid is a **100% static web app** — all compute runs in the browser — that boots a
real **ARM (AArch64) Android** inside a chosen device frame and lets you **drop an APK
and run it for real**. The emulator is **QEMU compiled to WebAssembly**; the guest is a
real ARM Android image, so ARM apps run **natively, without any x86 translation layer**.

There is no server. The emulator, the Android system and your APK all live in the tab —
close it and everything is gone.

> **🎯 Goal** — make running a real Android app as simple as opening a web page: drag in an
> APK, watch it run, share a link. Zero install, zero backend, nothing uploaded.
>
> **🚧 What it is *not*** — a fast daily-driver emulator, or a way to run Google Play /
> GMS apps and games. It is a **research preview**: full-system emulation in a tab is many
> times slower than a phone and the first render of a new app takes minutes. Read the
> [honest limits](#honest-limits) before you expect a smartphone.

## Why this is hard (the honest version)

An APK is not a self-contained program: it is Dalvik/ART bytecode that needs the **whole
Android framework** (ART, `system_server`, SurfaceFlinger, Binder) plus native ARM
libraries. "Run just the APK" is impossible — to run it for real you must boot a real
Android. Dropdroid does exactly that, in the browser, and makes it *feel* like dropping an
app onto a phone.

The trick that makes it usable is **instant-on**: instead of a ~30-minute cold boot under
emulation, the page restores an Android that was already booted (and with an app open),
streamed as compressed, content-addressed static chunks. A running phone is back in
seconds.

## How it works

```
Browser tab (static files, cross-origin isolated)
 ├─ Frontend  (TypeScript + Vite): device frame, orientation, APK drop, dev panes
 └─ Engine    (WebAssembly): qemu-system-aarch64  →  boots ARM Android 12 (redroid)
      • display : virtio-gpu → wasmfb backend → <canvas> (shared-memory framebuffer)
      • input   : pointer/keyboard → virtio-input ring
      • disk    : multi-GB ext4 streamed on demand over HTTP range (wdchunk)
      • restore : a pre-booted VM snapshot, restored from static chunks (instant-on)
      • APK     : parsed in the page → raw virtio-serial port → pm install → launch
```

Full design in [`docs/01-architecture.md`](docs/01-architecture.md); the research behind
the approach in [`docs/00-feasibility.md`](docs/00-feasibility.md); current state and
measurements in [`docs/07-status.md`](docs/07-status.md).

<div align="center">
<img src="docs/images/dropdroid-studio.jpg" alt="The Dropdroid studio: a device frame with controls, an APK drop zone, and logcat / shell / kernel panes" width="880" />
<br/><sub>The studio — pick a device, drop an APK, and watch logcat, a root shell and the kernel console next to the phone.</sub>
</div>

## Measured speed (desktop Chrome)

| What | Time |
|---|---|
| Android restored and on screen | 6–20 s |
| Install a small APK | ~70 s |
| First screen of a freshly installed app | 2.5–3.5 min |
| Interacting with an already-open app | sluggish (tap→frame ~seconds) |

Full-system emulation in WebAssembly runs several times slower than native, and the UI is
drawn by the CPU (SwiftShader). Dropdroid is a **research preview**: pre-loaded apps feel
instant; a freshly dropped APK takes real time the first time it draws. See
[Honest limits](#honest-limits).

## Honest limits

- **Not every APK runs.** Apps that hard-depend on Google Play Services / SafetyNet fail —
  no GMS is shipped, by design.
- **It is slow.** First render of a new app compiles shaders on the emulated CPU; this
  takes minutes. Not for games.
- **Desktop only.** Needs a browser with WASM threads and cross-origin isolation
  (`COOP`/`COEP` → `SharedArrayBuffer`) and a few GB of free RAM. Phones run out of memory.
- **Compose vs classic views.** Hardware (SwiftShader) rendering runs every app; an
  opt-in software-rendering mode is faster but blanks Jetpack Compose apps.

## Quick start

```bash
cd web
npm install
npm run build && npm run preview   # open the printed URL, pick a device, press Power on
```

`npm run dev` serves a **mock** UI only: Vite's dev server can't serve the engine from
`/public` as a module, so the real engine loads only from a production build (`preview`),
which is also the real static-hosting path. The engine drop under `web/public/engine/`
(~20 MB, git-ignored) is built by `scripts/build-wasm-android.sh`; see
[`docs/02-engine-build.md`](docs/02-engine-build.md).

### Share a live demo

`/?apk=https://example.com/app.apk` powers the device on and installs that app. The host
must allow cross-origin downloads, or serve the APK from the same origin.

## Testing

```bash
python3 -m unittest discover -s scripts/tests   # native harness logic
node --test web/tests/*.test.ts                 # frontend logic (Node 22+)

# end-to-end: install + open each APK on the native build of the engine, screenshot it
python3 scripts/unchunk.py .build/android-web/disk-<id> .build/apk-tests/disk.ext4
python3 scripts/apk-test.py apks/*.apk          # PASS / BLANK / CRASH per app
```

`apk-test.py` restores the served snapshot on the **native** build of the same engine,
reuses one boot for every APK, and judges "drew" from the screenshot. It validates the
guest and the install path; it does not measure browser speed.

## Repository layout

Each module has its own README with the details.

| Path | What |
|---|---|
| [`web/`](web/) | Static frontend (Vite + TypeScript) — the product UI and the engine bridge. |
| [`engine/`](engine/) | Our changes to the [`ktock/qemu-wasm`](https://github.com/ktock/qemu-wasm) fork, kept as readable GPLv2 patches in `engine/patches/`. |
| [`guest/`](guest/) | Android guest overlay: kernel config, the `wd-*` helpers, init rules, native sinks. |
| [`scripts/`](scripts/) | Build the WASM engine, build/snapshot the Android image, the native test harness. |
| [`docs/`](docs/) | Feasibility, architecture, engine build, image, status and findings. |
| [`apks/`](apks/) | Local test APKs (git-ignored). |

## Roadmap

- [x] Boot AArch64 Linux in the browser (prove the engine)
- [x] Graphical, interactive ARM64 guest (`wasmfb` display + input)
- [x] Product UI: device frames, orientation, dev panes (kernel / logcat / shell)
- [x] Android 12 in the browser (redroid), instant-on from static chunks
- [x] Drag-and-drop APK install + launch
- [ ] Faster first render (GPU via WebGL/virgl is prototyped; see [`docs/08-gpu.md`](docs/08-gpu.md))
- [ ] Persist installs across sessions
- [ ] Newer Android, audio

## Licensing

Original code (frontend, scripts, guest overlay, docs) is **MIT** — see
[`LICENSE`](LICENSE). The emulator is a fork of **QEMU (GPLv2)**; those changes are GPLv2
and kept as patches under `engine/patches/`. Android guest components are Apache 2.0 /
GPLv2 (kernel). Dropdroid never bundles proprietary components (GMS, `libhoudini`). Full
breakdown and obligations in [`THIRD_PARTY.md`](THIRD_PARTY.md).

Contributions welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md).
