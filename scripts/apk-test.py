#!/usr/bin/env python3
"""Install and smoke-test APKs on the WebDroid Android guest, natively and fast.

Boots ONE native guest (the same qemu-wasm fork + machine + devices the browser
uses, so a pass here predicts the browser), restores the instant-on snapshot,
then loops over APKs reusing that single boot:

  push .apk through the raw data port  ->  pm install -r -g  ->  resolve the
  launcher activity  ->  am start  ->  wait for the app to draw  ->  read
  gfxinfo frames, scan logcat for crashes, grab a framebuffer screenshot (QMP).

It is the native mirror of web/src/engine/qemu.ts installApk() + the page's
data/shell pipes (web/src/engine/pipes.ts), so the product's real install path
is what gets exercised.

Usage:
  apk-test.py [--qemu Q] [--kernel K] [--disk EXT4] [--state DIR]
              [--out DIR] [--boot-timeout S] [--settle S] [--keep] [APK ...]

With no paths it uses .build/qemu-native + the newest .build/android-web build
(disk rebuilt once to .build/apk-tests/disk.ext4 via unchunk.py) and every
apks/*.apk. Results: a table on stdout, .build/apk-tests/report.{md,json}, and
per-app logs + screenshot under .build/apk-tests/<pkg>/.
"""
import glob, hashlib, json, os, re, select, socket, struct, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import importlib
snap = importlib.import_module("wd-snapshot")

DST = "/data/local/tmp/wd-drop.apk"


# ---- guest shell over a unix socket (mirrors ShellChannel in pipes.ts) -------
class Shell:
    def __init__(self, path):
        self.s = _connect(path)
        self.s.setblocking(False)
        self.buf = b""
        self.id = 1000
        self._primed = False

    def _drain(self, timeout):
        end = time.time() + timeout
        while time.time() < end:
            r, _, _ = select.select([self.s], [], [], max(0, end - time.time()))
            if r:
                try:
                    d = self.s.recv(65536)
                except (BlockingIOError, InterruptedError):
                    continue
                if d:
                    self.buf += d

    def _wait(self, pat, timeout):
        end = time.time() + timeout
        while True:
            m = pat.search(self.buf)
            if m:
                return m
            if time.time() >= end:
                return None
            self._drain(min(1.0, end - time.time()))

    def _write(self, text):
        self.s.sendall(text.encode())

    def prime(self):
        if self._primed:
            return
        self._primed = True
        self.id += 1
        i = self.id
        self.buf = b""
        self._write(f" set +o emacs; set +o vi; stty cols 4000 2>/dev/null; echo WD:$(({i})):P\n")
        self._wait(re.compile(rf"WD:{i}:P".encode()), 30)
        time.sleep(0.2)

    def exec(self, cmd, timeout=120):
        self.prime()
        self.id += 1
        i = self.id
        self.buf = b""
        self._write(f" echo WD:$(({i})):B; {cmd}; echo WD:$(({i})):$?\n")
        m = self._wait(
            re.compile(rf"WD:{i}:B\r?\n(.*?)WD:{i}:(\d+)".encode(), re.S), timeout)
        if not m:
            return (-1, "<timeout>")
        return (int(m.group(2)), m.group(1).replace(b"\r", b"").decode("utf-8", "replace"))


# ---- raw data port: stream file bytes the guest head -c's into a path --------
class DataPort:
    def __init__(self, path):
        self.s = _connect(path)

    def send(self, data):
        self.s.sendall(data)


def _connect(path, tries=150):
    for _ in range(tries):
        try:
            s = socket.socket(socket.AF_UNIX)
            s.connect(path)
            return s
        except OSError:
            time.sleep(0.2)
    raise SystemExit(f"could not connect to {path}")


