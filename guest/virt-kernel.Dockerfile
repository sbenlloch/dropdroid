# Build a mainline arm64 Linux for QEMU '-M virt' with virtio-gpu + fbcon,
# so we get a graphical framebuffer console to prove the SDL->canvas path.
FROM ubuntu:24.04 AS kbuild
ARG KVER=6.6.63
RUN apt-get update && apt-get install -y crossbuild-essential-arm64 bc bison flex libssl-dev make wget xz-utils kmod
WORKDIR /work
RUN wget -q https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-${KVER}.tar.xz && tar xf linux-${KVER}.tar.xz
WORKDIR /work/linux-${KVER}
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- defconfig
# Enable framebuffer console + virtio-gpu as built-in
RUN ./scripts/config \
    --enable DRM --enable DRM_VIRTIO_GPU --enable DRM_FBDEV_EMULATION \
    --enable FB --enable FRAMEBUFFER_CONSOLE --enable FRAMEBUFFER_CONSOLE_DETECT_PRIMARY \
    --enable VIRTIO --enable VIRTIO_PCI --enable VIRTIO_MMIO --enable VIRTIO_BLK \
    --enable VIRTIO_INPUT --enable INPUT_EVDEV --enable INPUT --enable VT \
    --enable VT_CONSOLE --enable LOGO
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- olddefconfig
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- -j$(nproc) Image
RUN mkdir /out && cp arch/arm64/boot/Image /out/Image
FROM scratch
COPY --from=kbuild /out/Image /Image
