# Documentation

Design notes and findings for Emuldroid, roughly in the order the project was built.
Start with the [root README](../README.md) for the overview.

| Doc | What it covers |
|---|---|
| [00 — Feasibility](00-feasibility.md) | Is "run an APK in the browser" possible, and how. |
| [01 — Architecture](01-architecture.md) | How the frontend, engine and guest fit together. |
| [02 — Engine build](02-engine-build.md) | Compiling `qemu-system-aarch64` to WebAssembly. |
| [03 — Android image](03-android-image.md) | Building the ARM64 Android (redroid) guest. |
| [04 — Device profiles](04-device-profiles.md) | Screen geometry, density and bezel skins. |
| [05 — APK install](05-apk-install.md) | Dropping an APK into the running guest. |
| [06 — Limits & risks](06-limits-and-risks.md) | Hosting (COOP/COEP), memory, known issues. |
| [07 — Status](07-status.md) | Milestones, measurements and engineering findings. |
| [08 — Display spike](08-display-spike.md) | Getting a graphical framebuffer out of qemu-wasm. |
| [09 — Display backend](09-display-blocker.md) | The custom `wasmfb` display backend. |
| [10 — Android in the browser](10-android-in-browser.md) | How instant-on and the panes work. |
| [GPU rendering](08-gpu.md) | virgl→WebGL findings and plan (experimental). |

Logs and images referenced by these docs live alongside them (`docs/images/`, `*.txt`).
Large build artifacts are never committed; they live under `.build/` (git-ignored).