def upload(sh, data_sock_path, local, dst):
    """Copy a local file into the guest through the raw virtio data port."""
    size = os.path.getsize(local)
    dp = DataPort(data_sock_path)
    i = sh.id = sh.id + 1
    sh.buf = b""
    sh._write(
        f' P=$(for f in /sys/class/virtio-ports/*; do [ "$(cat $f/name)" = webdroid.data ] && echo /dev/${{f##*/}}; done);'
        f" echo WD:$(({i})):B; head -c {size} < $P > {dst}; echo WD:$(({i})):$?:$(stat -c %s {dst})\n")
    if not sh._wait(re.compile(rf"WD:{i}:B".encode()), 30):
        return (False, "shell did not answer")
    with open(local, "rb") as f:
        while True:
            chunk = f.read(256 * 1024)
            if not chunk:
                break
            dp.send(chunk)
    m = sh._wait(re.compile(rf"WD:{i}:(\d+):(\d+)".encode()), 3600)
    dp.s.close()
    if not m:
        return (False, "timeout")
    rc, got = int(m.group(1)), int(m.group(2))
    return (rc == 0 and got == size, f"rc={rc}, {got}/{size} bytes")


# ---- QMP (framebuffer screenshots) ------------------------------------------
def screendump(qmp, ppm_path):
    try:
        qmp.cmd("screendump", filename=ppm_path)
        return os.path.exists(ppm_path) and os.path.getsize(ppm_path) > 0
    except Exception as e:
        return False


def swap_red_blue(image):
    r, g, b = image.convert("RGB").split()
    from PIL import Image
    return Image.merge("RGB", (b, g, r))


def ppm_to_png(ppm, png):
    try:
        from PIL import Image
        # wd-fbsink writes raw RGBA rows into a BGRX framebuffer (the page
        # swizzles on the GPU), so a screendump has red and blue swapped
        swap_red_blue(Image.open(ppm)).save(png)
        os.remove(ppm)
        return png
    except Exception:
        return ppm


def package_from_path(path):
    """Package name from an install dir: /data/app/~~x==/<pkg>-y==/."""
    m = re.search(r"/data/app/[^/]+/([\w.]+)-[^/]*/", path)
    return m.group(1) if m else None


def total_time(am_output):
    """Cold start in ms as reported by `am start -W`."""
    m = re.search(r"TotalTime:\s*(\d+)", am_output)
    return int(m.group(1)) if m else None


def wait_time(am_output):
    m = re.search(r"WaitTime:\s*(\d+)", am_output)
    return int(m.group(1)) if m else None


def geometry(disk_json):
    """Resolution the snapshot was saved with (restoring requires it)."""
    state = json.loads(disk_json)["state"]
    return state["w"], state["h"], state["dpi"]


