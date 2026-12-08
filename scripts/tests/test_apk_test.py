"""Unit tests for the pure logic of scripts/apk-test.py."""
import importlib.util
import pathlib
import unittest

_PATH = pathlib.Path(__file__).resolve().parents[1] / "apk-test.py"
_SPEC = importlib.util.spec_from_file_location("apk_test", _PATH)
apk_test = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(apk_test)


class PackageFromPathTest(unittest.TestCase):
    def test_reads_package_from_data_app_dir(self):
        path = "/data/app/~~Ab-c==/com.example.app-x9_y==/\n"
        self.assertEqual(apk_test.package_from_path(path), "com.example.app")

    def test_returns_none_for_unexpected_output(self):
        self.assertIsNone(apk_test.package_from_path("ls: no such file"))


class TotalTimeTest(unittest.TestCase):
    def test_reads_am_start_output(self):
        out = "Status: ok\nTotalTime: 1234\nWaitTime: 1300\n"
        self.assertEqual(apk_test.total_time(out), 1234)


class ClassifyTest(unittest.TestCase):
    def test_foreground_with_frames_passes(self):
        self.assertEqual(apk_test.classify(3, True, ""), "PASS")

    def test_frames_in_background(self):
        self.assertEqual(apk_test.classify(3, False, ""), "DREW")

    def test_crash_wins_over_frames(self):
        crash = "E AndroidRuntime: FATAL EXCEPTION: main"
        self.assertEqual(apk_test.classify(3, True, crash), "CRASH")

    def test_no_frame(self):
        self.assertEqual(apk_test.classify(0, True, ""), "NO-FRAME")


if __name__ == "__main__":
    unittest.main()


class GeometryTest(unittest.TestCase):
    def test_reads_snapshot_geometry(self):
        text = '{"state": {"w": 540, "h": 1212, "dpi": 211}}'
        self.assertEqual(apk_test.geometry(text), (540, 1212, 211))
