# 06 — Limits, risks & known issues

*Living document. Update with measured numbers as Phases 1–5 land.*

## Hard limits (set user expectations)

- **Not every APK runs.** Apps depending on Google Play Services, SafetyNet/Play
  Integrity, or specific hardware (camera, sensors, GPU features) will fail or
  misbehave. We deliberately do **not** ship GMS (proprietary, not redistributable).
- **Performance.** Full-system ARM emulation via a TCG→Wasm JIT, single-threaded
  guest execution. Expect **slow boot (seconds→minutes)** and **laggy UI**.
  *Measured boot times: TBD (fill in after Gate 2).*
- **Android version vs device skin.** A "Pixel 9" profile reproduces the
  **screen geometry + bezel**, not necessarily the Android version a real Pixel 9
  ships — newest Android at usable speed is a stretch goal (Phase 5) and may not
  be reachable.
- **Browser requirements.** Needs WASM threads + **cross-origin isolation**
  (`COOP: same-origin` + `COEP: require-corp` → `SharedArrayBuffer`). Low-memory
  or mobile browsers may crash the tab.

## Key risks

| Risk | Severity | Status / mitigation |
|---|---|---|
| **GSI / emulator images don't run on our engine** | **Confirmed** | Upstream `-M virt` has no goldfish/`ranchu` devices → GSI/emulator images give no display/GPU; Cuttlefish hangs on Linux-only host daemons. **Resolved by pivoting to containerized Android (Redroid/Waydroid) on an ARM64 Linux guest** — see [`docs/03`](03-android-image.md). |
| ARM Android (container) won't boot in WASM-QEMU | **High** | Guest kernel now has the binder/binderfs ABI; validate Redroid/Waydroid on **native TCG** first, then WASM. Still unproven end-to-end. |
| Too slow to be usable | **High** | Containerized Android avoids second-level CPU emulation (ARM-on-ARM, native); still TCG-in-WASM. snapshot/restore, lean image, GPU offload (Phase 5). |
| Static host can't set COOP/COEP | Medium | Netlify/CF Pages `_headers`, or service-worker COEP shim |
| Image too large to download | Medium | range-fetched static chunks + IndexedDB overlay |
| 32-bit WASM memory model limits guest RAM | Medium | tune `-m`; pick a lean image |
| GPLv2 / proprietary compliance | Medium | engine as submodule + patches; never bundle GMS/houdini |
| Browser WASM/thread support regressions | Low | feature-detect; show a clear "unsupported browser" message |

## Cross-origin isolation note

`SharedArrayBuffer` (needed by QEMU-WASM threads) requires the page be
**cross-origin isolated**. On hosts that can't set headers (e.g. GitHub Pages),
use a **service-worker COEP shim** (injects `COEP`/`COOP` on responses) or move
to a host that supports a `_headers` file. Decide in Phase 1. A `web/public/_headers`
file is included for Netlify/Cloudflare Pages.

## What this project is NOT

- Not a Google Play / app-store replacement.
- Not a way to pass SafetyNet / Play Integrity.
- Not a fast or production-grade Android emulator — it's a browser-only,
  no-backend experiment exploring how far client-side Android emulation can go.

## Known-working apps

*TBD — list apps verified to install and run as Phases 3+ progress.*
