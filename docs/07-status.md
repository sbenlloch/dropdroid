# 07 — Build status & milestones

## ✅ Gate 1 — PASSED (2026-12-01)

**A real AArch64 Linux boots and is interactive, 100% client-side in the browser.**

- Engine: `qemu-system-aarch64` compiled to WebAssembly from our fork of
  `ktock/qemu-wasm` (63 MB `.wasm`), running in Chrome.
- Guest: Raspberry Pi arm64 Linux kernel **6.1.21-v8** + busybox rootfs, booted
  via `-M raspi3ap -nographic` over a serial console (xterm-pty), guest ~25 MB
  preloaded with emscripten `file_packager`.
- Proof (typed into the in-browser shell):
  ```
  ~ # uname -a
  Linux (none) 6.1.21-v8 #1 SMP PREEMPT ... aarch64 GNU/Linux
  ~ # cat /proc/cpuinfo | head -3
  processor : 0
  BogoMIPS  : 125.00
  Features  : fp asimd evtstrm aes pmull sha1 sha2 crc32 cpuid
  ```
- Cross-origin isolation (COOP/COEP) works → `SharedArrayBuffer` available;
  keyboard input reaches the guest; the shell echoes and runs commands.
- Screenshot: [`images/gate1-aarch64-boot.jpg`](images/gate1-aarch64-boot.jpg)

### What this proves
The AArch64 TCG→Wasm engine runs in-browser at usable speed for a console Linux.
This is the foundation; it does **not** yet include graphics or Android.

### How to reproduce
Prereqs: Docker **with buildx** (see `scripts/build-wasm.sh` header).
```bash
# 1. clone the engine fork into .build/qemu-wasm, then:
bash scripts/build-wasm.sh                 # builds qemu-system-aarch64 (.wasm)
# 2. build the raspi3ap guest pack:
docker buildx build --output=type=local,dest=.build/pack \
  .build/qemu-wasm/examples/raspi3ap/image/
# 3. package guest + serve with COOP/COEP (see .build/test-js/), open :8088
```
(Artifacts — the `.wasm`, `.data`, guest images — are large and git-ignored.)

### Notes / quirks
- `mmc1: Timeout waiting for hardware interrupt` in the log is the emulated SD
  controller polling; harmless, does not block the shell.
- Build gotchas fixed along the way:
  - BuildKit (`docker buildx`) is required (heredocs / `COPY --link`).
  - Upstream Dockerfile pulled zlib from `zlib.net`, which 404s old versions →
    patched to GitHub (`engine/patches/0001-dockerfile-zlib-mirror.patch`).
  - The QEMU source must be mounted **read-write** so meson can fetch the `dtc`
    (and other) wrap subprojects at configure time.

## ✅ Gate 2 · Step 1 — PASSED (2026-12-01): `-M virt` boots in qemu-wasm

A mainline **arm64 Linux 6.6.63** boots to userspace on QEMU's **`virt`** machine
inside qemu-wasm (verified head-less via Node, serial captured — see
`virt-boot-log.txt`): `EXT4-fs (vda): mounted ... ro` → `VFS: Mounted root` →
`Freeing unused kernel memory` → **`Run /bin/init as init process`**.

**Root cause of the earlier "virt won't boot"** (the real find): QEMU enumerating
NIC models calls `g_slist_sort`, which **traps in WASM** — `RuntimeError: null
function or function signature mismatch` in `qemu_get_nic_models →
object_class_get_list_sorted → g_slist_sort`. The fix is **`-nic none`** (exactly
what the upstream `raspi3ap`/`x86_64` examples pass, and what our browser virt
test was missing). Native QEMU boots the same kernel fine; this is WASM-specific.

### How it was confirmed without a browser (Node harness)
Running qemu-wasm under Node needed a debug build + runner (`.build/nodeout/`,
`.build/compile-node.sh`, `.build/nodeout-run.js`). Gotchas discovered, in order:
1. emscripten reads `process.argv.slice(2)`, not `Module.arguments`.
2. Non-MODULARIZE `out.js` does `var Module = typeof Module!='undefined'?Module:{}`
   — under Node's CommonJS wrapper that **shadows the global**, silently dropping
   all incoming config. Fix: build with `-sMODULARIZE=1 -sEXPORT_NAME=…` and call
   the exported factory with the Module object.
