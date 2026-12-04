# 10 — Android 12 in the browser: how the pieces fit

This is the working architecture for running the redroid Android 12 userspace
inside qemu-wasm in a browser tab. Each section explains a problem we hit
and how we solved it. The status and timings are in [07-status](07-status.md).

```
 page (main thread)                          qemu-system-aarch64.wasm (pthreads, 3968 MB heap)
 ─────────────────                           ─────────────────────────────────────────────────
 <canvas>  ◄── putImageData ── wasmfb  ◄──── virtio-gpu scanout (/dev/fb0) ◄── wd-fbsink ◄── hwcomposer.redroid
 pointer/keys ──► wasmfb input ring ──────► virtio-tablet / virtio-keyboard ──► /dev/input/event* ──► InputFlinger
 Kernel·QEMU pane ◄── serial (stdout) ◄──── ttyAMA0 (kernel console, init, logcat W+ via /dev/kmsg)
 Logcat pane      ◄── wdpipe ring 0 ◄────── virtconsole /dev/hvc0 ◄── logcat -v threadtime
 ADB-shell pane   ◄─► wdpipe ring 1 ◄─────► virtconsole /dev/hvc1 ◄─► root sh (setsid -cw)
 disk.json → /android/disk-<id>/ ── sync XHR ──► wdchunk block driver ──► virtio-blk /dev/vda (ext4)
```

## Boot parameters reach redroid through init's argv

redroid is built to run as a container. Its `init` reads the `androidboot.*`
settings from its own arguments (the container `CMD`), not from
`/proc/cmdline`. Inside a container, `/proc/cmdline` would belong to the host.
On a kernel cmdline, everything after `--` becomes `/init`'s argv, so we use:

```
console=ttyAMA0 root=/dev/vda rw init=/init printk.devkmsg=on -- androidboot.hardware=redroid \
  androidboot.redroid_width=W androidboot.redroid_height=H androidboot.redroid_dpi=D \
  androidboot.use_redroid_stream=1 androidboot.use_memfd=1 androidboot.redroid_gpu_mode=guest ...
```

Before this fix, none of these settings took effect: there was no frame
stream, no debug logcat, and the DPI stayed at the default.

## Display: `wd-fbsink` instead of vncserver (no GL)

`hwcomposer.redroid` never writes to a display device. With `use_redroid_stream=1`
it serves frames on `/ipc/hwcomposer.sock`. We reverse-engineered the protocol
from the binaries:

1. server → client: 64 bytes, a gralloc `private_handle_t` in the AOSP
   gralloc.default layout: `native_handle{12,1,8}`, fd, magic `0x3141592`,
   flags, size, offset, base, pid. It carries **no** width, height or stride.
   The buffer is RGBA_8888 at the display size, with stride = width.
2. server → client: 1 byte carrying the buffer fd (`SCM_RIGHTS`).
3. client → server: 1 byte plus a **release fence** fd. The hwcomposer
   `sync_wait()`s on it, which is a `poll()`, so an always-readable fd such as
   `/dev/null` counts as an already-signalled fence. **If the client never
   replies, the server sends no further frames.**

redroid's own client is `vncserver`. It imports each buffer into GLES and
reads it back with `glReadPixels` for VNC clients.
`guest/wdfb/wd-fbsink.c` replaces it: it mmaps the buffer and copies it into
`/dev/fb0`, letterboxed if the sizes differ, with no GL involved. That fb0 is the
virtio-gpu scanout, which the `wasmfb` backend paints onto the canvas. It is
a static glibc binary, so it does not depend on bionic.

`uinputd.rc` is also overridden. Without `/dev/uinput`, uinputd exits, and its
`onrestart restart zygote` would kill zygote every few seconds.

## Input

The page sends pointer events through wasmfb's input ring to QEMU's
`virtio-tablet`. That tablet reports `BTN_TOUCH` plus `ABS_X/Y` in the range
0..32767, which Android classifies as a touch device.
`vendor/usr/idc/QEMU_Virtio_Tablet.idc` makes it a direct `touchScreen`.
redroid's early-init runs `rm -rf /dev/input`, which races ueventd's coldboot,
so `wd-input.sh` re-triggers the input uevents during `on init`.

## Logcat and the ADB shell: the `wdpipe` chardev

`chardev/char-wdpipe.c` (engine patch 0005) is a QEMU character device
backed by two byte rings in the shared wasm heap:

- an output ring that the page polls every 60 ms;
- an input ring that QEMU polls every 20 ms.

The page side lives in `web/src/engine/pipes.ts`. The two channels are
`virtconsole` ports:

- `/dev/hvc0` carries `logcat -v threadtime` (`wd-logcat-hvc.sh`);
- `/dev/hvc1` runs a root shell (`wd-shell.sh`). It uses `setsid -cw`:
  without `-w`, toybox forks when the caller is already a process-group leader
  (as every init service is), and the parent exits at once.

Each pane scrolls on its own and keeps only a bounded tail of lines. The panes
never set the layout height, so a boot that prints 10,000 lines does not
lengthen the page.

## Memory: 2 GB guest in a 4 GB wasm32 heap

