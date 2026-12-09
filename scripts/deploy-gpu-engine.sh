#!/usr/bin/env bash
# Put the GPU-enabled engine (built by `DEPLOY=0 bash scripts/build-wasm-android.sh`) where the
# page loads it for ?gpu=1: .build/engine-gpu, served by wd-serve.py as /engine-gpu.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/.build/wasm-obj/out"; DST="$ROOT/.build/engine-gpu"
mkdir -p "$DST"
cp "$OUT/out.js" "$OUT/qemu-system-aarch64.worker.js" "$DST/"
cp "$OUT/release.wasm" "$DST/qemu-system-aarch64.wasm"
ls -l "$DST"
