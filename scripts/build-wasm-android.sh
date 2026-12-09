#!/usr/bin/env bash
# Build the browser engine for the Android guest: qemu-system-aarch64 -> wasm with
#   - ui/wasmfb.c       framebuffer/input bridge to the page (Gate 2)
#   - block/wdchunk.c   lazy chunked disk over static HTTP (multi-GB rootfs)
#   - a ~3.9 GB wasm32 heap (Android needs >= 2 GB guest RAM; 1.5 GB hangs)
#
# Everything that is costly to lose lives inside the project (.build/, gitignored):
#   .build/qemu-wasm   QEMU source (ktock/qemu-wasm fork + our changes)
#   .build/wasm-obj    persistent build dir (incremental rebuilds)
# The toolchain image `buildqemu` comes from scripts/build-wasm.sh.
#
# Usage: bash scripts/build-wasm-android.sh [--reconfigure]
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/.build/qemu-wasm"
OBJ="$ROOT/.build/wasm-obj"
OUT="$OBJ/out"
NAME=wd-wasm-build
MEM="${WASM_MEM:-3968MB}"
mkdir -p "$OBJ" "$OUT"

docker image inspect buildqemu >/dev/null 2>&1 || { echo "toolchain image 'buildqemu' missing: run scripts/build-wasm.sh once"; exit 1; }
if ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  # source mounted read-write: meson fetches the dtc wrap subproject into it
  docker run -d --name "$NAME" -v "$SRC":/qemu -v "$OBJ":/obj \
    -v "$ROOT/.build/virgl-wasm":/virgl -v "$ROOT/guest/virgl-wasm":/virglsrc:ro buildqemu sleep infinity >/dev/null
fi

CFLAGS="-O3 -g -Wno-error=unused-command-line-argument -matomics -mbulk-memory -DNDEBUG -DG_DISABLE_ASSERT \
-D_GNU_SOURCE -DHAVE_GETLOADAVG_FUNCTION -sASYNCIFY=1 -pthread -sPROXY_TO_PTHREAD=1 -sFORCE_FILESYSTEM \
-sALLOW_TABLE_GROWTH -sTOTAL_MEMORY=$MEM -sWASM_BIGINT -sMALLOC=mimalloc -sEXPORT_ES6=1 \
-sASYNCIFY_IMPORTS=ffi_call_js"
LDFLAGS="-sEXPORTED_RUNTIME_METHODS=getTempRet0,setTempRet0,addFunction,removeFunction,TTY,FS,ccall,cwrap -sEXIT_RUNTIME=1"
# GPU: virglrenderer (guest/virgl-wasm/build.sh) over Emscripten's WebGL2 layer
VIRGL="${VIRGL:-1}"
if [ "$VIRGL" = 1 ]; then
  [ -f "$ROOT/.build/virgl-wasm/out/libvirglrenderer.a" ] || { echo "build virglrenderer first: bash guest/virgl-wasm/build.sh"; exit 1; }
  mkdir -p "$ROOT/.build/virgl-wasm/pc" "$ROOT/.build/virgl-wasm/inc"
  cp "$ROOT/.build/virgl-wasm/src/virglrenderer-1.0.0/src/virglrenderer.h" "$ROOT/.build/virgl-wasm/inc/"
  cat > "$ROOT/.build/virgl-wasm/pc/virglrenderer.pc" <<EOF
Name: virglrenderer
Description: virglrenderer for WebAssembly
Version: 1.0.0
Libs: -L/virgl/out -lvirglrenderer
Cflags: -I/virgl/inc
EOF
  cat > "$ROOT/.build/virgl-wasm/pc/epoxy.pc" <<EOF
Name: epoxy
Description: epoxy shim over Emscripten GLES3
Version: 1.5.10
epoxy_has_egl=1
Libs:
Cflags: -I/virglsrc/shim -I/virgl/shim-gen
EOF
  LDFLAGS="$LDFLAGS -Wl,--error-limit=0 -sFULL_ES3=1 -sMAX_WEBGL_VERSION=2 -sMIN_WEBGL_VERSION=2"
  # GL_ASSERT=1: log every WebGL error with the failing call (debug builds only)
  [ "${GL_ASSERT:-0}" = 1 ] && LDFLAGS="$LDFLAGS -sGL_ASSERTIONS=1"
  GPU_CONFIG="--enable-virglrenderer --enable-opengl"
  PKGP="/virgl/pc:/build/target/lib/pkgconfig"
else
  GPU_CONFIG=""; PKGP="/build/target/lib/pkgconfig"
fi

if [ ! -f "$OBJ/build.ninja" ] || [ "${1:-}" = "--reconfigure" ] || ! grep -q -- "TOTAL_MEMORY=$MEM" "$OBJ/config-meson.cross" 2>/dev/null; then
  docker exec "$NAME" sh -c "cd /obj && export PKG_CONFIG_PATH=$PKGP EM_PKG_CONFIG_PATH=$PKGP && \
    emconfigure /qemu/configure --static --target-list=aarch64-softmmu --cpu=wasm32 --cross-prefix= \
      --without-default-features --enable-system --with-coroutine=fiber --enable-virtfs --enable-pixman $GPU_CONFIG \
      --extra-cflags='$CFLAGS' --extra-cxxflags='$CFLAGS' --extra-ldflags='$LDFLAGS'"
fi
docker exec "$NAME" sh -c "cd /obj && export PKG_CONFIG_PATH=$PKGP && emmake make -j$(nproc) qemu-system-aarch64"
docker exec "$NAME" sh -c "cd /obj && cp qemu-system-aarch64 out/out.js && cp qemu-system-aarch64.wasm out/ && (cp qemu-system-aarch64.worker.js out/ 2>/dev/null || true)"
# libffi's JS glue uses signed shifts on pointers: breaks once the heap passes 2 GB.
docker exec "$NAME" sh -c "chmod -R a+rw /obj/out"
python3 "$ROOT/scripts/fix-ffi-2gb.py" "$OUT/out.js"
python3 "$ROOT/scripts/patch-worker-crash.py" "$OUT/qemu-system-aarch64.worker.js"
# Release wasm: drop the ~46 MB of DWARF (kept in $OUT/*.wasm for debugging) and
# run binaryen -O3, which the link step skips while DWARF is present.
docker exec "$NAME" sh -c "cd /obj/out && F='--enable-threads --enable-bulk-memory --enable-mutable-globals --enable-nontrapping-float-to-int --enable-sign-ext' && \
  /emsdk/upstream/bin/wasm-opt qemu-system-aarch64.wasm \$F --strip-debug --strip-dwarf -O3 -o release.wasm && chmod a+rw release.wasm"
# deploy into the frontend (gitignored; old engine kept in .build/engine-prev)
if [ "${DEPLOY:-1}" = "1" ]; then
  rm -rf "$ROOT/.build/engine-prev"; mkdir -p "$ROOT/.build/engine-prev"
  cp "$ROOT"/web/public/engine/{out.js,qemu-system-aarch64.wasm,qemu-system-aarch64.worker.js} "$ROOT/.build/engine-prev/" 2>/dev/null || true
  cp "$OUT"/{out.js,qemu-system-aarch64.worker.js} "$ROOT/web/public/engine/"
  cp "$OUT/release.wasm" "$ROOT/web/public/engine/qemu-system-aarch64.wasm"
fi
ls -lh "$OUT"