def is_blank(image):
    """True when the app area (without system bars) is one flat colour."""
    w, h = image.size
    area = image.crop((0, h // 10, w, h - h // 8)).convert("RGB")
    return all(low == high for low, high in area.getextrema())


FATAL_RE = r"FATAL EXCEPTION|Fatal signal|ANR in | has died"

def classify(drew, foreground, crash):
    if re.search(FATAL_RE, crash):
        return "CRASH"
    if not drew:
        return "NO-FRAME"
    return "PASS" if foreground else "DREW"


def guest_sha1_matches(sh, local, remote):
    with open(local, "rb") as f:
        expected = hashlib.file_digest(f, "sha1").hexdigest()
    return expected in sh.exec(f"sha1sum {remote}", timeout=600)[1]


def replace_file(sh, datasock, local, remote):
    """Try a patched guest file without rebuilding the image."""
    staged = "/data/local/tmp/wd-mount-" + os.path.basename(remote)
    ok, detail = upload(sh, datasock, local, staged)
    if not ok:
        sys.exit(f"mount: upload failed ({detail})")
    rc, out = sh.exec(f"chmod 644 {staged}; chcon u:object_r:system_file:s0 "
                      f"{staged} 2>/dev/null; mount --bind {staged} {remote}")
    if rc:
        sys.exit(f"mount: {out}")


def restart_android(sh):
    """Restart zygote so every process maps the replaced files."""
    sh.exec("setprop sys.boot_completed 0; setprop ctl.restart zygote")
    deadline = time.time() + 600
    while "booted" not in sh.exec(
            "[ $(getprop sys.boot_completed) = 1 ] && echo booted", 30)[1]:
        if time.time() > deadline:
            sys.exit("android did not come back after the restart")
        time.sleep(5)
    time.sleep(30)


# ---- one APK ----------------------------------------------------------------
def test_apk(sh, data_path, qmp, apk, outdir):
    name = os.path.basename(apk)
    os.makedirs(outdir, exist_ok=True)
    r = {"apk": name, "size_mb": round(os.path.getsize(apk) / 1e6, 1)}
    t0 = time.time()

    ok, detail = upload(sh, data_path, apk, DST)
    r["upload"] = detail
    if not ok:
        r["result"] = "UPLOAD-FAIL"
        return r
    r["upload_s"] = round(time.time() - t0, 1)
    if not guest_sha1_matches(sh, apk, DST):
        r["result"] = "UPLOAD-CORRUPT"
        return r

    sh.exec("logcat -c -b main -b crash 2>/dev/null")

    def pm_install():
        rc, out = sh.exec(f"pm install -r -g -d {DST}", timeout=30 * 60)
        with open(os.path.join(outdir, "install.txt"), "a") as f:
            f.write(out + "\n")
        hit = re.search(r"(Success|Failure \[[^\]]*\]|Error:[^\n]*)", out)
        return out, (hit.group(1) if hit else (out.strip().splitlines() or [""])[-1][:120])

    ti = time.time()
    out, msg = pm_install()
    sh.exec(f"rm -f {DST}")
    r["install_s"] = round(time.time() - ti, 1)
    r["install_msg"] = msg
    if "Success" not in out:
        r["result"] = "INSTALL-FAIL"
        with open(os.path.join(outdir, "logcat.txt"), "w") as f:
            f.write(sh.exec("logcat -d -b main -b crash -t 300 2>/dev/null")[1])
        return r

    # newest install dir: also right when the app was already installed
    newest = sh.exec("ls -td /data/app/*/*/ | head -1")[1]
    pkg = package_from_path(newest)
    if not pkg:
        r["result"] = "NO-PACKAGE"
        return r
    r["pkg"] = pkg

    act = sh.exec(
        f"cmd package resolve-activity --brief -c android.intent.category.LAUNCHER {pkg} | tail -1")[1].strip()
    r["activity"] = act
    if "/" not in act:
        r["result"] = "NO-LAUNCHER"
        return r
    tl = time.time()
    started = sh.exec(f"am start -W -n {act} 2>&1", timeout=300)[1]
    r["cold_start_ms"] = total_time(started)
    r["wait_ms"] = wait_time(started)

    # poll gfxinfo until the app draws a frame (time-to-first-frame)
    frames, ttf = 0, None
    settle = SETTLE
    while time.time() - tl < settle:
        time.sleep(2)
        g = sh.exec(f"dumpsys gfxinfo {pkg} 2>/dev/null | grep -m1 'Total frames rendered'")[1]
        mo = re.search(r"Total frames rendered:\s*(\d+)", g)
        if mo and int(mo.group(1)) > 0:
            frames = int(mo.group(1))
            ttf = round(time.time() - tl, 1)
            break
    if frames == 0:
        # one last read after the full settle window
        g = sh.exec(f"dumpsys gfxinfo {pkg} 2>/dev/null | grep -m1 'Total frames rendered'")[1]
        mo = re.search(r"Total frames rendered:\s*(\d+)", g)
        frames = int(mo.group(1)) if mo else 0
    r["frames"] = frames
    r["ttf_s"] = ttf

    resumed = sh.exec("dumpsys activity activities | grep -m1 mResumedActivity")[1].strip()
    r["foreground"] = pkg in resumed

    # only this app's fatal records (F-level), not other processes' warnings
    crash = sh.exec(
        f"logcat -d -b crash -t 300 2>/dev/null | grep -E ' F ' | grep -iE '{re.escape(pkg)}|FATAL|Fatal signal' | head -8")[1].strip()
    fatal = sh.exec(
        f"logcat -d -b main -t 500 2>/dev/null | grep -m3 -iE 'FATAL EXCEPTION.*{re.escape(pkg)}|ANR in {re.escape(pkg)}|Process {re.escape(pkg)} .*has died'")[1].strip()
    r["crash"] = (crash + ("\n" + fatal if fatal else "")).strip()[:1000]

    drew = frames > 0
    ppm = os.path.join(outdir, "frame.ppm")
    if qmp and screendump(qmp, ppm):
        png = ppm_to_png(ppm, os.path.join(outdir, "frame.png"))
        r["screenshot"] = os.path.relpath(png, ROOT)
        from PIL import Image
        drew = not is_blank(Image.open(png))  # ground truth: the composited screen

    with open(os.path.join(outdir, "logcat.txt"), "w") as f:
        f.write(sh.exec("logcat -d -b main -t 1500 2>/dev/null")[1])

    r["drew"] = drew
    r["result"] = classify(drew, r["foreground"], r["crash"])
    r["total_s"] = round(time.time() - t0, 1)
    return r


SETTLE = 40


def main():
    global SETTLE
    a = sys.argv[1:]

    def opt(flag, default):
        if flag in a:
            i = a.index(flag)
            v = a[i + 1]
            del a[i:i + 2]
            return v
        return default

    qemu = opt("--qemu", os.path.join(ROOT, ".build/qemu-native/qemu-system-aarch64"))
    out = opt("--out", os.path.join(ROOT, ".build/apk-tests"))
    boot_timeout = int(opt("--boot-timeout", "240"))
    SETTLE = int(opt("--settle", str(SETTLE)))
    props = []
    while "--setprop" in a:
        props.append(opt("--setprop", ""))
    mounts = []
    while "--mount" in a:
        mounts.append(opt("--mount", "").split("=", 1))
    keep = "--keep" in a
    if keep:
        a.remove("--keep")

    builds = sorted(glob.glob(os.path.join(ROOT, ".build/android-web/disk-*")))
    build = builds[-1] if builds else None
    kernel = opt("--kernel", os.path.join(build, "Image") if build else "")
    disk = opt("--disk", os.path.join(out, "disk.ext4"))
    state = opt("--state", os.path.join(build, "state") if build else "")

    apks = a if a else sorted(glob.glob(os.path.join(ROOT, "apks/*.apk")))
    if not apks:
        sys.exit("no APKs given and apks/ is empty")
    for p in (qemu, kernel, disk, state):
        if not p or not os.path.exists(p):
            sys.exit(f"missing: {p!r} (disk must be unchunked; see --disk)")

    os.makedirs(out, exist_ok=True)
    serial = os.path.join(out, "serial.txt")
    logcat = os.path.join(out, "logcat-port.txt")
    shsock = f"/tmp/wd-apk-sh-{os.getpid()}.sock"
    datasock = f"/tmp/wd-apk-data-{os.getpid()}.sock"
    qmp_path = f"/tmp/wd-apk-qmp-{os.getpid()}.sock"
    for f in (serial, logcat):
        if os.path.exists(f):
            os.remove(f)

    with open(os.path.join(ROOT, ".build/android-web/disk.json")) as f:
        size = geometry(f.read())
    args = snap.qemu_args(qemu, kernel, disk, serial, qmp_path, *size)
    args = [x.replace("null,id=wdpipe0", f"file,id=wdpipe0,path={logcat}")
             .replace("null,id=wdpipe1", f"socket,id=wdpipe1,path={shsock},server=on,wait=off")
             .replace("null,id=wdpipe2", f"socket,id=wdpipe2,path={datasock},server=on,wait=off")
            for x in args]
    # -snapshot: the restored RAM only matches the pristine disk, so guest
    # writes must be thrown away or the next run reads corrupted files
    args += ["-incoming", f"file:wdstate:{state}", "-snapshot"]

    print(f"== booting guest (restore) ==\n  qemu   {qemu}\n  kernel {kernel}\n  disk   {disk}\n  state  {state}", flush=True)
    # the fork links libslirp even with -nic none; a copy sits next to the binary
    env = dict(os.environ)
    libs = os.path.join(os.path.dirname(qemu), "libs")
    if os.path.isdir(libs):
        env["LD_LIBRARY_PATH"] = libs + os.pathsep + env.get("LD_LIBRARY_PATH", "")
    p = subprocess.Popen(args, env=env)
    try:
        q = snap.QMP(qmp_path)
        sh = Shell(shsock)
        # the guest shell answers once the restored VM is running
        print("== waiting for the guest shell ==", flush=True)
        t0 = time.time()
        while True:
            if p.poll() is not None:
                sys.exit(f"qemu exited early ({p.returncode}); see {serial}")
            if time.time() - t0 > boot_timeout:
                sys.exit(f"guest shell never answered; see {serial}")
            rc, o = sh.exec("getprop sys.boot_completed; echo RDY", timeout=10)
            if "RDY" in o:
                print(f"  shell up after {time.time()-t0:.0f}s (boot_completed={o.split()[0] if o.split() else '?'})", flush=True)
                break
            time.sleep(2)

        for local, remote in mounts:
            replace_file(sh, datasock, local, remote)
        if mounts:
            restart_android(sh)
        for prop in props:
            key, _, value = prop.partition("=")
            sh.exec(f"setprop {key} '{value}'")
        results = []
        for apk in apks:
            print(f"\n==> {os.path.basename(apk)}", flush=True)
            pkgdir = os.path.join(out, os.path.basename(apk).replace(".apk", ""))
            r = test_apk(sh, datasock, q, apk, pkgdir)
            print(f"    {r['result']}  pkg={r.get('pkg','?')} frames={r.get('frames','-')} "
                  f"cold={r.get('cold_start_ms','-')}ms install={r.get('install_s','-')}s", flush=True)
            if r.get("crash"):
                print("    crash: " + r["crash"].splitlines()[0][:120], flush=True)
            results.append(r)
    finally:
        try:
            q.cmd("quit")
        except Exception:
            pass
        try:
            p.wait(20)
        except Exception:
            p.kill()

    # report
    with open(os.path.join(out, "report.json"), "w") as f:
        json.dump(results, f, indent=2)
    lines = ["# APK smoke test — WebDroid native guest", "",
             f"_{time.strftime('%Y-%m-%d %H:%M')}, {len(results)} apps, settle {SETTLE}s_", "",
             "| App | Result | Package | Install | TTF | Frames | Fg | Note |",
             "|---|---|---|---|---|---|---|---|"]
    for r in results:
        note = r.get("install_msg", "") if r["result"] != "PASS" else ""
        if r.get("crash"):
            note = r["crash"].splitlines()[0][:60]
        lines.append(f"| {r['apk']} | **{r['result']}** | {r.get('pkg','-')} | "
                     f"{r.get('install_s','-')}s | {r.get('ttf_s','-')}s | {r.get('frames','-')} | "
                     f"{'Y' if r.get('foreground') else '-'} | {note} |")
    md = "\n".join(lines) + "\n"
    with open(os.path.join(out, "report.md"), "w") as f:
        f.write(md)
    print("\n" + md)
    npass = sum(1 for r in results if r["result"] == "PASS")
    print(f"{npass}/{len(results)} PASS  ·  report: {os.path.join(out,'report.md')}")
    if not keep:
        for s in (shsock, datasock, qmp_path):
            try:
                os.remove(s)
            except OSError:
                pass


if __name__ == "__main__":
    main()
