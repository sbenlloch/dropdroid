#!/usr/bin/env python3
"""Inverse of mkchunks.py: rebuild the raw image from manifest.bin + c/<i>.bin.gz.
Used to restore/inspect a build natively (e.g. validate an instant-on snapshot).
Usage: unchunk.py CHUNKDIR OUT"""
import gzip, os, struct, sys
d, out = sys.argv[1:3]
m = open(os.path.join(d, "manifest.bin"), "rb").read()
assert m[:4] == b"WDCH"
cs, size = struct.unpack_from("<IQ", m, 8)
n = (size + cs - 1) // cs
with open(out, "wb") as f:
    f.truncate(size)
    for i in range(n):
        if m[20 + i // 8] >> (i % 8) & 1:
            f.seek(i * cs)
            f.write(gzip.open(os.path.join(d, "c", f"{i}.bin.gz")).read())
print(f"{out}: {size} bytes, {n} chunks")
