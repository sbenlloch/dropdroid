"""Unit tests for scripts/patch-swiftshader.py."""
import importlib.util
import pathlib
import struct
import unittest

_PATH = pathlib.Path(__file__).resolve().parents[1] / "patch-swiftshader.py"
_SPEC = importlib.util.spec_from_file_location("patch_swiftshader", _PATH)
patch_swiftshader = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(patch_swiftshader)

BL = 0x94000000


def library(level_word):
    words = [0x11111111] * 4 + [
        0x52800121, 0xAD0183E0, BL | 0x1234, 0x52800021, BL | 0x55,
        level_word, 0xA9017FFF, 0xB90013E8,
    ] + [0] * 4
    return bytearray(struct.pack(f"<{len(words)}I", *words))


class PatchTest(unittest.TestCase):
    def test_lowers_codegen_level_to_none(self):
        code = library(0x52800048)
        self.assertTrue(patch_swiftshader.patch(code))
        self.assertEqual(struct.unpack_from("<I", code, 36)[0], 0x52800008)

    def test_is_idempotent(self):
        self.assertFalse(patch_swiftshader.patch(library(0x52800008)))

    def test_refuses_unknown_binary(self):
        with self.assertRaises(ValueError):
            patch_swiftshader.patch(bytearray(256))


if __name__ == "__main__":
    unittest.main()
