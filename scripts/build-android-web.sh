#!/usr/bin/env bash
# Build the browser-served Android guest under .build/android-web/ (gitignored):
#   Image              our binder/netfilter guest kernel (guest/virt-kernel.Dockerfile)
#   disk/manifest.bin  + disk/c/<i>.bin.gz  -> redroid ext4 as lazy static chunks
# Served by scripts/wd-serve.py at /android/... and read by QEMU's wdchunk driver.
#
# Usage: [APK=apks/foo.apk] bash scripts/build-android-web.sh
#   APK: optionally pre-stage an app that wd-install.sh installs+launches at boot.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AND="$ROOT/.build/android"            # rrfs/ = exported redroid rootfs
WEB="$ROOT/.build/android-web"
KIMG="${KIMG:-$ROOT/.build/virt-kernel/out3/Image}"
IMG=qemu-virgl:latest                 # has mke2fs + python3
FREE_MB="${FREE_MB:-1400}"            # room for /data (dex2oat, installs)
mkdir -p "$WEB"
[ -d "$AND/rrfs" ] || { echo "missing $AND/rrfs: run scripts/redroid-native-boot.sh first"; exit 1; }
[ -f "$KIMG" ] || { echo "missing kernel $KIMG"; exit 1; }
cp "$KIMG" "$WEB/Image"
rm -f "$AND/stage.apk"; [ -n "${APK:-}" ] && cp "$APK" "$AND/stage.apk"

docker run --rm -v "$AND":/and -v "$WEB":/web -v "$ROOT/guest/redroid-overlay":/overlay:ro \
  -v "$ROOT/scripts":/scripts:ro "$IMG" bash -lc "
  set -e
  bash /scripts/apply-overlay.sh /and/rrfs
  SZ=\$(du -sm /and/rrfs | cut -f1); SZ=\$((SZ + $FREE_MB))
  rm -f /web/redroid.ext4
  mke2fs -q -t ext4 -d /and/rrfs -r 1 -N 0 -m 0 /web/redroid.ext4 \${SZ}M
  python3 /scripts/mkchunks.py /web/redroid.ext4 /web/disk
  rm -f /web/redroid.ext4
  chown -R $(id -u):$(id -g) /web"
du -sh "$WEB/disk" "$WEB/Image"
