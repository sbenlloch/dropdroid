#!/usr/bin/env bash
# Compare guest settings: apk-bench.sh NAME [apk-test.py options...]
# Results land in .build/apk-tests/bench/NAME/report.json.
set -euo pipefail
cd "$(dirname "$0")/.."
name=$1; shift
python3 scripts/apk-test.py --out ".build/apk-tests/bench/$name" \
    --disk .build/apk-tests/disk.ext4 "$@" \
    apks/com.kgurgul.cpuinfo_60700.apk apks/org.fossify.gallery_50.apk \
    apks/org.secuso.privacyfriendlysolitaire_4.apk >/dev/null 2>&1
python3 - "$name" <<'PY'
import json, sys
for r in json.load(open(f".build/apk-tests/bench/{sys.argv[1]}/report.json")):
    print(f"{sys.argv[1]:10} {r['apk'][:24]:24} {r['result']:8} "
          f"cold={r.get('cold_start_ms')}")
PY
