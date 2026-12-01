#!/bin/bash
# Browser engine with the custom wasmfb framebuffer backend (NO SDL).
# Display reaches the page via ui/wasmfb.c: a DisplayChangeListener publishes the
# virtio-gpu surface's shared-heap offset; the page reads it and putImageData's.
# = Gate-1 browser config (ES6 + PROXY_TO_PTHREAD + ASYNCIFY), NO xterm-pty,
#   NO SDL, keep pixman (surfaces). wasmfb is used via `-display none`.
set -o pipefail
docker exec build-qemu-wasm sh -c '
export PKG_CONFIG_PATH=/build/target/lib/pkgconfig
EXTRA_CFLAGS="-O3 -g -Wno-error=unused-command-line-argument -matomics -mbulk-memory -DNDEBUG -DG_DISABLE_ASSERT -D_GNU_SOURCE -DHAVE_GETLOADAVG_FUNCTION -sASYNCIFY=1 -pthread -sPROXY_TO_PTHREAD=1 -sFORCE_FILESYSTEM -sALLOW_TABLE_GROWTH -sTOTAL_MEMORY=2300MB -sWASM_BIGINT -sMALLOC=mimalloc -sEXPORT_ES6=1 -sASYNCIFY_IMPORTS=ffi_call_js"
cd /build
emconfigure /qemu/configure --static --target-list=aarch64-softmmu --cpu=wasm32 --cross-prefix= \
  --without-default-features --enable-system --with-coroutine=fiber --enable-virtfs --enable-pixman \
  --extra-cflags="$EXTRA_CFLAGS" --extra-cxxflags="$EXTRA_CFLAGS" \
  --extra-ldflags="-sEXPORTED_RUNTIME_METHODS=getTempRet0,setTempRet0,addFunction,removeFunction,TTY,FS,ccall,cwrap -sEXIT_RUNTIME=1"
echo "CONFIGURE_EXIT=$?"
emmake make -j '"$(nproc)"' qemu-system-aarch64
echo "MAKE_EXIT=$?"
mkdir -p /build/gpuout && cp qemu-system-aarch64 /build/gpuout/out.js && cp qemu-system-aarch64.wasm /build/gpuout/ && cp qemu-system-aarch64.worker.js /build/gpuout/ 2>/dev/null
ls -lh /build/gpuout/
'
