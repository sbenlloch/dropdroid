# GPU rendering (virgl) — findings and plan

Goal: stop drawing Android on the emulated CPU (SwiftShader, which compiles every
shader inside the emulation: 2.5-3.5 min for the first screen of a new app) and use
the host GPU through WebGL2.

## Architecture

```
guest app -> Mesa virgl (GLES 3.x) -> virtio-gpu 3D -> QEMU virtio-gpu-gl (wasm)
          -> virglrenderer (wasm, GLES backend) -> emscripten GL (WebGL2, OffscreenCanvas
             in the engine thread) -> host GPU
```

## Proven natively (scripts/gpu-native-test.py, 2026-12-09)

QEMU 9.1 + virglrenderer from the `qemu-virgl` image, run on the host (same Ubuntu
24.04), `-display egl-headless`, RTX 3060:

- Android boots in 73-91 s (SwiftShader: ~120 s) and SurfaceFlinger reports
  `GLES: Mesa, virgl (NVIDIA GeForce RTX 3060/PCIe/SSE2), OpenGL ES 3.2 Mesa 24.0.8`.
- a sample app renders correctly (gradients, text) through the GPU.
- Guest changes needed (all in the repo):
  - `debug.hwui.renderer=skiagl` in GPU mode (`skiavk` aborts: no usable Vulkan).
  - `wd-fbsink` GPU path: hwcomposer hands over a libdrm `gralloc_handle` (magic
    `0x60585350`) with the dmabuf; import it on the render node, `TRANSFER_FROM_HOST`
    with **stride 0** (the kernel rejects a stride for non-blob resources), `WAIT`,
    read through the dmabuf mmap.
  - redroid's hwcomposer without its stream mode does no scanout at all.

## Browser facts

- Chrome gives WebGL2 inside a Worker with OffscreenCanvas: ANGLE on the RTX 3060,
  GLSL ES 3.00, `EXT_color_buffer_float`, `OES_draw_buffers_indexed`,
  `WEBGL_blend_func_extended`, `EXT_texture_norm16`, clip/cull distance.
- No public virglrenderer-to-WebAssembly port exists. virglrenderer 1.0.0 is in
  `.build/virgl-wasm/src` (needs an epoxy shim over Emscripten's GLES3 and stubs for
  desktop-only GL calls).

## The hard problem: instant-on

The page restores a saved VM instead of booting. QEMU refuses to migrate a guest with
virgl (host GL objects cannot be saved), and a restored guest would talk to a host that
has lost its contexts and textures. So a GPU-backed Android cannot be restored from the
current snapshot; the graphics stack (SurfaceFlinger, zygote) has to start after the
restore. How long that takes in the browser decides whether GPU mode can be the default
or only an opt-in mode (measured in `docs/07-status.md` once available).

## Browser status (2026-12-09)

- virglrenderer 1.0.0 builds for wasm (`guest/virgl-wasm/build.sh`; shim headers are
  generated from the desktop GL headers, 110 GL functions WebGL2 lacks are logging stubs).
- The engine links it (`scripts/build-wasm-android.sh`, patch `engine/patches/0010`):
  `virtio-gpu-gl-pci` works with one OffscreenCanvas WebGL2 context created in the engine
  thread. Chrome page: `?gpu=1` (serves `/engine-gpu`, cold boot, `host` GPU mode).
- Verified in Chrome: the guest kernel reports `features: +virgl`, two capsets and
  `Initialized virtio_gpu`, and userspace loads Mesa.
- Cold boot of the current image in the browser takes ~10 min (SurfaceFlinger "Boot is
  finished" at 605 s), which is what restarting the graphics stack after a restore would
  cost.
- The GPU engine runs out of heap at 2000 MB of guest RAM (1700 works); GPU mode uses 1800.
