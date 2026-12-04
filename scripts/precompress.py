#!/usr/bin/env python3
"""Write X.gz next to every compressible file of a static build (default web/dist).

wd-serve.py (and Netlify/Cloudflare/nginx gzip_static) answer a request for X with
X.gz + `Content-Encoding: gzip`. The engine is the big win: ~20 MB of wasm goes
over the wire as ~4.6 MB. Usage: precompress.py [DIR]
"""
import gzip
import os
import sys

EXT = (".wasm", ".js", ".mjs", ".css", ".html", ".svg", ".json", ".data")
root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "web", "dist")
total_in = total_out = 0
for d, _, files in os.walk(root):
    for n in files:
        p = os.path.join(d, n)
        if not n.endswith(EXT) or os.path.getsize(p) < 1024:
            continue
        gz = p + ".gz"
        if os.path.exists(gz) and os.path.getmtime(gz) >= os.path.getmtime(p):
            continue
        data = open(p, "rb").read()
        with open(gz, "wb") as f:
            # mtime=0: reproducible bytes for identical input
            with gzip.GzipFile(fileobj=f, mode="wb", compresslevel=9, mtime=0) as z:
                z.write(data)
        total_in += len(data)
        total_out += os.path.getsize(gz)
        print(f"  {os.path.relpath(p, root)}: {len(data) / 1e6:.1f} MB -> {os.path.getsize(gz) / 1e6:.1f} MB")
if total_in:
    print(f"precompress: {total_in / 1e6:.1f} MB -> {total_out / 1e6:.1f} MB")
