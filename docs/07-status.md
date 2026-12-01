# 07 — Build status & milestones

## ✅ Gate 1 — PASSED (2026-12-01)

**A real AArch64 Linux boots and is interactive, 100% client-side in the browser.**

- Engine: `qemu-system-aarch64` compiled to WebAssembly from our fork of
  `ktock/qemu-wasm` (63 MB `.wasm`), running in Chrome.
- Guest: Raspberry Pi arm64 Linux kernel **6.1.21-v8** + busybox rootfs, booted
  via `-M raspi3ap -nographic` over a serial console (xterm-pty), guest ~25 MB
  preloaded with emscripten `file_packager`.
- Proof (typed into the in-browser shell):
  ```
  ~ # uname -a
  Linux (none) 6.1.21-v8 #1 SMP PREEMPT ... aarch64 GNU/Linux
  ~ # cat /proc/cpuinfo | head -3
  processor : 0
  BogoMIPS  : 125.00
  Features  : fp asimd evtstrm aes pmull sha1 sha2 crc32 cpuid
  ```
- Cross-origin isolation (COOP/COEP) works → `SharedArrayBuffer` available;
  keyboard input reaches the guest; the shell echoes and runs commands.
- Screenshot: [`images/gate1-aarch64-boot.jpg`](images/gate1-aarch64-boot.jpg)

### What this proves
The AArch64 TCG→Wasm engine runs in-browser at usable speed for a console Linux.
This is the foundation; it does **not** yet include graphics or Android.

### How to reproduce
Prereqs: Docker **with buildx** (see `scripts/build-wasm.sh` header).
```bash
# 1. clone the engine fork into .build/qemu-wasm, then:
bash scripts/build-wasm.sh                 # builds qemu-system-aarch64 (.wasm)
# 2. build the raspi3ap guest pack:
docker buildx build --output=type=local,dest=.build/pack \
  .build/qemu-wasm/examples/raspi3ap/image/
# 3. package guest + serve with COOP/COEP (see .build/test-js/), open :8088
```
(Artifacts — the `.wasm`, `.data`, guest images — are large and git-ignored.)

### Notes / quirks
- `mmc1: Timeout waiting for hardware interrupt` in the log is the emulated SD
  controller polling; harmless, does not block the shell.
- Build gotchas fixed along the way:
  - BuildKit (`docker buildx`) is required (heredocs / `COPY --link`).
  - Upstream Dockerfile pulled zlib from `zlib.net`, which 404s old versions →
    patched to GitHub (`engine/patches/0001-dockerfile-zlib-mirror.patch`).
  - The QEMU source must be mounted **read-write** so meson can fetch the `dtc`
    (and other) wrap subprojects at configure time.

## ⏭ Next — Gate 2 (the crux)

Boot a real **ARM Android** to an interactive launcher in-browser. Requires
moving from `-M raspi3ap -nographic` (serial) to `-M virt` + **virtio-gpu**
(graphical framebuffer → canvas) + virtio-input, and an arm64 Android image
(start with Android 10–12 GSI). See `docs/03-android-image.md`.
