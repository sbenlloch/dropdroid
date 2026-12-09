#!/usr/bin/env python3
"""Skip LLVM's IR optimisation in SwiftShader's JIT (vulkan.pastel.so, arm64).

Every Vulkan pipeline is compiled by LLVM when an app draws for the first time.
Inside the emulated CPU that compilation is what makes a new app's first frame
take minutes. rr::JITBuilder::optimize(Config const&) only runs the optional
pass list and returns nothing, so replacing its first instruction with `ret`
skips it: code generation still happens, shaders just run less optimised.

Idempotent; refuses a binary whose function prologue does not match exactly.
Usage: patch-swiftshader.py PATH/vendor/lib64/hw/vulkan.pastel.so
"""
import struct
import sys

# first 14 instructions of rr::JITBuilder::optimize in the redroid 12 image
PROLOGUE = (0xD10283FF, 0xA9057BFD, 0xA90667FA, 0xA9075FF8,
            0xA90857F6, 0xA9094FF4, 0x910143FD, 0xD53BD056,
            0xF94016C8, 0xAA0003F3, 0x910003E0, 0xAA0103F4,
            0xF81F83A8, 0xA9007FFF)
RET = 0xD65F03C0


def patch(code):
    """Patch `code` in place; False if it was already patched."""
    words = struct.unpack(f"<{len(code) // 4}I", code[:len(code) // 4 * 4])
    tail = PROLOGUE[1:]
    sites = [
        i for i in range(len(words) - len(PROLOGUE))
        if words[i] in (PROLOGUE[0], RET) and words[i + 1:i + len(PROLOGUE)] == tail
    ]
    if len(sites) != 1:
        raise ValueError(f"expected one JITBuilder::optimize, found {len(sites)}")
    if words[sites[0]] == RET:
        return False
    struct.pack_into("<I", code, sites[0] * 4, RET)
    return True


def main(path):
    with open(path, "rb") as f:
        code = bytearray(f.read())
    if not patch(code):
        print("swiftshader: IR optimisation already skipped")
        return
    with open(path, "wb") as f:
        f.write(code)
    print("swiftshader: JITBuilder::optimize now returns at once")


if __name__ == "__main__":
    main(sys.argv[1])
