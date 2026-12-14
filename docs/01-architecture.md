# 01 — Architecture

## Overview

Dropdroid is two layers served as one static bundle:

1. **Frontend** (TypeScript + Vite) — the product: device dropdown, skin/bezel,
   orientation, APK drop zone, boot console.
2. **Engine** (WebAssembly) — `qemu-system-aarch64.wasm` booting a real ARM
   Android guest.

```
┌──────────────────────────── Static site ────────────────────────────┐
│ Frontend (web/src)                                                   │
│   ui/        device dropdown · orientation · boot console · drop UI  │
│   devices/   device profiles (JSON) + skin assets                   │
│   apk/       drop handling → install driver                         │
│   engine/    wasm loader · virtio bridge · persistence              │
│                                                                      │
│ Engine (web/public/engine/qemu-system-aarch64.wasm)                 │
│   CPU   : AArch64 TCG → Wasm JIT (ktock/qemu-wasm fork)             │
│   disk  : virtio-blk, range-fetched image chunks + IndexedDB overlay│
│   gpu   : virtio-gpu → <canvas> (WebGL/WebGPU)                      │
│   input : pointer/keyboard → virtio-input                           │
│   apkfs : virtio-9p shared dir (APK injection channel)             │
│   ctrl  : ADB-over-virtio / scripted console (drives `pm install`)  │
└──────────────────────────────────────────────────────────────────────┘
```

## Data flows

### Boot
1. Frontend loads `qemu-system-aarch64.wasm` in a Worker with the selected
   device profile's `targetImage`.
2. Engine range-fetches image chunks into the virtio-blk device as the guest
   reads them; writes go to an **IndexedDB-backed overlay** so they persist.
3. virtio-gpu frames are presented to a `<canvas>` inside the device skin.
4. Boot console streams kernel/logcat so the (slow) boot is visible, not a
   frozen screen.

### APK drag-and-drop install (the key UX)
1. User drops `app.apk` on the device.
2. Frontend writes the bytes into the **virtio-9p shared directory** visible to
   the guest (no per-app image rebuild).
3. Frontend drives the **control channel** (ADB-over-virtio, or a scripted
   serial console) to run `pm install /mnt/shared/app.apk`.
4. On success the app appears in the launcher and can be opened. Install state
   lives in the persistent overlay, so it survives reload.

### Device profile application
A profile is `{ name, width, height, dpi, skin, targetImage }`. On selection:
- the `<canvas>` logical size is set to `width × height`;
- the guest display geometry/density is set via `wm size WxH` + `wm density DPI`;
- the **bezel skin** (PNG/SVG) is rendered around the canvas in the DOM;
- orientation toggle swaps width/height and issues a guest rotation.

**Key property:** the skin/geometry layer is independent of the guest Android
version. A "Pixel 9" frame can wrap whatever Android actually boots.

## Why these mechanisms

- **virtio-9p for APK injection** avoids rebuilding the disk image per app and
  mirrors how a real phone receives a file + `pm install`.
- **IndexedDB overlay** is the only durable, client-side, no-server store that
  survives reload — required for installs to persist.
- **Range-fetched static image** keeps hosting static while avoiding a
  multi-hundred-MB upfront download.
- **Worker + SharedArrayBuffer** keeps the emulator off the main thread and
  enables the threads QEMU-WASM needs (hence COOP/COEP; see `06-limits`).

## Component map to code

| Concern            | Location (planned)             |
|--------------------|--------------------------------|
| WASM load + Worker | `web/src/engine/qemu.ts`       |
| virtio bridges     | `web/src/engine/virtio/`       |
| IndexedDB overlay  | `web/src/engine/storage.ts`    |
| Device profiles    | `web/src/devices/*.json`       |
| Skin rendering     | `web/src/ui/device-frame.ts`   |
| APK drop + install | `web/src/apk/install.ts`       |
| Boot console       | `web/src/ui/console.ts`        |
