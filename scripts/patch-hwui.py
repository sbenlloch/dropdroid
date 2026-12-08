#!/usr/bin/env python3
"""Make HWUI's Vulkan renderer usable on SwiftShader (redroid 12, arm64).

VulkanManager::swapBuffers() exports a sync-fd semaphore so SurfaceFlinger can
wait for rendering. SwiftShader only exports opaque fds, so the export fails and
HWUI presents the buffer at once, before it is drawn: the app stays black.
HWUI already has a vkQueueWaitIdle block for another failure; this redirects
the branch after the error log to it (one instruction):

    cbz  w0, done          ; 0x340002c0  export worked
    ... __android_log_print("Failed to get semaphore Fd")
    b    done              ; 0x1400000f  ->  b wait_idle (0x14000007)
    ...
    add  x22, x21, #0x134  ; 0x9104d2b6  wait_idle: lock; vkQueueWaitIdle

Going through Vulkan directly (debug.hwui.renderer=skiavk) skips ANGLE's
GL-to-Vulkan translation. Idempotent; refuses a binary that does not match.
Usage: patch-hwui.py PATH/system/lib64/libhwui.so
"""
import struct
import sys

CHECK = 0x340002C0
BRANCH_DONE = 0x1400000F
BRANCH_WAIT = 0x14000007
WAIT_BLOCK = 0x9104D2B6


def patch(code):
    """Patch `code` in place; False if it was already patched."""
    words = struct.unpack(f"<{len(code) // 4}I", code[:len(code) // 4 * 4])
    sites = [
        i + 7 for i in range(len(words) - 14)
        if words[i] == CHECK and words[i + 14] == WAIT_BLOCK
        and words[i + 7] in (BRANCH_DONE, BRANCH_WAIT)
    ]
    if len(sites) != 1:
        raise ValueError(f"expected one swapBuffers site, found {len(sites)}")
    if words[sites[0]] == BRANCH_WAIT:
        return False
    struct.pack_into("<I", code, sites[0] * 4, BRANCH_WAIT)
    return True


def main(path):
    with open(path, "rb") as f:
        code = bytearray(f.read())
    if not patch(code):
        print("libhwui: Vulkan swap wait already patched")
        return
    with open(path, "wb") as f:
        f.write(code)
    print("libhwui: Vulkan swapBuffers now waits when no sync fd")


if __name__ == "__main__":
    main(sys.argv[1])
