"""Unit tests for scripts/patch-framework.py."""
import importlib.util
import pathlib
import struct
import unittest

_PATH = pathlib.Path(__file__).resolve().parents[1] / "patch-framework.py"
_SPEC = importlib.util.spec_from_file_location("patch_framework", _PATH)
patch_framework = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(patch_framework)

PROLOGUE = patch_framework.PROLOGUE
RET = 0xD65F03C0


def oat(first):
    words = [0x11111111] * 8 + [first] + list(PROLOGUE[1:]) + [0] * 8
    return bytearray(struct.pack(f"<{len(words)}I", *words))


class PatchTest(unittest.TestCase):
    def test_method_returns_before_creating_the_renderer(self):
        code = oat(PROLOGUE[0])
        self.assertTrue(patch_framework.patch(code))
        self.assertEqual(code, oat(RET))

    def test_is_idempotent(self):
        self.assertFalse(patch_framework.patch(oat(RET)))

    def test_refuses_unknown_binary(self):
        with self.assertRaises(ValueError):
            patch_framework.patch(bytearray(256))


if __name__ == "__main__":
    unittest.main()
