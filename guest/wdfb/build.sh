#!/usr/bin/env bash
# Build libwdfb.so for redroid (arm64 bionic) with a stock aarch64 GCC, linking
# against redroid's own libc/libdl/liblog from the exported rootfs.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="$ROOT/guest/redroid-overlay/vendor/lib64"; mkdir -p "$OUT"
docker run --rm -v "$ROOT":/w -w /w ubuntu:24.04 bash -lc '
  set -e
  command -v aarch64-linux-gnu-gcc >/dev/null || { apt-get update -qq && apt-get install -y -qq gcc-aarch64-linux-gnu linux-libc-dev-arm64-cross >/dev/null; }
  mkdir -p /tmp/blib && B=.build/android/rrfs/system/apex/com.android.runtime/lib64/bionic; cp $B/libc.so $B/libdl.so .build/android/rrfs/system/lib64/liblog.so /tmp/blib/
  aarch64-linux-gnu-gcc -O2 -fPIC -shared -nostdlib -fno-stack-protector -U_FORTIFY_SOURCE \
    -isystem /usr/aarch64-linux-gnu/include -Wall \
    -Wl,--hash-style=both -Wl,-z,max-page-size=4096 -Wl,-soname,libwdfb.so \
    -o guest/redroid-overlay/vendor/lib64/libwdfb.so guest/wdfb/wdfb.c \
    -L/tmp/blib -lc -ldl -llog
  aarch64-linux-gnu-readelf -d guest/redroid-overlay/vendor/lib64/libwdfb.so | grep -E "NEEDED|SONAME"
  aarch64-linux-gnu-nm -D guest/redroid-overlay/vendor/lib64/libwdfb.so | grep -E " T | U "'

# wd-fbsink: static (glibc) so it needs nothing from bionic
docker run --rm -v "$ROOT":/w -w /w ubuntu:24.04 bash -lc '
  set -e
  command -v aarch64-linux-gnu-gcc >/dev/null || { apt-get update -qq && apt-get install -y -qq gcc-aarch64-linux-gnu linux-libc-dev-arm64-cross >/dev/null; }
  aarch64-linux-gnu-gcc -O2 -static -Wall -o guest/redroid-overlay/vendor/bin/wd-fbsink guest/wdfb/wd-fbsink.c
  aarch64-linux-gnu-strip guest/redroid-overlay/vendor/bin/wd-fbsink
  aarch64-linux-gnu-gcc -O2 -static -Wall -o guest/redroid-overlay/vendor/bin/wd-watch guest/wdfb/wd-watch.c
  aarch64-linux-gnu-strip guest/redroid-overlay/vendor/bin/wd-watch
  ls -la guest/redroid-overlay/vendor/bin/wd-fbsink guest/redroid-overlay/vendor/bin/wd-watch'
