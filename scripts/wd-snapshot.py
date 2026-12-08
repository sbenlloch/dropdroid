#!/usr/bin/env python3
"""Boot the pre-booted Android image natively and save the running VM.

WebDroid "instant-on": the browser restores this state instead of booting.
Must run the *same QEMU* as the browser (our qemu-wasm fork built natively,
.build/qemu-native) with the *same machine and devices, in the same order*
as web/src/engine/qemu.ts -- the migration stream is device state + RAM, so
any difference (device order -> PCI slots, RAM size, smp) breaks the restore.
Chardevs are host-side only and not migrated: here they are null, in the
browser they are the wdpipe panels.

The guest signals readiness: wd-install.sh with androidboot.webdroid_snapshot=1
launches the app, lets it settle, drops clean caches (with init_on_free=1 the
freed pages are zero and cost nothing in the stream) and logs
"webdroid: snapshot ready". Then: live migrate to file: -> quit.

Usage: wd-snapshot.py QEMU KERNEL DISK OUT_STATE SERIAL_LOG W H DPI [--timeout S]
"""
import json
import os
import socket
import subprocess
import sys
import time


def append(w, h, dpi):
    # Must match web/src/engine/qemu.ts (Android mode), plus snapshot mode.
    return " ".join([
        "console=ttyAMA0", "root=/dev/vda", "rw", "init=/init", "printk.devkmsg=on", "vt.global_cursor_default=0",
        "init_on_free=1",
        "--",
        "androidboot.hardware=redroid",
        f"androidboot.redroid_width={w}", f"androidboot.redroid_height={h}",
        f"androidboot.redroid_dpi={dpi}",
        "androidboot.use_redroid_stream=1",
        "androidboot.use_memfd=1", "androidboot.selinux=permissive",
        "androidboot.redroid_gpu_mode=guest",
        "androidboot.webdroid_debug=1",
        "androidboot.webdroid_snapshot=1",
    ])


def qemu_args(qemu, kernel, disk, serial, qmp, w, h, dpi):
    return [
        qemu,
        "-nic", "none",
        "-M", "virt", "-cpu", "cortex-a57", "-m", "2000M",
        "-accel", "tcg,tb-size=256", "-smp", "4",
        "-kernel", kernel,
        "-drive", f"file={disk},format=raw,if=virtio",
        "-device", f"virtio-gpu-pci,xres={w},yres={h}",
        "-device", "virtio-keyboard-pci",
        "-device", "virtio-tablet-pci",
        "-device", "virtio-serial-pci",
        "-chardev", "null,id=wdpipe0", "-device", "virtconsole,chardev=wdpipe0,name=webdroid.logcat",
        "-chardev", "null,id=wdpipe1", "-device", "virtconsole,chardev=wdpipe1,name=webdroid.shell",
        # raw port (no tty/hvc in the guest): page -> guest file transfers (APKs)
        "-chardev", "null,id=wdpipe2", "-device", "virtserialport,chardev=wdpipe2,name=webdroid.data",
        "-display", "none",
        "-serial", f"file:{serial}",
        "-qmp", f"unix:{qmp},server=on,wait=off",
        "-append", append(w, h, dpi),
    ]


class QMP:
    def __init__(self, path):
        for _ in range(100):
            try:
                self.s = socket.socket(socket.AF_UNIX)
                self.s.connect(path)
                break
            except OSError:
                time.sleep(0.2)
        self.f = self.s.makefile("rw")
        json.loads(self.f.readline())  # greeting
        self.cmd("qmp_capabilities")

    def cmd(self, name, **args):
        self.f.write(json.dumps({"execute": name, "arguments": args}) + "\n")
        self.f.flush()
        while True:
            r = json.loads(self.f.readline())
            if "event" in r:
                continue
            if "error" in r:
                raise RuntimeError(f"{name}: {r['error']}")
            return r.get("return")


def main():
    a = sys.argv[1:]
    timeout = 900
    if "--timeout" in a:
        i = a.index("--timeout")
        timeout = int(a[i + 1])
        del a[i:i + 2]
    qemu, kernel, disk, out, serial, w, h, dpi = a
    qmp_path = f"/tmp/wd-qmp-{os.getpid()}.sock"
    if os.path.exists(serial):
        os.remove(serial)
    p = subprocess.Popen(qemu_args(qemu, kernel, disk, serial, qmp_path, w, h, dpi))
    q = QMP(qmp_path)
    t0 = time.time()
    seen = 0
    while True:
        if p.poll() is not None:
            sys.exit(f"qemu exited early ({p.returncode})")
        if time.time() - t0 > timeout:
            p.kill()
            sys.exit("timeout waiting for 'webdroid: snapshot ready'")
        try:
            log = open(serial, "rb").read()
        except FileNotFoundError:
            log = b""
        for line in log[seen:].split(b"\n")[:-1]:
            if b"webdroid:" in line:
                print(line.decode(errors="replace")[:160], flush=True)
        seen = log.rfind(b"\n") + 1 if b"\n" in log else 0
        if b"webdroid: snapshot ready" in log:
            break
        time.sleep(2)
    print(f"== guest ready after {time.time() - t0:.0f}s: migrate (live)", flush=True)
    # No `stop` first: QEMU records the source's run state in the stream and a
    # destination only auto-starts if it was *running* (else it stays paused and
    # the page has no monitor to `cont`). A live migration with a generous
    # downtime budget completes in ~one pass: the final stop happens inside it.
    q.cmd("migrate-set-parameters", **{"downtime-limit": 30000})
    q.cmd("migrate", uri=f"file:{out}")
    while True:
        st = q.cmd("query-migrate")
        if st.get("status") in ("completed", "failed", "cancelled"):
            break
        time.sleep(0.5)
    print(f"migrate: {st.get('status')} ram={st.get('ram', {})}", flush=True)
    try:
        q.cmd("quit")
    except Exception:
        pass
    p.wait(30)
    if st.get("status") != "completed":
        sys.exit("migration failed")
    print(f"state: {os.path.getsize(out) / 1e6:.0f} MB raw", flush=True)


if __name__ == "__main__":
    main()
