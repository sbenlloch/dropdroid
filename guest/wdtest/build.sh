#!/usr/bin/env bash
# Static (glibc) aarch64 test tools for the guest -> vendor/bin (no bionic deps).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
docker run --rm -v "$ROOT":/w -w /w ubuntu:24.04 bash -lc '
  set -e
  command -v aarch64-linux-gnu-gcc >/dev/null || { apt-get update -qq && apt-get install -y -qq gcc-aarch64-linux-gnu python3 >/dev/null; }
  aarch64-linux-gnu-gcc -O2 -static -pthread -Wall -o guest/redroid-overlay/vendor/bin/wd-jit-test guest/wdtest/jit-test.c
  aarch64-linux-gnu-strip guest/redroid-overlay/vendor/bin/wd-jit-test
  python3 guest/wdtest/gen-isa-test.py /tmp/isa-blocks.S 2000 1234
  aarch64-linux-gnu-gcc -O1 -static -Wall -o guest/redroid-overlay/vendor/bin/wd-isa-test guest/wdtest/isa-test.c /tmp/isa-blocks.S
  aarch64-linux-gnu-strip guest/redroid-overlay/vendor/bin/wd-isa-test
  chown '"$(id -u):$(id -g)"' guest/redroid-overlay/vendor/bin/wd-jit-test guest/redroid-overlay/vendor/bin/wd-isa-test
  ls -la guest/redroid-overlay/vendor/bin/wd-jit-test guest/redroid-overlay/vendor/bin/wd-isa-test'
