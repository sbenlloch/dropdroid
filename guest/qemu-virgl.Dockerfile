# Build qemu-system-aarch64 WITH virglrenderer + OpenGL/EGL, plus software mesa
# (llvmpipe) at runtime, so the guest virtio-gpu gets a real GLES context —
# needed for Android's SurfaceFlinger/hwcomposer. See docs/07-status.md.
FROM ubuntu:24.04
ARG QV=9.1.0
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y \
    build-essential ninja-build meson pkg-config python3 python3-venv flex bison wget xz-utils ca-certificates git \
    libglib2.0-dev libpixman-1-dev zlib1g-dev libslirp-dev \
    libvirglrenderer-dev libepoxy-dev libegl-dev libgbm-dev libdrm-dev libgles2-mesa-dev \
    libaio-dev libcap-ng-dev \
    libgl1-mesa-dri libegl-mesa0 libglapi-mesa libgbm1 mesa-utils e2fsprogs \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN wget -q https://download.qemu.org/qemu-${QV}.tar.xz && tar xf qemu-${QV}.tar.xz
WORKDIR /src/qemu-${QV}
RUN ./configure --target-list=aarch64-softmmu --enable-virglrenderer --enable-opengl \
    --disable-docs --disable-werror --disable-tools
RUN ninja -C build qemu-system-aarch64
RUN ldd build/qemu-system-aarch64 | grep -iE "virgl|epoxy|EGL|gbm" && echo "VIRGL-LINKED-OK"