3. qemu-wasm needs **`-sPROXY_TO_PTHREAD=1`** to actually run its main loop/guest;
   MEMFS is shared across threads, so a main-thread `preRun` still loads the guest.
4. Then `-nic none` clears the NIC trap and it boots.

The **browser** virt test is staged with the same `-nic none` fix
(`.build/test-virt/`) for re-verification when Chrome is available.

> ⚠️ Correction to the display spike (docs/08): the SDL test's black canvas was
> likely compounded by this same NIC trap (that test also lacked `-nic none`),
> not only the OffscreenCanvas issue. Re-test the display path WITH `-nic none`.

## ✅ Gate 2 · Step 1b — guest framebuffer works in qemu-wasm (2026-12-01)

Booting `-M virt` **with `-device virtio-gpu-pci`** under Node, the guest's whole
graphics stack comes up (dmesg):
```
[drm] pci: virtio-gpu-pci detected at 0000:00:01.0
[drm] Initialized virtio_gpu 0.1.0 0 for 0000:00:01.0 on minor 0
Console: switching to colour frame buffer device 160x50
virtio-pci 0000:00:01.0: [drm] fb0: virtio_gpudrmfb frame buffer device
```
So **QEMU emulates virtio-gpu and the guest renders to `/dev/fb0`** — the engine
is producing framebuffer content. Everything upstream of the display is proven:
ARM64 engine (Gate 1), `virt` boot (Step 1), virtio-gpu + fbcon (here), and SDL
compiles/links to WASM (spike). **The only remaining unknown is the browser-side
canvas plumbing** (SDL → OffscreenCanvas → `<canvas>`), which needs Chrome to
verify.

## ✅ Gate 2 · Step 2 — PASSED (2026-12-01): framebuffer renders to `<canvas>`

**A real ARM64 Linux framebuffer is drawn to an HTML `<canvas>` in the browser,
100% client-side, with the page fully responsive.** See
[`images/gate2-wasmfb-display.jpg`](images/gate2-wasmfb-display.jpg): the `-M virt`
guest's virtio-gpu console (four Tux logos, kernel boot log, `Run /bin/init`,
`Please press Enter…`) rendered pixel-for-pixel.

SDL under qemu-wasm froze the page (emscripten SDL2 wants the main thread; QEMU's
loop runs on a pthread). The fix is a **custom `wasmfb` display backend** that
exploits the shared-memory heap: a `DisplayChangeListener` publishes the
virtio-gpu surface's heap offset, and the page reads it from `HEAPU8` and
`putImageData`s it — no SDL, no GL. Full write-up and the "why" in
[`docs/09-display-blocker.md`](09-display-blocker.md); engine changes in
`engine/patches/0002-wasmfb-display-backend.patch`; build recipe in
`scripts/build-wasm-display.sh`.

## ✅ Gate 2 · Step 3 — PASSED (2026-12-01): interactive graphical Linux in-browser

**Keyboard input works end-to-end.** Typed `uname -a` on the canvas and got
`Linux (none) 6.6.63 … aarch64 GNU/Linux` back, rendered on the canvas — see
[`images/gate2-interactive-uname.jpg`](images/gate2-interactive-uname.jpg). The
full loop is 100% client-side: canvas `keydown` → shared-heap ring → `wasmfb`
drain (on the QEMU pthread) → `virtio-keyboard` → guest VT → shell → `virtio-gpu`
→ shared heap → canvas.

- `ui/wasmfb.c` gained a single-producer/single-consumer **input ring** in shared
  memory (`wasmfb_get_input()`), drained in `dpy_refresh` via
  `qemu_input_event_send_key_qcode` / `qemu_input_queue_abs` / `_btn`. Keyboard +
  absolute pointer (tablet) are wired; the page maps `KeyboardEvent.code` →
  QKeyCode and writes guest-pixel pointer coords.
