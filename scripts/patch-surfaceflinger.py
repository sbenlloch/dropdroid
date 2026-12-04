#!/usr/bin/env python3
"""Lengthen SurfaceFlinger's 2 s GPU-fence timeout (redroid 12, arm64).

SwiftShader (ANGLE's Vulkan in redroid's gpu_mode=guest) exposes no
EGL_ANDROID_native_fence_sync, so RenderEngine falls back to a blocking
eglClientWaitSyncKHR(dpy, sync, flags, 2000000000 /* 2 s */). Under emulation a
full-screen composition takes longer: RenderEngine logs "fence wait timed out"
and SurfaceFlinger presents a half-rasterised frame (a staircase of rows),
which then stays on screen while the app is idle.

The timeout is materialised as
    movz w3, #0x9400            ; 0x52928003
    movk w3, #0x7735, lsl #16   ; 0x72aee6a3   -> x3 = 2000000000
We rewrite the movk as  movk x3, #0x10, lsl #32  (0xf2c00203)
    -> x3 = 0x10_0000_9400 ns ~= 68.7 s: SurfaceFlinger waits for the frame,
       but still gives up eventually if the renderer were to hang.
Idempotent; refuses to touch a binary that does not match exactly.
Usage: patch-surfaceflinger.py PATH/system/bin/surfaceflinger
"""
import struct
import sys

MOVZ = 0x52928003
MOVK_2S = 0x72AEE6A3
MOVK_LONG = 0xF2C00203
EXPECTED_SITES = 2

path = sys.argv[1]
b = bytearray(open(path, "rb").read())
words = lambda off: struct.unpack_from("<I", b, off)[0]

orig, done = [], []
for off in range(0, len(b) - 4, 4):
    w = words(off)
    if w not in (MOVK_2S, MOVK_LONG):
        continue
    # the matching movz w3 sits at most 4 instructions before
    if not any(off - 4 * k >= 0 and words(off - 4 * k) == MOVZ for k in range(1, 5)):
        continue
    (orig if w == MOVK_2S else done).append(off)

if len(done) == EXPECTED_SITES and not orig:
    print("surfaceflinger: fence timeout already patched")
    sys.exit(0)
if len(orig) + len(done) != EXPECTED_SITES:
    sys.exit(f"surfaceflinger: expected {EXPECTED_SITES} timeout sites, found "
             f"{len(orig)} original + {len(done)} patched: not patching")
for off in orig:
    struct.pack_into("<I", b, off, MOVK_LONG)
open(path, "wb").write(b)
print(f"surfaceflinger: fence timeout 2 s -> 68.7 s at {[hex(o) for o in orig]}")
