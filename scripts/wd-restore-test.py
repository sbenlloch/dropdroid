#!/usr/bin/env python3
"""Validate an instant-on snapshot natively: restore it with the native engine
fork (same as the browser) and check the guest runs (VM status, logcat flowing).
Usage: wd-restore-test.py QEMU KERNEL DISK STATE_DIR OUTDIR [seconds] [--cont]
                          [--shell "CMD"]   run CMD in the guest's shell port, print output
                          [--cold]          boot instead of restoring (STATE_DIR ignored), e.g.
                                            to compare against another QEMU build"""
import os, socket, subprocess, sys, time
sys.path.insert(0, os.path.dirname(__file__))
import importlib
snap = importlib.import_module("wd-snapshot")
qemu, kernel, disk, state, out = sys.argv[1:6]
secs = int(sys.argv[6]) if len(sys.argv) > 6 and sys.argv[6].isdigit() else 60
shell = sys.argv[sys.argv.index("--shell") + 1] if "--shell" in sys.argv else None
shsock = f"/tmp/wd-sh-r{os.getpid()}.sock"
qmp = f"/tmp/wd-qmp-r{os.getpid()}.sock"
args = snap.qemu_args(qemu, kernel, disk, f"{out}/serial.txt", qmp, 720, 1616, 281)
args = [a.replace("null,id=wdpipe0", f"file,id=wdpipe0,path={out}/hvc0.txt")
         .replace("null,id=wdpipe1", f"socket,id=wdpipe1,path={shsock},server=on,wait=off" if shell
                  else f"file,id=wdpipe1,path={out}/hvc1.txt") for a in args]
cold = "--cold" in sys.argv
if not cold:
    # -snapshot: the restored RAM only matches the pristine disk
    args += ["-incoming", f"file:wdstate:{state}", "-snapshot"]
t0 = time.time()
p = subprocess.Popen(args)
q = snap.QMP(qmp)
if "--cont" in sys.argv:
    while q.cmd("query-migrate").get("status") != "completed":
        time.sleep(0.5)
    q.cmd("cont")
    print(f"{time.time()-t0:5.0f}s cont", flush=True)
if shell:
    sh = socket.socket(socket.AF_UNIX)
    for _ in range(100):
        try:
            sh.connect(shsock); break
        except OSError:
            time.sleep(0.2)
    sh.settimeout(1.0)
    if cold:   # wait for the guest to boot ("snapshot ready" marks the app settled)
        while b"webdroid: snapshot ready" not in open(f"{out}/serial.txt", "rb").read():
            time.sleep(3)
    time.sleep(5)
    # the marker only exists once the shell has *run* the line (the tty echoes it)
    sh.sendall(b"\n" + shell.encode() + b"; echo WD-SHELL-DONE-$((6*7))\n")
    buf, end = b"", time.time() + secs
    while time.time() < end and b"WD-SHELL-DONE-42" not in buf:
        try:
            buf += sh.recv(65536)
        except socket.timeout:
            pass
    print(buf.decode(errors="replace"), flush=True)
    secs = 0
for i in range(secs // 5):
    time.sleep(5)
    st = q.cmd("query-status")
    mig = q.cmd("query-migrate")
    sz = {f: os.path.getsize(f"{out}/{f}") for f in ("serial.txt", "hvc0.txt", "hvc1.txt") if os.path.exists(f"{out}/{f}")}
    print(f"{time.time()-t0:5.0f}s status={st.get('status')} running={st.get('running')} mig={mig.get('status')} {sz}", flush=True)
q.cmd("quit"); p.wait(20)