- Guest kernel rebuilt with **`CONFIG_VIRTIO_INPUT`** (+ evdev) — the arm64
  defconfig omitted it, so events had no driver. Recipe: `guest/virt-kernel.Dockerfile`.
- Args add `-device virtio-keyboard-pci -device virtio-tablet-pci`.

## ✅ Phase 4 · Product polish + APK inspector — DONE (2026-12-02)

Interface/branding/readability pass on the product (verified in Chrome):
- **Branding**: Dropdroid robot mark (`web/public/brand.svg`) as logo + favicon,
  gradient wordmark, tagline, engine tag; page title/description/theme-color.
- **Readability** (the console text was tiny): a **Screen-size zoom** control
  (60–200%) enlarges the guest — the real ARM64 kernel console is now legible;
  the viewport scrolls when zoomed. Evidence `images/product-ui-zoom.jpg`.
- **Presentation mode**: a Present button hides all chrome, centers the device,
  requests fullscreen (Esc/Exit to leave).
- **Boot UX**: download/boot overlay (spinner + status) auto-hidden on first
  frame; HUD chips (engine, resolution·dpi, live status); richer status bar;
  guest-log Copy/Clear; controls lock after a real boot (emscripten can't re-init).
- **APK inspector** (`web/src/apk/inspect.ts`): drop **or pick** an APK → a real,
  client-side compatibility report (native ABIs, **arm64-v8a = runs natively**,
  dex count, packed/unpacked size). No backend, no Android needed. Validated
  against a real 54 MB Jetpack-Compose APK (**a sample app** in `apks/`): arm64-v8a ✓
  + armeabi-v7a/x86_64/x86, 6 dex, 361 entries — matches `unzip`. So user APKs can
  be vetted today; actual install still waits on the Android guest.

## ✅ Phase 4 · Product integration — DONE (2026-12-01): real engine in the device UI

**The `wasmfb` engine is now wired into the product frontend** (`web/`). Picking a
device (Pixel 9) and pressing **Boot** loads `qemu-system-aarch64` (wasmfb) and
renders the live ARM64 guest **inside the Pixel 9 bezel**, 100% client-side, with
keyboard + pointer forwarded from the framed canvas. Evidence:
[`images/gate2-product-pixel9.jpg`](images/gate2-product-pixel9.jpg) — the boot
console (Tux logos + kernel log) rendered, letterboxed in the portrait frame;
GUEST LOG shows the engine running; status bar reads "Pixel 9 (class) running
(qemu-wasm)".

- `web/src/engine/qemu.ts` — real `QemuEngine implements GuestEngine`: loads
  `/engine/{load.js,out.js,*.wasm,*.worker.js,*.data}`, runs the framebuffer rAF
  loop (`_wasmfb_get_info` → BGRX→RGBA → `putImageData`) and the input ring
  (`_wasmfb_get_input`, keydown/keyup/mouse → shared-heap ring). Ported from the
  proven `.build/test-gpu/fb.html` bridge.
- `web/src/main.ts` — auto-selects `QemuEngine` when the engine drop is present
  under `/engine/` (HEAD probe); falls back to `MockEngine` otherwise (`?mock`
  forces it). Device dropdown + orientation + APK drop already wired.
- **Dev-server caveat (important):** Vite's **dev** server refuses to transform a
  `/public` file as an ES module (`import('/engine/out.js')` fails with "This file
  is in /public …"). The engine only loads from a **production build** — run
  `npm run build && npm run preview` (preview serves `/public` statically; the
  `@vite-ignore` runtime import then just fetches the static `out.js`). This is
  also the real static-deployment path.
- Engine drop (`web/public/engine/`, ~108 MB) is git-ignored — rebuild with
  `scripts/build-wasm-display.sh` + the guest kernel/rootfs, then copy the five
  artifacts in. The frontend source is committed; the binaries are not.

## 🔬 Android frontier — architecture corrected + kernel prepared (2026-12-01)

Investigated the Android boot path on native qemu (Docker container `wd-android`,
`qemu-system-arm` + `qemu-system-aarch64`, TCG). **Key finding: GSI / emulator
system images do NOT run on our engine** (upstream `-M virt` lacks the goldfish/
`ranchu` devices → no display/GPU; Cuttlefish hangs on Linux-only host daemons).
Full write-up + sources in [`docs/03-android-image.md`](03-android-image.md).

**Corrected, viable architecture:** run Android **in a container** (Redroid /
Waydroid) on an **ARM64 Linux guest** — which our engine already boots graphically
and interactively. Android then shares the guest kernel and runs ARM-native (no
second-level CPU emulation). This needs the **binder ABI in the guest kernel**.

Done this pass:
- Native qemu toolchain validated: our existing guest boots to console under
  native TCG in seconds (baseline; confirms image + flow).
- Guest kernel **rebuilt with the Android container ABI** —
  `CONFIG_ANDROID_BINDER_IPC`/`BINDERFS` (+ namespaces, cgroups, overlayfs,
  dmabuf-heaps), with a **build-time assertion** the symbols stuck.
  Recipe: [`guest/virt-kernel.Dockerfile`](../guest/virt-kernel.Dockerfile);
  verify: `grep -E 'ANDROID|BINDERFS|USER_NS' .build/virt-kernel/out2/kernel.config`.
- **Binder ABI confirmed LIVE in the running guest** (not just configured): boot
  log [`virt-binder-log.txt`](virt-binder-log.txt) shows `mount -t binder` creating
  all four Android nodes — `binder`, `binder-control`, `hwbinder`, `vndbinder` —
  and `binder` registered in `/proc/filesystems`. These are exactly the nodes
  Android's `servicemanager`/`hwservicemanager`/`vndservicemanager` open. The
  Redroid/Waydroid kernel prerequisite is **proven** on our ARM64 guest.

### 🚀 Android 12 userspace BOOTS on our kernel (2026-12-02)

Ran the real experiment (`scripts/redroid-native-boot.sh`): exported the arm64
**Redroid Android 12** image, built an ext4 from it unprivileged (`mke2fs -d`), and
booted it with our binder-enabled kernel under **native TCG**. Android got
remarkably far:
- `init` first **and** second stage ✓; product props set (`ro.product.model =
  redroid12_arm64_only`).
- `class_start main` **succeeded**; services up: `hwservicemanager`, `apexd`,
  `statsd`, `media.swcodec`, `wificond`, `ril-daemon`, …
- **`zygote` started** (the app runtime) ✓ · **`surfaceflinger` started** ✓
- **binder IPC live** between Android services (`binder: transaction …`).

So a real Android userspace runs ARM-native on our guest kernel — the architecture
is proven. **Blocker:** `vendor.hwcomposer-2-1` (the display HAL) exits, cascading
a surfaceflinger/zygote restart — i.e. the GPU/display HAL, exactly the known hard
part. Next iteration sets `androidboot.redroid_gpu_mode=guest` (software renderer,
no real GPU) and gives it a DRM node (our virtio-gpu).

### 🧱 The display HAL is the precise blocker (2026-12-02)

Iterated the native boot three ways — headless, `androidboot.redroid_gpu_mode=guest`,
virtio-gpu 2D (`-device virtio-gpu-pci`), and GL (`-device virtio-gpu-gl-pci
-display egl-headless` + software mesa/llvmpipe). **In every case `vendor.hwcomposer-2-1`
exits status 1**, cascading a SurfaceFlinger→zygote restart loop; Android never
reaches `sys.boot_completed`.

Root cause, confirmed: **redroid's display HAL needs GLES, which needs virgl, and
the stock Ubuntu `qemu-system-aarch64` (8.2.2) is NOT built with virglrenderer/EGL**
(`ldd` shows no virgl/EGL; `-display egl-headless` → "no drm render node available",
and the guest virtio-gpu always reports `-virgl`, `cap sets: 0`). SurfaceFlinger's
RenderEngine + hwcomposer fundamentally require a GL/GLES context, which this
environment can't provide to the guest.

**This is the make-or-break frontier the plan always flagged.** Paths forward
(each substantial):
1. **Native proof**: rebuild qemu **with `--enable-virglrenderer`** + a software GL
   render node (llvmpipe/vgem). Then redroid's hwcomposer should get GLES and
   Android should reach the launcher — provable on native TCG.
2. **WASM product**: our current engine uses a **2D** virtio-gpu (`wasmfb`). Android
   needs the **virgl path → WebGL** (qemu-wasm's GL backend). That's a major engine
   addition beyond `wasmfb`, and the real remaining work to show Android in-browser.
3. **Alternative**: Waydroid (LineageOS + its own Wayland/`gbm` stack under a `cage`
   compositor) may have different/lighter display needs than redroid's hwcomposer.

What is already proven and not in doubt: a real **ARM-native Android 12 userspace
runs on our guest kernel** (init → zygote → SurfaceFlinger, binder IPC live). The
only missing piece is the GPU/GLES plumbing for the compositor.

### 🔧 Option 1 in progress: virgl-capable qemu built (2026-12-02)

Took the "native proof" path. Built **`qemu-system-aarch64` 9.1.0 WITH
`--enable-virglrenderer --enable-opengl`** (`guest/qemu-virgl.Dockerfile`, image
`qemu-virgl:latest`; `ldd` confirms virglrenderer + epoxy + gbm linked). qemu's
`egl-headless` **requires a real DRM render node** (no surfaceless/llvmpipe
fallback, confirmed on 9.1).

Render-node routes tried on this host (NVIDIA RTX 3060 only GPU):
- **`vkms`** (virtual KMS) — dead end: exposes only a primary node, **no render
  node**, and loading it made the desktop compositor switch to it (disruptive).
  Not usable.
- **Manual NVIDIA passthrough** (`scripts/redroid-virgl-boot.sh MANUAL=1`) — got
  the GPU seen in-container (`10de:2487`), loaded the NVIDIA GBM backend, but qemu's
  `egl-headless` calls `eglGetDisplay` assuming **Mesa's** GBM platform; on NVIDIA
  it returns `EGL_NO_DISPLAY`. Compounded by a **driver version mismatch** on this
  box: kernel module `580.178.04` vs userspace libs `580.196.07` — a driver update
  whose matching kernel module **only loads after a reboot**. NVIDIA EGL won't init
  cleanly until they match.

**Unblock = reboot** (aligns the NVIDIA kernel/userspace versions), then the
cleanest path is the **NVIDIA Container Toolkit** (sets up the GBM backend + EGL
vendor the way qemu expects):
```
sudo apt-get install -y nvidia-container-toolkit
sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker
USE_GPUS=1 bash scripts/redroid-virgl-boot.sh
```
The whole native-proof boot is wired in `scripts/redroid-virgl-boot.sh` (builds the
image, assembles GPU flags, boots redroid on the binder kernel with
`virtio-gpu-gl` + GLES, greps for `boot_completed`). Ready to run one-shot after a
reboot.

Note for the WASM product (still true): even once native Android reaches the
launcher via virgl, the browser engine needs the **virgl → WebGL** path
(qemu-wasm GL backend) rather than our current 2D `wasmfb` — that remains the real
remaining product work.
2. Display: run Waydroid under a tiny compositor (`cage`) painting to the guest
   framebuffer our `wasmfb` backend already mirrors to `<canvas>` — **reuses the
   proven Gate-2 path**. Input already wired (virtio-tablet = touch).
3. **Speed is the real risk**: full Android userspace under TCG-in-WASM may be
   slow/laggy; validate on native TCG first, then WASM.
4. **Phase 3 APK channel**: once Android runs, inject the dropped APK over
   virtio-9p/-blk and `pm install` — the drop UX is already in the product;
   `installApk()` returns "needs Android guest" until then.

---

## ✅ Android 12 boots without GPU; the browser pipeline is complete (2026-12-03)

The virgl/NVIDIA path above turned out to be **unnecessary**. redroid's
`gpu_mode=guest` renders in software. Its `hwcomposer.redroid` streams frames
over a socket, and our own `wd-fbsink` copies them to the virtio-gpu
framebuffer, which the existing 2D `wasmfb` path already paints. The details
are in **[docs/10](10-android-in-browser.md)**.

**Native, under the browser's exact configuration** (TCG, 2000 MB, zram,
720×1616 @ 281 dpi, 2D virtio-gpu):

- `boot_completed` at about 66–70 s;
- the launcher is on fb0 with correct colours
  (`docs/images/android12-fbsink-native.png`);
- the a sample app APK installs ("pm install: Success").

**In the browser (Chrome, qemu-wasm, 4 vCPU MTTCG):**

- **Working:**
  - the kernel boots;
  - Android init, zram, SurfaceFlinger, the hwcomposer stream and `wd-fbsink`
    come up;
  - zygote starts and system_server reaches the PackageManager and
    service start-up.
- **Panes:**
  - the serial log, live **logcat** (`/dev/hvc0`) and an interactive **root
    shell** (`/dev/hvc1`) all work;
  - a shell check returned `uid=0(root)`, DPI 281 and timeout multiplier 20.
- **Disk:** about 450 MB is streamed lazily before system_server starts. The
  image is pre-booted and versioned.
- **Speed:** roughly 20× slower than native TCG. Zygote preloading spends
  about 80 s verifying the classes of updatable mainline modules on every
  boot, because odrefresh does not run under redroid.

**Fixed along the way** (each is described in docs/10):

- `androidboot.*` has to be passed as init argv;
- `uinputd` was restarting zygote in a loop;
- libffi and the TB-JIT glue broke on pointers above 2 GB;
- the heap contiguity needed for the 2 GB guest RAM;
- mixed chunk builds from browser caching (fixed by versioning);
- the system_server Watchdog under slowness (`ro.hw_timeout_multiplier=20`);
- the toybox `setsid` fork issue in the shell service;
- the O(n²) log console.

**Open:**

- **Zygote SIGSEGV in the browser only.** It happens in the main thread right
  after class preloading (`SEGV_MAPERR`); crash_dump cannot attach. The suspect
  is the graphics-driver warm-up, a software-GL JIT running under the wasm TCG
  backend. Experiments are running with `ro.zygote.disable_gl_preload=true` and
  with `?smp=1`.
- Boot time: compiling the mainline boot extensions (odrefresh) into the
  pre-booted image would remove the 80 s of verification per boot.


---

## ✅ Instant-on: the app is up about 10 s after pressing Boot (2026-12-04)

**Two bugs blocked the cold boot.**

The first was the ART JIT. Zygote segfaulted at the same address on every
browser boot, just past its dual-mapped JIT code cache. Turning the JIT off
(`dalvik.vm.usejit=false`) fixed it, and the app now runs AOT-compiled.

The second was that dex2oat never ran. installd invoked `dex2oat32`, which
does not exist in this arm64-only image, so the system jars and the app ran
interpreted. Setting `dalvik.vm.dex2oat64.enabled=true` fixed it.

With both fixed, the browser cold boot reaches a sample app in about 30 min.

**Instant-on** replaces that boot (details in docs/10). We compile our own
engine fork natively, boot the image with the browser's exact machine, and
save the VM once the app is up. The page restores that state from static
gzip chunks: 1.18 GB of state is a 284 MB download, decoded in under 20 s on
localhost.

**Measured in Chrome** (`?exp=instant3`):

- a sample app's home screen was on the canvas **9.1 s** after pressing Boot.
- The shell answered `ALIVE`.
- Logcat flowed, and the disk was read lazily on demand.

**Touch** works end to end: page → wasmfb → virtio-tablet → `/dev/input` →
InputDispatcher, landing at the right coordinates. It needed the guest to
create the `/dev/input` nodes itself, because redroid's container-oriented
init deletes them.

**Open:**

- UI responsiveness is about 20× slower than native. A tap that loads new
  code also streams more disk.
- The snapshot is tied to one display geometry (Pixel 9 class); other
  profiles cold-boot.
- Runtime APK install from the page is not done yet.

## ✅ Engine correctness: browser-only crashes traced to the wasm backend (2026-12-04)

**Symptom.** Some crashes happened only in the browser, never natively:

- With the ART JIT on, zygote crashed at the same address on every boot.
- After the first tap, a sample app died in `RenderThread`. The backtrace was
  inside SwiftShader's LLVM (`MachineLICM::UpdateRegPressure`), which is
  precompiled code, not JIT output.

**Method.** Two guest tools (`guest/wdtest/`, shipped in `vendor/bin`) turn
"it crashes sometimes" into a precise diff.

**`wd-isa-test`** runs 2000 seeded random A64 blocks: integer, bitfield,
branches, exclusives, NEON and FP. For each block it compares:

- the first run, when the engine interprets the fresh TB;
- a run after 1600 iterations, by which point the TB is compiled to wasm;
- the same block run under native QEMU.

**`wd-jit-test`** covers two things:

- self-modifying code: RWX, a dual memfd mapping, rewrite churn, and a
  cross-thread publish through a recycled code cache;
- a store-buffering litmus test (`str; dmb ish; ldr` on two threads, where
  r1 = r2 = 0 is forbidden).

To run them, use the adb shell panel in the page. Natively, use
`scripts/wd-restore-test.py … --shell "/vendor/bin/wd-isa-test"`.

| | before | after |
|---|---|---|
| interpreted vs compiled mismatches | 21 / 2000 blocks | **0** |
| groups of 100 blocks differing from native | 7 / 20 | **0** (bit-identical) |
| forbidden store-buffering outcomes | 97 / 100 000 | **0** |
| a sample app, 6× tap + back | dead at the 1st | **alive** |

**Bugs fixed** (engine patch 0008):

- Guest barriers (`dmb`, `ldar`/`stlr`) were compiled to `nop` in wasm TBs.
  The interpreter fenced correctly, so the ordering broke only once code got
  hot. They now emit `atomic.fence`.
- `add2_i32` and `sub2_i32` did 64-bit arithmetic, so 32-bit
  `ADDS`/`ADCS`/`CMN` lost the carry flag.
- `mulu2_i32` and `muls2_i32` didn't truncate their inputs, and `muls2` did
  an unsigned multiply.
- `extract_i32` and `sextract_i32` used 32-based shift amounts on 64-bit
  values. This broke NEON rounding shifts and bitfields.
- `clz32`/`ctz32` tested for zero on 64 bits. `ctpop_i32` and `sub2` emitted
  invalid wasm.
- `tcg_gen_gvec_cmps` stepped 8 bytes in its 32-bit lane loop, so odd lanes
  of `cmeq/cmgt… #imm` were never written. This is an upstream QEMU 8.2 bug.
  Only hosts without vector support (wasm) reach that path.

**Not an engine bug:** rewriting code *while another vCPU is executing it*
can run stale code in every QEMU, including stock 9.1. QEMU invalidates the
TB before the store lands, so a concurrent retranslation can read the old
bytes. Real JITs don't do this.

**Display:** SwiftShader has no native Android fence, so SurfaceFlinger
waited at most 2 s per GPU composition. It then presented half-rasterised
frames, which showed up as a "staircase" of rows. `scripts/patch-surfaceflinger.py`
raises the limit to about 69 s, and `apply-overlay.sh` applies it.

## 2026-12-08 — APK testing and speed

- `scripts/apk-test.py` installs and opens APKs on the native build of the
  engine, restoring the served snapshot (`-snapshot`: the restored RAM only
  matches a pristine disk; without it later runs read corrupted files).
  `scripts/apk-bench.sh NAME [--setprop k=v]` compares guest settings.
  8/8 test apps pass. Native passes do not measure browser speed.
- Installs: `pm.dexopt.install=verify` instead of `speed`. cpuinfo in Chrome
  went from ~11 min to ~72 s; native cold start was not worse.
- Renderer: `debug.hwui.renderer=skiavk` skips ANGLE (cold start 10-30% faster
  natively). Needs `scripts/patch-hwui.py`: SwiftShader cannot export sync-fd
  semaphores, so unpatched HWUI presents undrawn (black) buffers.
- Snapshot at 540x1212; ART JIT back on (no crash seen in the browser run).
  The individual effect of each on browser speed was not measured.
- Open: first frame of a newly installed app took 4-5 min in Chrome (before
  skiavk). RenderThread (SwiftShader) is where the time goes.

### Resources and the first frame (2026-12-09)

- Host: 20 threads, 31 GB. Engine: 4 vCPU threads (MTTCG) + 1 more worker, each
  at 57-72% CPU while an app opens; the guest has ~1.4 of 1.9 GB used, 0 swap.
  More RAM or vCPUs are not what limits it; the engine runs at ~1/4 of native
  single-thread speed (lat-test: 212 vs 822 M iter/s).
- Tried and rejected: keeping idle vCPUs busy with nice-19 loops made cross-thread
  wake-ups worse (futex ping-pong 233 -> 718 us); skipping LLVM's IR passes in
  SwiftShader (3m06 vs 3m18, noise); Subzero backend (no AArch64 support).
- SwiftShader JIT codegen level None: gallery 2m41 -> 2m16 but cpuinfo 3m06 -> 3m26 in
  Chrome (one run each): noise, so it was reverted.
- Open levers: compile wasm TBs on a spare thread (up to ~13% of vCPU time was
  spent compiling), cut per-TB dispatch cost (no direct block chaining in the
  wasm backend), Memory64 only if more than ~2 GB of guest RAM is ever needed.

### State at the end of the 2026-12-08/09 session

- Served image: `disk-20261209124942` (540x1212 snapshot, ART JIT on, installs verify
  only, HWUI on Vulkan with `patch-hwui.py`, console cursor hidden). 8/8 test apps pass
  natively; Chrome restores it in 8.5 s.
- Chrome, cpuinfo: install ~70 s; first screen 3m06-3m26 (gallery 2m16-2m41).
- Next steps, in order of expected value: (1) a profiling harness for the wasm engine
  (Node `--cpu-prof` on the engine, or Chrome traces) to split vCPU time between
  translation, interpretation and compiled code; (2) Android 13/14 redroid images through
  the same pipeline (new rootfs + snapshot; kernel already has binder); (3) Memory64
  only if more than ~2 GB of guest RAM is needed; (4) WebGPU/virgl for hardware
  rendering: weeks, no guarantee.

### 2026-12-10 — where the browser's first-app-open time goes

Native cold start of a new app is only 7-10 s (hardware); the browser's 2.5-3.5 min
is wasm-specific. Findings:
- SwiftShader HWUI shader disk cache is never populated (code_cache empty; wiping it
  changes nothing: 7.2 s either way). Sharing/pre-warming it is a dead end.
- Disabling the app ThreadedRenderer (patch-framework.py) draws classic-View apps in
  software (termux, gallery, markor, shadereditor: 2.5-6.6 s native) but BLANKS Jetpack
  Compose apps (a sample app, cpuinfo, F-Droid): opt-in only (WD_SOFTWARE_RENDER=1).
- So the browser cost is the wasm engine translating+compiling the large amount of
  guest code a fresh app first touches (ART JIT/interpret + framework + SwiftShader),
  none of which the snapshot exercised. jitStats during a browser open: ~65 s counted
  as "ms compiling", compiled-TB count climbing past 900k.
- Next lever to test (browser only): verify-install + ART JIT **off** (pure interpreter)
  may open faster than JIT on, because the interpreter is already-compiled wasm whereas
  the JIT emits new ARM code that needs fresh wasm compilation.

### 2026-12-10 — interaction fluidity is JIT-threshold bound

An already-open app is sluggish too (tap->screen ~3.6 s). jitStats during a screen
transition at the default compile threshold (jit=800): ~26M interpreted TB runs vs
~18M compiled — most of a transition runs INTERPRETED (10-50x slower), because the
transition's code rarely runs 800 times so it never gets compiled. Idle is fine
(mostly compiled, cap not hit). Lowering the threshold (?jit=50) flipped it to 53M
compiled vs 7M interpreted but spent 6.7 s compiling 222k TBs (too aggressive).
Lever: tune the compile threshold (and cap headroom) for a lower interaction latency;
find the sweet spot between interpretation cost and compile cost. Measured with the
wasmfb generation counter as a tap->settled wall-clock probe.
