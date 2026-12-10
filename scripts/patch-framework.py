#!/usr/bin/env python3
"""Draw app windows in software instead of through SwiftShader (redroid 12).

An app's first frame is dominated by SwiftShader compiling the shaders HWUI
needs, on the emulated CPU: minutes in the browser. Without a ThreadedRenderer a
window draws with Skia on the CPU (ViewRootImpl.drawSoftware): no shaders at
all, and only the invalidated area is redrawn.

ViewRootImpl.enableHardwareAcceleration() is what creates the renderer. It runs
as ahead-of-time compiled code from boot-framework.oat, so its first
instruction there becomes `ret` (a void method that has not built a frame yet).
Offset found with `oatdump --method-filter=enableHardwareAcceleration`.

Idempotent; refuses a file whose method prologue does not match exactly.
Usage: patch-framework.py PATH/system/framework/arm64/boot-framework.oat
"""
import struct
import sys

# first 16 instructions of the compiled method (ART stack check, spills, ...)
PROLOGUE = (0xD1400BF0, 0xB940021F, 0xF81A0FE0, 0xF9000FF5,
            0xA9025FF6, 0xA90367F8, 0xA9046FFA, 0xA9057BFC,
            0x79400270, 0x35002190, 0x1000007E, 0xB5CBDBB4,
            0xB9402420, 0x3903F01F, 0x3903F41F, 0x1000007E)
RET = 0xD65F03C0


def patch(code):
    """Patch `code` in place; False if it was already patched."""
    words = struct.unpack(f"<{len(code) // 4}I", code[:len(code) // 4 * 4])
    tail, size = PROLOGUE[1:], len(PROLOGUE)
    sites = [
        i for i in range(len(words) - size + 1)
        if words[i] in (PROLOGUE[0], RET) and words[i + 1:i + size] == tail
    ]
    if len(sites) != 1:
        raise ValueError(
            f"expected one enableHardwareAcceleration, found {len(sites)}")
    if words[sites[0]] == RET:
        return False
    struct.pack_into("<I", code, sites[0] * 4, RET)
    return True


def main(path):
    with open(path, "rb") as f:
        code = bytearray(f.read())
    if not patch(code):
        print("framework: software window rendering already patched")
        return
    with open(path, "wb") as f:
        f.write(code)
    print("framework: app windows now draw in software")


if __name__ == "__main__":
    main(sys.argv[1])
