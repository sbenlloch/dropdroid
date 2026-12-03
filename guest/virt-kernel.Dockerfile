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
# Android userspace needs (found by booting redroid, see docs/07-status.md):
#  - <=2 GB guests (the browser) thrash and freeze without swap -> zram (+ LZ4)
#  - vold aborts without /sys/fs/fuse/connections      -> FUSE_FS
#  - netd exits: "iptables ... unable to initialize table 'filter'" -> legacy
#    iptables + the xt matches netd programs (built-in: Android loads no modules)
#  - lmkd wants PSI; netd/bpfloader want cgroup-BPF
RUN ./scripts/config \
    --enable FUSE_FS --enable PSI --enable BPF_SYSCALL --enable CGROUP_BPF --enable BPF_JIT \
    --enable NETFILTER --enable NETFILTER_ADVANCED --enable NETFILTER_XTABLES \
    --enable NF_CONNTRACK --enable NF_NAT \
    --enable IP_NF_IPTABLES --enable IP_NF_FILTER --enable IP_NF_MANGLE --enable IP_NF_RAW \
    --enable IP_NF_NAT --enable IP_NF_TARGET_MASQUERADE --enable IP_NF_TARGET_REJECT \
    --enable IP6_NF_IPTABLES --enable IP6_NF_FILTER --enable IP6_NF_MANGLE --enable IP6_NF_RAW \
    --enable IP6_NF_TARGET_REJECT --enable IP6_NF_NAT \
    --enable NETFILTER_XT_MATCH_BPF --enable NETFILTER_XT_MATCH_OWNER --enable NETFILTER_XT_MATCH_COMMENT \
    --enable NETFILTER_XT_MATCH_CONNTRACK --enable NETFILTER_XT_MATCH_STATE --enable NETFILTER_XT_MATCH_MARK \
    --enable NETFILTER_XT_MATCH_CONNMARK --enable NETFILTER_XT_MATCH_PKTTYPE --enable NETFILTER_XT_MATCH_U32 \
    --enable NETFILTER_XT_MATCH_LENGTH --enable NETFILTER_XT_MATCH_POLICY --enable NETFILTER_XT_MATCH_SOCKET \
    --enable NETFILTER_XT_MATCH_LIMIT --enable NETFILTER_XT_MATCH_MULTIPORT --enable NETFILTER_XT_MATCH_IPRANGE \
    --enable NETFILTER_XT_MATCH_HASHLIMIT --enable NETFILTER_XT_MATCH_STATISTIC --enable NETFILTER_XT_MATCH_QUOTA \
    --enable NETFILTER_XT_MATCH_HELPER --enable NETFILTER_XT_MATCH_MAC --enable NETFILTER_XT_MATCH_TIME \
    --enable NETFILTER_XT_TARGET_MARK --enable NETFILTER_XT_TARGET_CONNMARK --enable NETFILTER_XT_TARGET_CT \
    --enable NETFILTER_XT_TARGET_NFLOG --enable NETFILTER_XT_TARGET_IDLETIMER --enable NETFILTER_XT_TARGET_TCPMSS \
    --enable NETFILTER_XT_TARGET_CLASSIFY --enable NETFILTER_XT_TARGET_TRACE \
    --enable NETFILTER_NETLINK_LOG --enable NETFILTER_NETLINK_QUEUE \
    --enable SWAP --enable ZRAM --enable ZSMALLOC --enable CRYPTO_LZ4 --enable CRYPTO_LZO \
    --enable ZRAM_DEF_COMP_LZ4
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- olddefconfig
# defconfig leaves most netfilter as =m; Android loads no modules -> force built-in.
RUN sed -i -E 's/^(CONFIG_(NETFILTER|NF_|NFT_|IP_NF|IP6_NF|IP_SET|IP_VS|FUSE)[A-Z0-9_]*)=m$/\1=y/' .config \
 && make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- olddefconfig
# Fail the build loudly if the Android/container symbols did not stick.
RUN set -e; for s in CONFIG_ANDROID_BINDER_IPC CONFIG_ANDROID_BINDERFS CONFIG_USER_NS CONFIG_OVERLAY_FS \
      CONFIG_FUSE_FS CONFIG_IP_NF_IPTABLES CONFIG_IP_NF_FILTER CONFIG_IP6_NF_FILTER CONFIG_NETFILTER_XT_MATCH_BPF CONFIG_PSI CONFIG_ZRAM; do \
      grep -q "^$s=y" .config || { echo "MISSING $s"; exit 1; }; done; \
    echo "android-container configs OK:"; grep -E "ANDROID|BINDERFS|USER_NS|OVERLAY_FS" .config | sort
RUN make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- -j$(nproc) Image
RUN mkdir /out && cp arch/arm64/boot/Image /out/Image && cp .config /out/kernel.config
FROM scratch
COPY --from=kbuild /out/Image /Image
COPY --from=kbuild /out/kernel.config /kernel.config
