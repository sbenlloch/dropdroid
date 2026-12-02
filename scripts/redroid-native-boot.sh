#!/usr/bin/env bash
# redroid-native-boot.sh — attempt to bring up redroid's Android userspace on our
# Android-capable ARM64 guest kernel, under NATIVE qemu (TCG), to see how far
# Android init gets before investing in the WASM path. See docs/03-android-image.md.
#
# Strategy (no host sudo; all inside the `wd-android` Docker container, as root):
#   1. docker export the redroid arm64 image rootfs.
#   2. build an ext4 image from it WITHOUT mounting (mke2fs -d — unprivileged).
#   3. boot it with our binder-enabled kernel, androidboot.* on the kernel cmdline
#      (redroid's init reads /proc/cmdline), serial captured to a log.
#
# Usage:  bash scripts/redroid-native-boot.sh [IMAGE_TAG]
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAG="${1:-redroid/redroid:12.0.0_64only-latest}"
AND="$ROOT/.build/android"
KIMG="$ROOT/.build/virt-kernel/out2/Image"
mkdir -p "$AND"

[ -f "$KIMG" ] || { echo "Android-capable kernel missing: $KIMG (build guest/virt-kernel.Dockerfile)"; exit 1; }
cp "$KIMG" "$AND/Image.android"

echo "== export redroid rootfs ($TAG) =="
CID="$(docker create --platform linux/arm64 "$TAG")"
docker export "$CID" -o "$AND/redroid.tar"
docker rm "$CID" >/dev/null
ls -lh "$AND/redroid.tar"

echo "== build ext4 from rootfs (unprivileged, mke2fs -d) inside wd-android =="
docker exec wd-android bash -lc '
  set -e
  apt-get install -y -qq e2fsprogs >/dev/null 2>&1 || true
  rm -rf /and/rrfs && mkdir -p /and/rrfs
  tar -xf /and/redroid.tar -C /and/rrfs
  # a tiny prelude: redroid expects /data writable and binderfs; its own init
  # mounts most things, but ensure the mountpoints exist.
  mkdir -p /and/rrfs/data /and/rrfs/dev/binderfs /and/rrfs/proc /and/rrfs/sys
  SZ=$(du -sm /and/rrfs | cut -f1); SZ=$((SZ + 1200))
  echo "rootfs ${SZ}MB-ish ext4"
  rm -f /and/redroid.ext4
  mke2fs -q -t ext4 -d /and/rrfs -r 1 -N 0 -m 0 /and/redroid.ext4 ${SZ}M
  ls -lh /and/redroid.ext4
'

BOOT_SECS="${BOOT_SECS:-200}"
echo "== native TCG boot: launch Android init, capture serial (${BOOT_SECS}s) =="
docker exec wd-android bash -lc "
  timeout ${BOOT_SECS} qemu-system-aarch64 -M virt -cpu cortex-a57 -m 4096M -smp 4 -accel tcg \
    -kernel /and/Image.android \
    -drive file=/and/redroid.ext4,format=raw,if=virtio \
    -append 'console=ttyAMA0 root=/dev/vda rw init=/init androidboot.hardware=redroid androidboot.redroid_width=720 androidboot.redroid_height=1280 androidboot.redroid_dpi=320 androidboot.use_memfd=1 androidboot.selinux=permissive androidboot.redroid_gpu_mode=guest' \
    -display none -nic none -serial file:/and/redroid-boot.log >/dev/null 2>&1 || true"
echo "== serial highlights =="
grep -iE "zygote|surfaceflinger|hwcomposer|bootanim|boot_completed|Boot is finished|sys.boot|gralloc|swiftshader|VSYNC|dvr|panic|SELinux" "$AND/redroid-boot.log" 2>/dev/null | tail -50
echo "--- tail ---"; tail -12 "$AND/redroid-boot.log" 2>/dev/null
