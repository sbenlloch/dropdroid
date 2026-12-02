# 03 — The Android guest (corrected architecture)

*Status: architecture decided and kernel prepared (2026-12-01). Not yet booting
Android — this is the make-or-break frontier. Read this before touching Android.*

## ⚠️ The big correction: GSI / ranchu does NOT run on our engine

Our engine is **upstream `qemu-system-aarch64` on the `-M virt` board** (compiled
to WASM). The obvious idea — "boot an Android arm64 **GSI** / emulator system
image" — **does not work on this engine**, and no amount of boot-arg tweaking
fixes it:

- Google's Android **emulator system images** need the **`ranchu`/goldfish**
  virtual devices that exist **only in Google's QEMU fork**, not upstream QEMU.
  On upstream `virt` there is no goldfish pipe → **no display, no GPU, no sensors**.
- **Cuttlefish** images (`aosp_cf_arm64`) boot their kernel but then **hang**
  waiting for a dozen Linux-only host daemons (`secure_env`, `config_server`,
  logcat/tombstone receivers over vsock) that plain QEMU doesn't provide.
- Even where an Android userspace *can* run under emulation, it assumes
  **hardware acceleration** (KVM on ARM hosts, HVF on Apple Silicon). Under
  **TCG** (which is all WASM has) a full Android "takes minutes to boot and is
  unusable" — and WASM-TCG is slower still.

Source: a tested community toolkit's own compatibility matrix,
[`Ccccccccvvm/qemu-android-arm64`](https://github.com/Ccccccccvvm/qemu-android-arm64/blob/main/start-android.sh)
(README "Which engine should I use?" + "Things that do not work"). This matches
the [AOSP fvpbase note](https://android.googlesource.com/device/generic/goldfish/+/refs/heads/android13-release/fvpbase/README.md)
that released QEMU won't boot modern Android to GUI.

**Consequence:** the earlier plan's "boot a GSI with `androidboot.hardware=ranchu`"
is a dead end for this engine. The boot params previously sketched here are kept
only as a historical note at the bottom.

## ✅ The viable architecture: Android **in a container** on a Linux guest

What upstream `virt` *does* run well is a plain **ARM64 Linux** guest — which we
already boot, graphically and interactively (Gate 2). The realistic way to run a
real Android **on that** is **containerized Android** sharing the guest's kernel:

```
 our engine (qemu-system-aarch64.wasm, -M virt)
   └─ ARM64 Linux guest  (our kernel + a small userspace)
        └─ Redroid / Waydroid  = Android (LineageOS-based) in a privileged container
             • ARM64 Android userspace runs NATIVELY on the ARM64 guest kernel
             • no second-level CPU emulation, no ranchu, no GSI
             • ARM .so libs run directly (the whole point of going ARM-native)
```

- **Redroid** (`remote-android`): Android packaged as an OCI/Docker image; runs as
  a privileged container, headless, usually reached by adb + a video stream.
- **Waydroid**: LineageOS in an LXC container that renders to a **Wayland**
  compositor — closer to "a screen you can show."

Either way, **Android shares the guest Linux kernel**, so that kernel must expose
the **Android binder ABI**. This is the same class of change we already made for
`VIRTIO_INPUT`.

### Guest-kernel requirements (now built in)

Per the official [redroid-doc deploy guide](https://github.com/remote-android/redroid-doc/blob/master/deploy/centos.md)
and [redroid system requirements](https://deepwiki.com/remote-android/redroid-doc/2.1-system-requirements),
the host (= our guest) kernel needs:

| Config | Why |
|---|---|
| `CONFIG_ANDROID_BINDER_IPC`, `CONFIG_ANDROID_BINDERFS` | Binder IPC — Android's core IPC; without it `servicemanager`/`zygote` can't start |
| `ANDROID_BINDER_DEVICES="binder,hwbinder,vndbinder"` | the three binder nodes Android opens |
| memfd (mainline ≥5.18 dropped **ashmem**) → `androidboot.use_memfd=true` | shared memory for SurfaceFlinger/gralloc |
| `DMA_SHARED_BUFFER`, `DMABUF_HEAPS` | graphics buffers |
| namespaces + cgroups (`USER_NS`, `PID_NS`, `NET_NS`, `CGROUPS`, …) | the container itself |
| `OVERLAY_FS`, `SQUASHFS` | container/image filesystems |

These are enabled (with a build-time assertion) in
[`guest/virt-kernel.Dockerfile`](../guest/virt-kernel.Dockerfile). Verify a build:
```bash
grep -E "ANDROID|BINDERFS|USER_NS|OVERLAY_FS" .build/virt-kernel/out2/kernel.config
```

### Remaining work (the honest, large part)

1. **Guest userspace**: a minimal ARM64 rootfs with a container runtime (or a
   direct Redroid-rootfs launch via its `init`), plus the mounts Redroid expects
   (`/dev/binder*`, binderfs, cgroupfs, dmabuf heaps).
2. **The Android rootfs**: an **arm64** Redroid image (e.g. `redroid/redroid:11.0.0`
   / newer, arm64 variant) or a Waydroid LineageOS arm64 system — ~1–2 GB,
   delivered as static range-fetched chunks (no server), writes to the IndexedDB
   overlay (`web/src/engine/storage.ts`).
3. **Display path**: Redroid is headless (adb/scrcpy video); Waydroid needs a
   Wayland compositor. To reach our `<canvas>` we either (a) run Waydroid under a
   tiny compositor (e.g. `cage`) that paints to the guest framebuffer our `wasmfb`
   backend already mirrors, or (b) decode a scrcpy-style stream in JS. **(a) reuses
   the proven Gate-2 display path and is the plan.**
4. **Input**: already wired (virtio-tablet → absolute touch, virtio-keyboard).
5. **Speed**: this is the real risk. Full Android userspace under **TCG-in-WASM**
   may boot in many minutes and be laggy. Mitigations: lean image, boot
   snapshot/restore, and keeping Android containerized (no nested CPU emulation)
   — which is the whole reason this architecture beats a GSI.

**Make-or-break milestone:** Redroid/Waydroid reaching its launcher inside the
Linux guest, first on **native TCG** (fast to iterate — see the `wd-android`
Docker validation flow in `docs/07`), then in the WASM engine.

## APK drag-and-drop (unchanged plan, Phase 3)

Once Android runs in the container, the dropped APK is written into the guest
(virtio-9p/-blk shared region) and installed with `pm install` / `adb install`
driven over a virtio channel — exactly the UX already stubbed in the product
(`web/src/engine/qemu.ts::installApk` currently returns "needs Android guest").

## Image delivery (static, no server) — unchanged

- Split the Android rootfs into **range-fetchable chunks** under
  `web/public/images/<profile>/`; raw images are git-ignored.
- Guest writes → **IndexedDB overlay**, never back to the static chunks.

---

### Historical note (do not use): the GSI/ranchu attempt

The original sketch below is retained only to explain why it was abandoned (see
the correction above): `-append "... androidboot.hardware=ranchu"` with a GSI
`system.img` + emulator kernel. It cannot work on upstream `virt` because the
goldfish/ranchu devices live only in Google's QEMU fork.
