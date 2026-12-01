#!/usr/bin/env bash
# Build qemu-system-aarch64 compiled to WebAssembly, from the ktock/qemu-wasm
# tree, and stage the artifacts for the frontend.
#
# Requires: Docker WITH BuildKit (docker buildx). The engine Dockerfile uses
# BuildKit-only features (syntax=docker/dockerfile:1.5, RUN <<EOF heredocs,
# COPY --link), so the legacy builder will NOT work. Install buildx first:
#   mkdir -p ~/.docker/cli-plugins
#   curl -sL -o ~/.docker/cli-plugins/docker-buildx \
#     https://github.com/docker/buildx/releases/latest/download/buildx-<ver>.linux-amd64
#   chmod +x ~/.docker/cli-plugins/docker-buildx
#   docker buildx create --use --name wd-builder
#
# See docs/02-engine-build.md.
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_DIR="${BUILD_DIR:-$HERE/.build}"
QEMU_SRC="${QEMU_SRC:-$BUILD_DIR/qemu-wasm}"   # checkout of ktock/qemu-wasm (fork)
BUILDER="${BUILDER:-wd-builder}"
TARGET="aarch64-softmmu"
OUT="$HERE/web/public/engine"

EXTRA_CFLAGS="-O3 -g -Wno-error=unused-command-line-argument -matomics -mbulk-memory \
-DNDEBUG -DG_DISABLE_ASSERT -D_GNU_SOURCE -sASYNCIFY=1 -pthread -sPROXY_TO_PTHREAD=1 \
-sFORCE_FILESYSTEM -sALLOW_TABLE_GROWTH -sTOTAL_MEMORY=2300MB -sWASM_BIGINT \
-sMALLOC=mimalloc --js-library=/build/node_modules/xterm-pty/emscripten-pty.js \
-sEXPORT_ES6=1 -sASYNCIFY_IMPORTS=ffi_call_js"

echo "[1/4] building emscripten toolchain image 'buildqemu'..."
docker buildx build --builder "$BUILDER" -t buildqemu --load - < "$QEMU_SRC/Dockerfile"

echo "[2/4] starting build container..."
docker rm -f build-qemu-wasm >/dev/null 2>&1 || true
docker run --rm -d --name build-qemu-wasm -v "$QEMU_SRC":/qemu/:ro buildqemu

echo "[3/4] configure + make $TARGET (this is the long step)..."
docker exec build-qemu-wasm emconfigure /qemu/configure --static \
  --target-list="$TARGET" --cpu=wasm32 --cross-prefix= \
  --without-default-features --enable-system --with-coroutine=fiber --enable-virtfs \
  --extra-cflags="$EXTRA_CFLAGS" --extra-cxxflags="$EXTRA_CFLAGS" \
  --extra-ldflags="-sEXPORTED_RUNTIME_METHODS=getTempRet0,setTempRet0,addFunction,removeFunction,TTY,FS"
docker exec build-qemu-wasm emmake make -j "$(nproc)" qemu-system-aarch64

echo "[4/4] staging artifacts -> $OUT"
mkdir -p "$OUT"
docker cp build-qemu-wasm:/build/qemu-system-aarch64 "$OUT/out.js"
for f in qemu-system-aarch64.wasm qemu-system-aarch64.worker.js; do
  docker cp "build-qemu-wasm:/build/$f" "$OUT/" 2>/dev/null || true
done
echo "done. (guest image + file-packager .data are produced by prepare-image.sh)"
