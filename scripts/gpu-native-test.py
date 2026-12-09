#!/usr/bin/env python3
"""Boot the served Android image natively with virgl on the host GPU.

Validates the guest side of GPU rendering (Mesa virgl, gralloc, SurfaceFlinger)
before the browser port exists. Needs .build/qemu-virgl-host (QEMU 9.1 + virgl
copied from the qemu-virgl image) and a pristine .build/apk-tests/disk.ext4.
Usage: gpu-native-test.py [--timeout S] [--cmd 'shell command']...
"""
import glob, importlib.util, os, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import importlib
snap = importlib.import_module("wd-snapshot")
spec = importlib.util.spec_from_file_location(
    "apk_test", os.path.join(ROOT, "scripts", "apk-test.py"))
apk_test = importlib.util.module_from_spec(spec)
spec.loader.exec_module(apk_test)

OUT = os.path.join(ROOT, ".build/gpu-test")
QEMU = os.path.join(ROOT, ".build/qemu-virgl-host/qemu-system-aarch64")
LIBS = os.path.join(ROOT, ".build/qemu-virgl-host/libs")


def main():
    a = sys.argv[1:]
    timeout = int(a[a.index("--timeout") + 1]) if "--timeout" in a else 600
    cmds = [a[i + 1] for i, x in enumerate(a) if x == "--cmd"]
    os.makedirs(OUT, exist_ok=True)
    build = sorted(glob.glob(os.path.join(ROOT, ".build/android-web/disk-*")))[-1]
    w, h, dpi = 540, 1212, 211
    serial, shsock, qmp = (os.path.join(OUT, "serial.txt"),
                           f"/tmp/wd-gpu-sh-{os.getpid()}.sock",
                           f"/tmp/wd-gpu-qmp-{os.getpid()}.sock")
    args = snap.qemu_args(QEMU, os.path.join(build, "Image"),
                          os.path.join(ROOT, ".build/apk-tests/disk.ext4"),
                          serial, qmp, w, h, dpi)
    fixed = []
    for x in args:
        x = x.replace("virtio-gpu-pci,", "virtio-gpu-gl-pci,")
        x = x.replace("null,id=wdpipe1", f"socket,id=wdpipe1,path={shsock},server=on,wait=off")
        x = x.replace("androidboot.redroid_gpu_mode=guest", "androidboot.redroid_gpu_mode=host")
        x = x.replace(" androidboot.webdroid_snapshot=1", "")
        fixed.append(x)
    i = fixed.index("-display")
    fixed[i + 1] = "egl-headless,rendernode=/dev/dri/renderD128"
    fixed += ["-snapshot"]
    env = dict(os.environ, LD_LIBRARY_PATH=LIBS + os.pathsep + os.path.join(ROOT, ".build/qemu-native/libs"))
    print("qemu:", " ".join(fixed[:3]), "...", flush=True)
    p = subprocess.Popen(fixed, env=env)
    try:
        q = snap.QMP(qmp)
        sh = apk_test.Shell(shsock)
        t0 = time.time()
        while True:
            if p.poll() is not None:
                sys.exit(f"qemu exited ({p.returncode}); see {serial}")
            if time.time() - t0 > timeout:
                print("TIMEOUT waiting for the guest shell", flush=True)
                break
            rc, o = sh.exec("getprop sys.boot_completed; echo RDY", timeout=20)
            if "RDY" in o and o.strip().startswith("1"):
                print(f"boot_completed after {time.time()-t0:.0f}s", flush=True)
                break
            time.sleep(5)
        for c in cmds:
            print(f"$ {c}\n{sh.exec(c, timeout=120)[1]}", flush=True)
        try:
            q.cmd("screendump", filename=os.path.join(OUT, "screen.ppm"))
        except Exception as e:
            print("screendump:", e)
    finally:
        try:
            q.cmd("quit")
        except Exception:
            pass
        try:
            p.wait(20)
        except Exception:
            p.kill()


main()
