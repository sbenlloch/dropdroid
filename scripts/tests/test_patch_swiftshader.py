"""Unit tests for scripts/patch-swiftshader.py."""
import importlib.util
import pathlib
import struct
import unittest

_PATH = pathlib.Path(__file__).resolve().parents[1] / "patch-swiftshader.py"
_SPEC = importlib.util.spec_from_file_location("patch_swiftshader", _PATH)
patch_swiftshader = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(patch_swiftshader)

PROLOGUE = patch_swiftshader.PROLOGUE


def library(first):
    words = [0x11111111] * 8 + [first] + list(PROLOGUE[1:]) + [0] * 8
    return bytearray(struct.pack(f"<{len(words)}I", *words))


class PatchTest(unittest.TestCase):
    def test_turns_optimize_into_a_return(self):
        code = library(PROLOGUE[0])
        self.assertTrue(patch_swiftshader.patch(code))
        self.assertEqual(struct.unpack_from("<I", code, 32)[0], 0xD65F03C0)

    def test_is_idempotent(self):
        code = library(0xD65F03C0)
        self.assertFalse(patch_swiftshader.patch(code))

    def test_refuses_unknown_binary(self):
        with self.assertRaises(ValueError):
            patch_swiftshader.patch(bytearray(256))


if __name__ == "__main__":
    unittest.main()
