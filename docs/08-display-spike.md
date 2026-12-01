# 08 — Graphical display spike (for Gate 2)

*Date: 2026-12-01. Goal: determine whether qemu-wasm can render a graphical
framebuffer to an HTML canvas — the prerequisite for an Android GUI.*

## TL;DR verdict

**Engine-side graphical display is FEASIBLE but not yet working end-to-end.**
QEMU's SDL2 display backend **compiles and links to WebAssembly** and initializes
in-browser. Getting actual pixels onto the canvas still needs more work. This is a
**multi-step engineering effort**, not a quick win.

## What was established

1. **qemu-wasm ships no canvas display.** Every upstream example is serial
   (`-nographic` + xterm-pty). The `ui/` tree is stock QEMU (sdl2, vnc, gtk), with
   no emscripten/canvas glue.
2. **SDL2 path works at build time.** Emscripten bundles an SDL2 port
   (`-sUSE_SDL=2`, v2.24.2). By crafting a `sdl2.pc` pointing at the emscripten
   sysroot, QEMU's meson detects it (`SDL support: YES`), and
   `qemu-system-aarch64` **rebuilt successfully with `--enable-sdl --enable-pixman`**
   (68 MB `.wasm`, 275 canvas/SDL refs in the JS glue).
3. **It initializes in-browser.** With a `<canvas>` set as `Module.canvas`, the
   module loads, is cross-origin isolated, and reaches `status: Running` with a
   live canvas context. No crash on SDL init.

## What did NOT work (open problems for Gate 2)

1. **No framebuffer reached the canvas (black).** Two candidate causes, not yet
   isolated:
   - **Canvas-from-worker (likely):** qemu-wasm runs `main()` on a pthread
     (`-sPROXY_TO_PTHREAD=1`). Drawing to a DOM canvas from a worker needs
     emscripten **OffscreenCanvas** support (`-sOFFSCREENCANVAS_SUPPORT=1`,
     `-sOFFSCREENCANVASES_TO_PTHREAD`, transferControlToOffscreen) — not in this
     build. SDL's 2D/GL path can't touch the canvas from the worker without it.
   - **No bootable graphical guest:** a mainline arm64 **`-M virt`** kernel
     (6.6.63 defconfig + virtio-gpu/fbcon) produced **no serial output at all**
     (even with `-nographic` / `earlycon`), unlike the proven `-M raspi3ap` guest.
     So the `virt` machine needs separate bring-up under qemu-wasm before any
     framebuffer exists to display.
   Because the guest never showed output, the black canvas can't yet be blamed on
   the display path alone — both must be fixed and retested.

## Recommended path for Gate 2

Ordered, each a discrete step:
1. **Get `-M virt` booting to serial** under qemu-wasm (isolate kernel/machine
   config: GIC version, console, kernel size/speed). Prove it on the known-good
   non-SDL build first.
2. **Rebuild the engine with OffscreenCanvas flags** and wire the canvas transfer
   for the PROXY_TO_PTHREAD model; prove a simple fbcon/penguin-logo renders.
3. **Add input** (virtio-keyboard/tablet → SDL events) and confirm interactivity.
4. **Swap in an arm64 Android image** (Android 10–12 GSI) on `-M virt` +
   virtio-gpu; expect slow boot and iterate.

## Alternative if SDL+OffscreenCanvas proves too fiddly

Build QEMU with **VNC** (`-display vnc`) and bridge QEMU's in-process VNC socket
to **noVNC** on the page over an in-browser WebSocket/emscripten-socket shim
(fully client-side). More moving parts, but decouples rendering from the
pthread/canvas constraint. Keep as plan B.

## Artifacts from this spike (git-ignored, in `.build/`)
- `qemu-system-aarch64` rebuilt with SDL+pixman (`.build/` container + staged in
  `.build/test-sdl/htdocs/`).
- `sdl2.pc` recipe (emscripten SDL2 → pkg-config) — fold into the engine build
  scripts when Gate 2 work resumes.
- `virt-kernel/` Dockerfile: mainline arm64 kernel with virtio-gpu/fbcon (boots
  needs debugging).