- QEMU on a 32-bit host caps guest RAM at 2047 MB. We use **2000 MB** and
  add 1 GB of lz4 **zram** swap, plus `ro.config.low_ram` and a PSI lmkd.
- Pointers above 2 GB broke two places in the JS glue that used signed
  arithmetic:
  - libffi's `ffi_call_js` failed with `RuntimeError: null function` in
    `helper_set_cp_reg64`;
  - the TB→wasm JIT's DataView reads went out of bounds.
  
  The fixes are in `tcg/wasm32.c` and `scripts/fix-ffi-2gb.py`.
- The guest RAM is a single `mmap` of about 2 GB, which needs one contiguous
  free block in the heap. **Adding just 2 MB of static data** (the first
  version of the wdpipe rings) made a 2000 MB request fail with
  `cannot set up guest memory`, even though 1500 MB still fit. The rings are
  therefore heap-allocated when a channel opens. Keep large buffers off the
  static data and BSS.
- Chrome does not free a tab's 4 GB `WebAssembly.Memory` right away on reload.
  Boot again in a fresh tab, or you get `could not allocate memory`.

## Disk: versioned, immutable chunk builds

`scripts/build-android-web.sh` writes each build to `disk-<id>/`:

- the `manifest.bin` index;
- the chunks `c/<i>.bin.gz`;
- the kernel `Image`.

It then points `disk.json` at that build. `wd-serve.py` serves
`disk-*` paths with `immutable` caching and `*.json` with `no-cache`.

Before this, chunk names did not change between builds while being cached
as immutable. The browser then mixed chunks from two different ext4 images,
which corrupts the filesystem silently. An earlier "zygote SIGSEGV" run was
very likely this. Builds already running keep their own `disk-<id>`, so
rebuilding while a tab is booting is safe. The two newest builds are kept.

## Instant-on: restore a running Android instead of booting it

A cold boot in the browser takes over 30 minutes, about 20 times slower than
native TCG. Most of that work is the same on every visit: kernel, init,
zygote preload, system_server, the launcher and the app's first frames. So we
do that work **once, at build time**, and ship the result.

**How it works:**

1. `scripts/build-native-engine.sh` compiles **the engine fork itself**
   (`.build/qemu-wasm`, QEMU 8.2 + our patches) for x86-64 into
   `.build/qemu-native`. The browser and the build therefore run the same
   device models and the same migration format. A stock QEMU 9.1 could not
   produce a stream that 8.2 accepts.
2. `scripts/wd-snapshot.py` boots the pre-booted image with **the browser's
   exact machine**: same `-M/-cpu/-m/-smp`, the same devices in the same order
   (so the PCI slots match), and the same virtconsoles. Chardevs are host-side
   only and are not migrated: here they are `null`, in the page they are the
   wdpipe panes.
3. The guest decides when it is ready. With `androidboot.webdroid_snapshot=1`,
   `wd-install.sh` launches the app, lets it settle, runs `sync`, drops the
   clean page cache and compacts memory, then logs `webdroid: snapshot ready`.
   The script runs `stop`, then `migrate file:state.bin`, then `quit` over QMP.
4. The disk is chunked **after** the snapshot, so RAM and disk describe the
   same moment. The state goes to `disk-<id>/state/`, in the same static
   layout as the disk (`manifest.bin` plus gzip chunks).
5. The page passes `-incoming file:wdstate:<origin>/android/disk-<id>/state`.
   `migration/wdstate.c` (engine patch 0007) is a new read-only `QIOChannel`.
   It reads the stream chunk by chunk:
   - in the browser, with sync XHR from QEMU's own thread;
   - natively, from local files with zlib, which lets us validate a snapshot.

**Keeping the stream small:**

- QEMU writes zero pages as a few bytes.
- The guest kernel runs with `init_on_free=1`, so freed memory is zero.
- Clean page cache is dropped before saving; anything still needed is
  re-read lazily from the disk chunks.
- The chunks are gzip'd.

The first snapshot of a 2000 MB guest (Android 12 with a sample app open) is
1189 MB raw and 285 MB to download.

**Limits:**

- A snapshot is valid for one display geometry (`disk.json` → `state`).
  Other device profiles, or `?cold=1`, boot normally.
- Guest clocks resume from the saved moment; Android adjusts its wall clock
  as it does after a suspend.

## Timeouts

Under emulation, Android runs about 20 times slower than on a phone, so
`ro.hw_timeout_multiplier=20` scales `system_server`'s Watchdog (60 s) and the
ANR timeouts. Android 12 reads this property as `Build.HW_TIMEOUT_MULTIPLIER`,
the setting it provides for emulators.

## Debugging aids

- `?mem=`, `?tb=`, `?smp=` and `?nopipes=1` URL parameters change the engine
  setup.
- Worker crashes are reported to the page with a stack trace, tagged
  `[wd-crash]` (`scripts/patch-worker-crash.py`).
- `POST /__log/<name>` on `wd-serve` (loopback only) saves page text to
  `.build/browser-logs/`.
- Native harness: `NOGPU=1 WD_MEM=2000M WD_W=720 WD_H=1616 WD_DPI=281 bash scripts/redroid-virgl-boot.sh`
  reproduces the browser's configuration in about 70 s and screendumps fb0.
