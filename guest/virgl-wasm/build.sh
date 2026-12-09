#!/usr/bin/env bash
# Build virglrenderer 1.0.0 as a static library for WebAssembly (GLES/WebGL2 backend).
# Source: .build/virgl-wasm/src/virglrenderer-1.0.0 (fetched from freedesktop.org).
# Output: .build/virgl-wasm/out/libvirglrenderer.a and an install tree for pkg-config.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SRC=/w/.build/virgl-wasm/src/virglrenderer-1.0.0
python3 "$ROOT/guest/virgl-wasm/apply-patches.py" "$ROOT/.build/virgl-wasm/src/virglrenderer-1.0.0"
python3 "$ROOT/guest/virgl-wasm/gen-shim.py" "$ROOT/.build/virgl-wasm/gl-headers" "$ROOT/.build/virgl-wasm/shim-gen" "$ROOT/.build/virgl-wasm/src/virglrenderer-1.0.0"
docker run --rm -v "$ROOT":/w -w /w buildqemu bash -lc '
  set -u
  S='"$SRC"'; O=/w/.build/virgl-wasm/obj; mkdir -p $O /w/.build/virgl-wasm/out
  mkdir -p /w/.build/virgl-wasm/gen && (cd $S/src/gallium/auxiliary/util && python3 -B u_format_table.py u_format.csv > /w/.build/virgl-wasm/gen/u_format_table.c)
  FILES=$(echo /w/.build/virgl-wasm/gen/u_format_table.c /w/guest/virgl-wasm/glshim.c /w/.build/virgl-wasm/shim-gen/gl_stubs.c; ls $S/src/*.c | grep -vE "winsys_(egl|gbm|glx)|virgl_video|vrend_video|mman_win32"; \
          find $S/src/gallium/auxiliary $S/src/mesa -name "*.c")
  INC="-I/w/guest/virgl-wasm -I/w/guest/virgl-wasm/shim -I/w/.build/virgl-wasm/shim-gen -I$S -I$S/src -I$S/src/gallium/include -I$S/src/gallium/auxiliary -I$S/src/gallium/auxiliary/util -I$S/src/mesa -I$S/src/mesa/compat -I$S/src/mesa/pipe -I$S/src/mesa/util -I$S/src/venus -I$S/src/drm"
  CF="-DHAVE_CONFIG_H=1 -D__linux__=1 -O2 -fPIC -pthread -matomics -mbulk-memory -imacros /w/guest/virgl-wasm/config.h -Wno-everything $INC"
  fail=0; objs=""
  for f in $FILES; do
    o=$O/$(echo "$f" | sed "s#$S/##; s#/w/##; s#/#_#g; s#\.c\$#.o#")
    if [ ! -f "$o" ] || [ "$f" -nt "$o" ]; then
      emcc $CF -c "$f" -o "$o" 2> "$o.err"; chmod a+rw "$o" "$o.err" 2>/dev/null; [ -f "$o" ] || { echo "FAIL $f"; grep -m3 "error:" "$o.err" | sed "s#/w/.build/virgl-wasm/src/virglrenderer-1.0.0/##" | cut -c1-170; fail=$((fail+1)); continue; }
    fi
    objs="$objs $o"
  done
  echo "failed: $fail"
  [ $fail = 0 ] && emar rcs /w/.build/virgl-wasm/out/libvirglrenderer.a $objs && ls -l /w/.build/virgl-wasm/out
'
