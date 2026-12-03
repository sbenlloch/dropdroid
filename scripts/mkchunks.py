#!/usr/bin/env python3
"""Split a raw disk image into the static chunk layout read by QEMU's `wdchunk`
block driver (.build/qemu-wasm/block/wdchunk.c).

    OUT/manifest.bin     b"WDCH" | u32 version=1 | u32 chunk_size | u64 disk_size |
                         bitmap (1 bit per chunk; set = chunk stored)
    OUT/c/<i>.bin.gz     gzip of chunk i (served as c/<i>.bin with
                         Content-Encoding: gzip by scripts/wd-serve.py)

All-zero chunks are not stored: the driver synthesises them, so the free space of
a multi-GB ext4 costs nothing to host or download.

Usage: mkchunks.py IMAGE OUTDIR [--chunk-kb 1024] [--level 6]
"""
import argparse
import gzip
import os
import shutil
import struct
import sys
from concurrent.futures import ProcessPoolExecutor


def work(args):
    image, out, idx, cs, level = args
    with open(image, "rb") as f:
        f.seek(idx * cs)
        data = f.read(cs)
    if not data.strip(b"\0"):
        return idx, 0, 0
    path = os.path.join(out, "c", f"{idx}.bin.gz")
    with open(path, "wb") as g:
        g.write(gzip.compress(data, compresslevel=level, mtime=0))
    return idx, len(data), os.path.getsize(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("out")
    ap.add_argument("--chunk-kb", type=int, default=1024)
    ap.add_argument("--level", type=int, default=6)
    a = ap.parse_args()

    cs = a.chunk_kb * 1024
    size = os.path.getsize(a.image)
    n = (size + cs - 1) // cs
    if os.path.isdir(a.out):
        shutil.rmtree(a.out)
    os.makedirs(os.path.join(a.out, "c"))

    bitmap = bytearray((n + 7) // 8)
    raw = comp = stored = 0
    with ProcessPoolExecutor() as ex:
        for idx, r, c in ex.map(work, ((a.image, a.out, i, cs, a.level) for i in range(n)),
                                chunksize=16):
            if r:
                bitmap[idx >> 3] |= 1 << (idx & 7)
                stored += 1
                raw += r
                comp += c
    with open(os.path.join(a.out, "manifest.bin"), "wb") as m:
        m.write(b"WDCH" + struct.pack("<IIQ", 1, cs, size) + bytes(bitmap))
    print(f"{a.image}: {size / 2**20:.0f} MiB, {n} chunks of {a.chunk_kb} KiB; "
          f"stored {stored} ({raw / 2**20:.0f} MiB raw -> {comp / 2**20:.0f} MiB gzip), "
          f"{n - stored} zero chunks skipped", file=sys.stderr)


if __name__ == "__main__":
    main()
