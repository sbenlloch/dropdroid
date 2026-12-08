"""Unit tests for scripts/patch-hwui.py."""
import importlib.util
import pathlib
import struct
import unittest

_PATH = pathlib.Path(__file__).resolve().parents[1] / "patch-hwui.py"
_SPEC = importlib.util.spec_from_file_location("patch_hwui", _PATH)
patch_hwui = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(patch_hwui)


def library(branch):
    words = [0] * 32
    words[4] = 0x340002C0
    words[11] = branch
    words[18] = 0x9104D2B6
    return bytearray(struct.pack("<32I", *words))


class PatchTest(unittest.TestCase):
    def test_redirects_failure_branch_to_queue_wait(self):
        code = library(0x1400000F)
        self.assertTrue(patch_hwui.patch(code))
        self.assertEqual(code, library(0x14000007))

    def test_is_idempotent(self):
        code = library(0x14000007)
        self.assertFalse(patch_hwui.patch(code))

    def test_refuses_unknown_binary(self):
        with self.assertRaises(ValueError):
            patch_hwui.patch(bytearray(128))


if __name__ == "__main__":
    unittest.main()
