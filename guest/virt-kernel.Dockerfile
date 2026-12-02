# Build a mainline arm64 Linux for QEMU '-M virt' with:
#  - virtio-gpu + fbcon + virtio-input (Gate 2: framebuffer->canvas + input), and
#  - the Android container ABI (binder/binderfs) so the guest can HOST Android as
#    a Redroid/Waydroid container. GSI/ranchu images do NOT run on upstream `virt`
#    (no goldfish devices); the viable path is Android-in-a-container on this Linux
#    guest, which needs binder in THIS (host) kernel. See docs/03-android-image.md.
#    Mainline >=5.18 dropped ashmem -> use memfd (androidboot.use_memfd=true).
FROM ubuntu:24.04 AS kbuild
ARG KVER=6.6.63
RUN apt-get update && apt-get install -y crossbuild-essential-arm64 bc bison flex libssl-dev make wget xz-utils kmod
WORKDIR /work
RUN wget -q https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-${KVER}.tar.xz && tar xf linux-${KVER}.tar.xz
WORKDIR /work/linux-${KVER}
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- defconfig
# Framebuffer console + virtio-gpu + virtio-input (built-in)
RUN ./scripts/config \
    --enable DRM --enable DRM_VIRTIO_GPU --enable DRM_FBDEV_EMULATION \
    --enable FB --enable FRAMEBUFFER_CONSOLE --enable FRAMEBUFFER_CONSOLE_DETECT_PRIMARY \
    --enable VIRTIO --enable VIRTIO_PCI --enable VIRTIO_MMIO --enable VIRTIO_BLK \
    --enable VIRTIO_INPUT --enable INPUT_EVDEV --enable INPUT --enable VT \
    --enable VT_CONSOLE --enable LOGO
# Android container ABI (host side) for Redroid/Waydroid + cgroups/namespaces
RUN ./scripts/config \
    --enable ANDROID --enable ANDROID_BINDER_IPC --enable ANDROID_BINDERFS \
    --set-str ANDROID_BINDER_DEVICES "binder,hwbinder,vndbinder" \
    --enable ASHMEM \
    --enable DMA_SHARED_BUFFER --enable DMABUF_HEAPS --enable DMABUF_HEAPS_SYSTEM \
    --enable MEMFD_CREATE \
    --enable NAMESPACES --enable PID_NS --enable NET_NS --enable USER_NS --enable IPC_NS --enable UTS_NS \
    --enable CGROUPS --enable CGROUP_PIDS --enable CGROUP_DEVICE --enable MEMCG --enable BLK_CGROUP \
    --enable OVERLAY_FS --enable SQUASHFS --enable SQUASHFS_XZ \
    --enable BRIDGE --enable VETH --enable IPV6 \
    --enable TMPFS --enable TMPFS_POSIX_ACL
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- olddefconfig
# Fail the build loudly if the Android/container symbols did not stick.
RUN set -e; for s in CONFIG_ANDROID_BINDER_IPC CONFIG_ANDROID_BINDERFS CONFIG_USER_NS CONFIG_OVERLAY_FS; do \
      grep -q "^$s=y" .config || { echo "MISSING $s"; exit 1; }; done; \
    echo "android-container configs OK:"; grep -E "ANDROID|BINDERFS|USER_NS|OVERLAY_FS" .config | sort
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- -j$(nproc) Image
RUN mkdir /out && cp arch/arm64/boot/Image /out/Image && cp .config /out/kernel.config
FROM scratch
COPY --from=kbuild /out/Image /Image
COPY --from=kbuild /out/kernel.config /kernel.config
