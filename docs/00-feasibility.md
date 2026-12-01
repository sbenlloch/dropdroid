# 00 — Feasibility study

*Research date: 2026-12-01. This is the evidence base for the whole project.*

## The question

Can we build a **static** web app (no backend, all compute in the client) that
lets a user **drag & drop any APK and run it for real**, on an **ARM** Android,
inside a selectable **device frame** (Pixel-class) with correct screen/orientation?

## Core finding: an APK is not self-contained

A `.apk` contains Dalvik/ART bytecode (DEX) and resources. To execute it you need:

- the **ART runtime** (or Dalvik on old Android),
- the **Android framework** services: `system_server`, `SurfaceFlinger` (display
  compositing), `Binder` (IPC), `WindowManager`, `PackageManager`, …,
- frequently, **native ARM `.so`** libraries bundled in the APK.

**Conclusion:** "run just the APK, not a whole system" is impossible. Running an
APK *for real* requires a running Android. The realistic product is therefore:
*boot a real ARM Android in the browser, dress it as the chosen device, and make
APK install feel like drag-and-drop.*

## Survey of approaches

| Approach | Example | Runs real modern APKs? | Static / client-only? | Verdict |
|---|---|---|---|---|
| **Full-system emulation (ARM)** | fork of [`ktock/qemu-wasm`](https://github.com/ktock/qemu-wasm) booting ARM Android | **Yes, in principle** (old Android reliably; new = hard) | ✅ Yes | **Chosen** |
| Full-system emulation (x86) | [v86](https://github.com/copy/v86) + Android-x86 | Caps at **Android 4.4**; ARM apps need proprietary translation | ✅ Yes | Rejected — not realistic |
| App-runtime reimplementation | [winedroid](https://github.com/sohzm/winedroid), [apk.js](https://caofangkuai.github.io/apk.js/) | ❌ Only trivial apps; no native libs, no Play Services | ✅ Yes | Rejected — can't run real apps |
| Cloud streaming | BrowserStack, Appetize | ✅ Anything | ❌ Needs a server | Rejected — violates static rule |

### Why ARM, not x86

x86 Android (via v86) would need Intel's **`libhoudini`** (or `ndk_translation`)
to run ARM native libraries — and
[libhoudini is proprietary](https://commonsware.com/blog/2013/11/21/libhoudini-what-it-means-for-developers.html),
not legally redistributable. An **AArch64 guest runs ARM APKs natively**, so the
translation problem disappears entirely. This is the decisive reason for ARM.

## The chosen engine: `ktock/qemu-wasm`

Kohei Tokunaga (NTT) built a WebAssembly port of QEMU with a real **TB→Wasm JIT**
TCG backend (FOSDEM 2025). Key facts:

- Supports **x86_64, AArch64, RISCV64** guests.
- Has booted Linux in-browser (Alpine x86_64, Raspberry Pi).
- Uses a 32-bit memory model; single-threaded guest execution today.
- Lazy, **range-fetched** disk images (good for serving a big image statically).

We **fork and extend** it rather than writing an emulator from scratch — writing
an ARM64 emulator from zero would be irrational. "From scratch" in this project
means the **product, UX and Android integration**, which don't exist anywhere.

Sources: [ktock/qemu-wasm](https://github.com/ktock/qemu-wasm) ·
[FOSDEM 2025 slides](https://archive.fosdem.org/2025/events/attachments/fosdem-2025-6290-running-qemu-inside-browser/slides/238760/slides_1dDtpcS.pdf) ·
[qemu-arm patch series](https://lists.gnu.org/archive/html/qemu-arm/2025-04/msg00153.html)

## Booting Android on ARM QEMU — what's known

- Classic path: upstream QEMU **`-M virt -cpu cortex-a72`** with a kernel + GSI,
  or the Android emulator's **`ranchu`** machine (a downstream QEMU fork). On
  arm64, `ranchu` is based on `mach-virt`.
- **Modern Android is finicky even on native QEMU.** The
  [AOSP `fvpbase` README](https://android.googlesource.com/device/generic/goldfish/+/refs/heads/android13-release/fvpbase/README.md)
  notes that for Android 13 *no released QEMU boots to GUI* due to MTE bugs — a
  dev build is required.
- Older arm64 Android (10–12) boots more reliably. See
  [Linaro "Run Android using QEMU"](https://linaro.atlassian.net/wiki/spaces/QEMU/pages/29464068097/Run+Android+using+QEMU)
  and [Fedora: Running Android in QEMU on aarch64](https://fedoraproject.org/wiki/Architectures/AArch64/Running_Android_in_QEMU_on_aarch64).

**Implication:** start with older arm64 Android to prove the pipeline; push toward
newer (Pixel-9-era) only as a stretch, accepting it may not reach usable speed.

## Risk assessment

| Risk | Severity | Mitigation |
|---|---|---|
| Android won't boot in WASM-QEMU at all | **High** | Gate 2 proves it early on an old, known-good image before any polish |
| Too slow to be usable | **High** | snapshot/restore, smaller guest, GPU offload; set expectations |
| Cross-origin isolation on static hosts | Medium | host with header support (Netlify/CF Pages) or service-worker COEP shim |
| Image size / download | Medium | range-fetched static chunks |
| GPLv2 / proprietary-component compliance | Medium | engine as submodule; never bundle GMS/houdini |

## Decision

Proceed with **ARM full-system emulation via a fork of `ktock/qemu-wasm`**, fully
static, gated on two proof-of-concept milestones (boot Alpine arm64 → boot real
ARM Android). Device-skin/UX layer is decoupled and delivers value regardless of
which Android version boots.
