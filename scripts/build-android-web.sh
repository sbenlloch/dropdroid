#!/usr/bin/env bash
# Build the browser-served Android guest under .build/android-web/ (gitignored):
#   disk.json          {"id": ...} -> the current build (fetched with no-cache)
#   disk-<id>/Image    our binder/netfilter guest kernel (guest/virt-kernel.Dockerfile)
#   disk-<id>/manifest.bin + c/<i>.bin.gz -> redroid ext4 as lazy static chunks
#   disk-<id>/state/manifest.bin + c/...  -> saved running VM ("instant-on", SNAPSHOT=1)
#   "fb": "rgba"       wd-fbsink ships raw RGBA rows (the page swizzles on the GPU)
#   "data": true       the saved VM has the raw virtio-serial port webdroid.data (fast uploads)
# Builds are immutable and versioned, so chunks can be cached forever (two kept).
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
ID="$(date -u +%Y%m%d%H%M%S)"           # build id -> /android/disk-<id>/ (cache-safe)
D="disk-$ID"
rm -f "$AND/stage.apk"; [ -n "${APK:-}" ] && cp "$APK" "$AND/stage.apk"

# PREBOOT=1 (default): boot the image once natively before chunking it, so the
# browser starts from a *second* boot: package scan, dexopt, first-boot setup and
# the staged APK install are already done (wd-install.sh powers off when finished).
PREBOOT="${PREBOOT:-1}"
# SNAPSHOT=1 (default): then boot it again with *our* QEMU fork built natively
# (.build/qemu-native = same source as the wasm engine) and the browser's exact
# machine/devices, and save the running VM once the app is up. The page restores
# that state (-incoming file:wdstate:...) instead of booting. The disk is chunked
# *after* the snapshot, so RAM and disk match. Valid for one geometry (SNAP_W/H/DPI).
SNAPSHOT="${SNAPSHOT:-1}"; SNAP_W="${SNAP_W:-540}"; SNAP_H="${SNAP_H:-1212}"; SNAP_DPI="${SNAP_DPI:-211}"
QN="$ROOT/.build/qemu-native"
if [ "$SNAPSHOT" = 1 ] && [ ! -x "$QN/qemu-system-aarch64" ]; then
  echo "SNAPSHOT=1 needs the native build of the engine fork: bash scripts/build-native-engine.sh"; exit 1
fi
docker run --rm -v "$AND":/and -v "$WEB":/web -v "$ROOT/guest/redroid-overlay":/overlay:ro \
  -v "$ROOT/scripts":/scripts:ro -v "$(dirname "$KIMG")":/kimg:ro -v "$QN":/qn:ro "$IMG" bash -lc "
  set -e
  bash /scripts/apply-overlay.sh /and/rrfs
  SZ=\$(du -sm /and/rrfs | cut -f1); SZ=\$((SZ + $FREE_MB))
  rm -f /web/redroid.ext4
  mke2fs -q -t ext4 -d /and/rrfs -r 1 -N 0 -m 0 /web/redroid.ext4 \${SZ}M
  if [ '$PREBOOT' = 1 ]; then
    echo '== preboot (native TCG, same geometry/cmdline as the browser) =='
    timeout 1200 /src/qemu-9.1.0/build/qemu-system-aarch64 -M virt -cpu cortex-a57 -m 2000M -smp 4 -accel tcg \
      -kernel /kimg/$(basename "$KIMG") -drive file=/web/redroid.ext4,format=raw,if=virtio \
      -device virtio-gpu-pci,xres=$SNAP_W,yres=$SNAP_H -display none -nic none -no-reboot \
      -device virtio-keyboard-pci -device virtio-tablet-pci \
      -serial file:/web/preboot.log \
      -append 'console=ttyAMA0 root=/dev/vda rw init=/init printk.devkmsg=on vt.global_cursor_default=0 -- androidboot.hardware=redroid androidboot.redroid_width=$SNAP_W androidboot.redroid_height=$SNAP_H androidboot.redroid_dpi=$SNAP_DPI androidboot.use_redroid_stream=1 androidboot.use_memfd=1 androidboot.selinux=permissive androidboot.redroid_gpu_mode=guest androidboot.webdroid_debug=1 androidboot.webdroid_preboot=1' || true
    grep -a 'webdroid:' /web/preboot.log | cut -c1-160
    grep -aq 'preboot complete' /web/preboot.log || { echo 'PREBOOT FAILED (see .build/android-web/preboot.log)'; exit 1; }
    e2fsck -fy /web/redroid.ext4 >/dev/null 2>&1 || true
  fi
  if [ '$SNAPSHOT' = 1 ]; then
    echo '== snapshot (native build of the engine fork, browser machine/devices) =='
    rm -f /web/state.bin
    python3 /scripts/wd-snapshot.py /qn/qemu-system-aarch64 /kimg/$(basename "$KIMG") \
      /web/redroid.ext4 /web/state.bin /web/snapshot.log $SNAP_W $SNAP_H $SNAP_DPI --timeout 1200
  fi
  python3 /scripts/mkchunks.py /web/redroid.ext4 /web/$D   # (re)creates /web/$D
  if [ -f /web/state.bin ]; then
    python3 /scripts/mkchunks.py /web/state.bin /web/$D/state
    rm -f /web/state.bin
  fi
  rm -f /web/redroid.ext4
  chown -R $(id -u):$(id -g) /web"
cp "$KIMG" "$WEB/$D/Image"
if [ -f "$WEB/$D/state/manifest.bin" ]; then
  echo "{\"id\": \"$ID\", \"fb\": \"rgba\", \"data\": true, \"state\": {\"w\": $SNAP_W, \"h\": $SNAP_H, \"dpi\": $SNAP_DPI}}" > "$WEB/disk.json"
else
  echo "{\"id\": \"$ID\", \"fb\": \"rgba\"}" > "$WEB/disk.json"   # switch the site to the new build
fi
# keep only the newest two builds
ls -1d "$WEB"/disk-* | sort | head -n -2 | xargs -r rm -rf
rm -rf "$WEB/disk" "$WEB/Image"                   # pre-versioning layout
du -sh "$WEB/$D"; cat "$WEB/disk.json"
