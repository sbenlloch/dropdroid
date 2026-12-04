#!/usr/bin/env bash
# Build the engine fork (.build/qemu-wasm, QEMU 8.2 + WebDroid patches) for the
# *host* (x86-64) into .build/qemu-native. Same source as the browser engine ->
# same device models and migration format: used to produce the "instant-on"
# saved VM (scripts/wd-snapshot.py) and to validate a restore natively.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/.build/qemu-wasm"; OUT="$ROOT/.build/qemu-native"
mkdir -p "$OUT"
docker run --rm -v "$SRC":/src/qw:ro -v "$OUT":/out qemu-virgl:latest bash -lc "
  set -e; cd /out
  [ -f build.ninja ] || /src/qw/configure --target-list=aarch64-softmmu --with-coroutine=ucontext \
    --disable-werror --disable-docs --disable-tools --disable-sdl --disable-gtk --disable-vnc \
    --disable-opengl --disable-virglrenderer --disable-spice --disable-xen --disable-kvm --enable-tcg
  ninja -j\$(nproc) qemu-system-aarch64
  chown -R $(id -u):$(id -g) /out"
ls -la "$OUT/qemu-system-aarch64"
