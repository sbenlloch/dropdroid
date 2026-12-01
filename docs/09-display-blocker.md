# 09 — Graphical display: SOLVED with a custom `wasmfb` backend

**Date:** 2026-12-01 · **Status:** ✅ **a real ARM64 Linux framebuffer renders to
an HTML `<canvas>`, 100% client-side, page stays responsive.**

![wasmfb display](images/gate2-wasmfb-display.jpg)

The screenshot is QEMU's `-M virt` guest booting on the virtio-gpu framebuffer,
drawn pixel-for-pixel onto a `<canvas>`: four Tux logos (SMP=4), the kernel boot
log, `EXT4-fs … mounted`, `Run /bin/init`, and `Please press Enter to activate
this console`. The status line (`frame gen=… 1280×800`) updates live.

## Why SDL did not work (what this replaces)

qemu-wasm runs QEMU's blocking main loop on a **pthread** (`PROXY_TO_PTHREAD`) and
yields via **ASYNCIFY**. The emscripten **SDL2** port wants to own the **main
browser thread** (canvas, rAF loop, DOM input). Driving `-display sdl` froze the
page hard (CDP eval and screenshots time out), in every variant tried:
OffscreenCanvas→pthread, proxied-GL (`OFFSCREEN_FRAMEBUFFER`), and software
(`gl=off`). The GL path also threw `eglCreateContext … getContext on a canvas
that has transferred its control to offscreen`. ktock/qemu-wasm ships **no**
graphical example and no emscripten display code — SDL-in-qemu-wasm is unsolved.

## The `wasmfb` backend (the fix)

The whole wasm heap **is a `SharedArrayBuffer`** (because `-pthread`). So we don't
need SDL at all: a `DisplayChangeListener` on the QEMU pthread just publishes the
virtio-gpu surface, and the main thread reads it from the shared heap and paints.

- **`ui/wasmfb.c`** (new) — a `DisplayChangeListener` whose `dpy_gfx_switch` /
  `dpy_gfx_update` write a small static `WasmfbInfo { magic, generation, data,
  width, height, stride, format, bpp }` into the (shared) data segment, and whose
  `dpy_refresh` calls `graphic_hw_update()` to pump virtio-gpu. `data` is the
  surface's heap offset. An `EMSCRIPTEN_KEEPALIVE uint32_t *wasmfb_get_info(void)`
  lets the page locate the struct.
- **`ui/console.c`** — on emscripten, `-display none` calls `wasmfb_init()` (which
  `register_displaychangelistener()`s the backend). No new QAPI `DisplayType`.
- **The page** (`.build/test-gpu/htdocs/fb.html`) — `requestAnimationFrame` reads
  `HEAPU32` at `wasmfb_get_info()`, and when `generation` changes, copies pixels
  from `HEAPU8[data … data+stride*height]`, swizzles pixman `x8r8g8b8` (B,G,R,X in
  memory) → canvas RGBA, and `putImageData`s. No SDL, no GL, no main-loop
  ownership — it fits the pthread model exactly, and the page stays responsive.

### Build notes (see `scripts/build-wasm-display.sh`)

- Built **without** SDL and **without** xterm-pty; keep `--enable-pixman`.
- `EMSCRIPTEN_KEEPALIVE` exports `_wasmfb_get_info`. **Do not** pass a hand-written
  `-sEXPORTED_FUNCTIONS` at *configure* time: meson's `cc.has_function` link-tests
  then fail (the test binaries lack the symbol), which silently flips
  `getloadavg`, `posix_memalign`, … to "absent" and corrupts `config-host.h`.
- `include/qemu/osdep.h` patched so the fallback `getloadavg` is skipped under
  `__EMSCRIPTEN__` (emscripten declares its own), independent of detection.
- All engine changes are captured in
  `engine/patches/0002-wasmfb-display-backend.patch`.

## What's next (now unblocked)

1. **Input** — forward canvas pointer/keyboard events into the guest. Add a
   virtio-input (or `-device virtio-keyboard-pci,virtio-tablet-pci`) and a tiny
   `wasmfb`-style input ring in the shared heap the page writes and the pthread
   drains. Then the console is interactive and, later, Android is touch-driven.
2. **Android** — swap the guest for an arm64 Android GSI (slow, frontier; see
   `docs/03`, `docs/06`). The display path is ready for it.
3. **Product** — wire this canvas into the device-framed UI (Phase 4).
