# `guest/` — the Android guest overlay

Everything that makes a stock **redroid Android 12 (ARM64)** image boot and talk to the
browser on top of our QEMU-wasm engine. The base image is pulled at build time; this
directory holds the kernel, the vendor overlay and the native helpers we add.

## `redroid-overlay/` — the vendor partition we graft on

| Path | What |
|---|---|
| `vendor/bin/wd-fbsink` | Pulls Android's composed frames and writes them into the shared framebuffer the page reads. |
| `vendor/bin/wd-input.sh` | Injects page pointer/key events into the guest (`uinput`). |
| `vendor/bin/wd-install.sh` | Receives an APK over the data port and runs `pm install` + launch. |
| `vendor/bin/wd-logcat-hvc.sh`, `wd-shell.sh` | Stream logcat and a root shell over the `wdpipe` channels. |
| `vendor/bin/wd-watch`, `wd-isa-test`, `wd-jit-test` | In-guest diagnostics (heartbeat, TCG correctness, JIT behaviour). |
| `vendor/etc/init/*.rc` | init rules that start the above at boot (`zz-webdroid.rc`, `uinputd.rc`, …). |
| `vendor/lib64/libwdfb.so` | Native framebuffer sink library (built from `wdfb/`). |
| `vendor/wd-low-ram.prop` | Low-memory tuning so Android fits the browser's RAM budget. |

## Kernel & engine images

- `virt-kernel.Dockerfile` — builds the **ARM64 guest kernel** with the config Android
  needs that mainline omits: `ANDROID_BINDER_IPC`, `BINDERFS`, dmabuf heaps,
  namespaces/cgroups, overlayfs, squashfs.
- `qemu-virgl.Dockerfile` — a native `qemu-system-aarch64` built **with virglrenderer +
  OpenGL**, used to prove the GPU path off-browser (see [`../docs/08-gpu.md`](../docs/08-gpu.md)).

## Native sources

- `wdfb/` — the framebuffer sink: `wd-fbsink.c` (frame pump), `wdfb.c`, `wd-watch.c`.
- `wdtest/` — micro-benchmarks and correctness probes (`isa-test`, `jit-test`, `lat-test`).
- `virgl-wasm/` — the in-progress GLES/virgl → WebGL2 shim (`glshim.c`, epoxy headers,
  patch tooling) for the browser GPU path.

Each native dir has its own `build.sh`. How the image is assembled and snapshotted:
[`../docs/03-android-image.md`](../docs/03-android-image.md) and
[`../docs/10-android-in-browser.md`](../docs/10-android-in-browser.md).
