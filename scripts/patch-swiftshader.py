#!/usr/bin/env python3
"""Make SwiftShader's JIT generate code faster (vulkan.pastel.so, arm64).

Every Vulkan pipeline is compiled by LLVM the first time an app draws. Inside
the emulated CPU that is what makes a new app's first frame take minutes.
rr's defaultConfig() stores the code generation level (Level::Default = 2);
level None selects LLVM's fast instruction selector and register allocator.
Shaders then run a bit slower, but they compile much faster.

    mov w1, #9 ; .. ; bl add ; mov w1, #1 ; bl add   (two default passes)
    mov w8, #2     0x52800048   ->  mov w8, #0   0x52800008
    stp xzr, xzr, [sp, #0x10] ; str w8, [sp, #0x10]   (Config.level)

Idempotent; refuses a binary that does not match exactly.
Usage: patch-swiftshader.py PATH/vendor/lib64/hw/vulkan.pastel.so
"""
import struct
import sys

MOV_W1_9, MOV_W1_1 = 0x52800121, 0x52800021
LEVEL_DEFAULT, LEVEL_NONE = 0x52800048, 0x52800008
STP_ZERO, STR_LEVEL = 0xA9017FFF, 0xB90013E8


def is_bl(word):
    return word & 0xFC000000 == 0x94000000


def patch(code):
    """Patch `code` in place; False if it was already patched."""
    words = struct.unpack(f"<{len(code) // 4}I", code[:len(code) // 4 * 4])
    sites = [
        i + 5 for i in range(len(words) - 8)
        if words[i] == MOV_W1_9 and is_bl(words[i + 2])
        and words[i + 3] == MOV_W1_1 and is_bl(words[i + 4])
        and words[i + 5] in (LEVEL_DEFAULT, LEVEL_NONE)
        and words[i + 6] == STP_ZERO and words[i + 7] == STR_LEVEL
    ]
    if len(sites) != 1:
        raise ValueError(f"expected one defaultConfig site, found {len(sites)}")
    if words[sites[0]] == LEVEL_NONE:
        return False
    struct.pack_into("<I", code, sites[0] * 4, LEVEL_NONE)
    return True


def main(path):
    with open(path, "rb") as f:
        code = bytearray(f.read())
    if not patch(code):
        print("swiftshader: codegen level already None")
        return
    with open(path, "wb") as f:
        f.write(code)
    print("swiftshader: JIT code generation level Default -> None")


if __name__ == "__main__":
    main(sys.argv[1])
