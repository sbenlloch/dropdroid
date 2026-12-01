# 03 — The Android guest image

*Status: not yet implemented (Phase 2). This records the intended path + findings.*

## Strategy: start old, push new

Booting **modern** Android (13+) to GUI is unreliable even on native QEMU (the
[AOSP fvpbase README](https://android.googlesource.com/device/generic/goldfish/+/refs/heads/android13-release/fvpbase/README.md)
notes no released QEMU boots Android 13 to GUI due to MTE bugs). So:

1. **Phase 2 (Gate 2):** boot an **older, known-bootable arm64 Android** (Android
   10–12 GSI, or a minimal AOSP `-M virt` build). Target: interactive launcher.
2. **Phase 5 (stretch):** attempt a newer GSI toward Pixel-9-era Android, likely
   needing a dev QEMU build — may be too slow to be usable.

## Candidate images

- **AOSP GSI (arm64, `aosp_arm64`)** — Generic System Image, Apache/GPL,
  redistributable. Good first target.
- **Minimal AOSP `-M virt` build** — more control over size/boot.
- Avoid vendor images and anything bundling **GMS** (proprietary, not shippable).

## Boot parameters (starting point)

From community recipes (Linaro, Fedora, qemu-discuss), a reasonable first attempt:

```
qemu-system-aarch64 \
  -M virt -cpu cortex-a72 -smp 2 -m 2048 \
  -kernel Image -initrd ramdisk.img \
  -append "console=ttyAMA0 androidboot.hardware=ranchu ..." \
  -drive file=system.img,if=none,id=sys,format=raw \
  -device virtio-blk-device,drive=sys \
  -device virtio-gpu-pci \
  -device virtio-keyboard-device -device virtio-tablet-device \
  -netdev user,id=n0 -device virtio-net-device,netdev=n0
```

These will need adaptation for the WASM build (device model, no KVM, single
thread). `androidboot.hardware=ranchu` is commonly required; `ro.kernel.qemu=1`
is how the framework detects the emulator.

Refs: [Linaro "Run Android using QEMU"](https://linaro.atlassian.net/wiki/spaces/QEMU/pages/29464068097/Run+Android+using+QEMU) ·
[Fedora aarch64 Android-in-QEMU](https://fedoraproject.org/wiki/Architectures/AArch64/Running_Android_in_QEMU_on_aarch64)

## Image preparation & delivery (static, no server)

- Prepare/split the image into **range-fetchable chunks** served from
  `web/public/images/<profile>/`.
- Raw images are **gitignored** (large binaries); `scripts/prepare-image.sh`
  fetches/builds and chunks them.
- Guest writes go to an **IndexedDB overlay** (`web/src/engine/storage.ts`), not
  back to the static chunks — so installs persist without a backend.

## Open questions (resolve during Phase 2)

- Which exact GSI/kernel combination boots to launcher fastest in WASM-QEMU?
- virtio-gpu vs framebuffer path for display in the WASM build?
- Minimum RAM that still boots given the 32-bit WASM memory model?
- How to pin a reproducible image build in `scripts/` without committing blobs.
