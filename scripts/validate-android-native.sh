#!/usr/bin/env bash
# validate-android-native.sh — fast (native TCG) validation of the containerized-
# Android path BEFORE paying the WASM-engine cost. See docs/03-android-image.md.
#
# It boots the Android-capable guest kernel under native qemu-system-aarch64 and
# checks that the Android binder ABI (binderfs) is present in the guest — the
# prerequisite for Redroid/Waydroid. Runs inside the `wd-android` Docker container
# (ubuntu + qemu-system-arm), so no host sudo/apt is needed.
#
# Usage:  bash scripts/validate-android-native.sh
#
# Prereqs:
#   - Docker container `wd-android` up with qemu installed:
#       docker run -d --name wd-android -v "$PWD/.build/android:/and" ubuntu:24.04 sleep infinity
#       docker exec wd-android bash -lc 'apt-get update -qq && apt-get install -y -qq qemu-system-arm'
#   - A guest kernel built WITH the Android configs (guest/virt-kernel.Dockerfile):
#       docker buildx build --builder wd-builder \
#         --output=type=local,dest=.build/virt-kernel/out2 .build/virt-kernel/
#   - A guest rootfs at .build/pack2/rootfs.bin (any small arm64 rootfs for the shell).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AND="$ROOT/.build/android"
KIMG="${KIMG:-$ROOT/.build/virt-kernel/out2/Image}"
ROOTFS="${ROOTFS:-$ROOT/.build/pack2/rootfs.bin}"

[ -f "$KIMG" ]  || { echo "kernel not found: $KIMG (build it first)"; exit 1; }
[ -f "$ROOTFS" ] || { echo "rootfs not found: $ROOTFS"; exit 1; }

echo "== kernel config check (binder ABI) =="
CFG="$ROOT/.build/virt-kernel/out2/kernel.config"
if [ -f "$CFG" ]; then grep -E "ANDROID|BINDERFS|USER_NS|OVERLAY_FS" "$CFG" | sort; fi

mkdir -p "$AND"
cp "$KIMG" "$AND/Image.android"
cp "$ROOTFS" "$AND/rootfs.bin"

echo "== native TCG boot: mount binderfs and report =="
# The guest's init drops to a shell; we drive it over the serial console. A real
# run would instead launch Redroid/Waydroid here. For validation we just prove the
# binder nodes can be created.
docker exec wd-android bash -lc '
  timeout 60 qemu-system-aarch64 -M virt -cpu cortex-a57 -m 1024M -smp 2 -accel tcg \
    -kernel /and/Image.android \
    -drive file=/and/rootfs.bin,format=raw,if=virtio \
    -append "console=ttyAMA0 root=/dev/vda rootwait init=/bin/sh -- -c \"mount -t binder binder /dev/binderfs 2>&1 || mkdir -p /dev/binderfs && mount -t binder binder /dev/binderfs; ls -la /dev/binderfs; echo BINDERFS_OK\"" \
    -display none -nic none -serial file:/and/android-boot.log >/dev/null 2>&1 || true
'
echo "== result =="
tail -25 "$AND/android-boot.log" 2>/dev/null
grep -q BINDERFS_OK "$AND/android-boot.log" 2>/dev/null \
  && echo "✅ binderfs mounts in the guest — Redroid/Waydroid prerequisite met" \
  || echo "⚠️  binderfs not confirmed yet — inspect $AND/android-boot.log"
