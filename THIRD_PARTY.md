# Third-party components & licensing

Dropdroid is an integration project. The original code here (MIT, see `LICENSE`)
is the **web frontend, build scripts and documentation**. Everything that does
the actual emulation and the Android runtime comes from third parties under
their own licenses. This file tracks them and the obligations they carry.

## Emulator engine — QEMU (GPLv2)

- **Component:** `qemu-system-aarch64` compiled to WebAssembly.
- **Base:** [`ktock/qemu-wasm`](https://github.com/ktock/qemu-wasm), itself a fork
  of upstream [QEMU](https://www.qemu.org/).
- **License:** **GPL v2** (QEMU is GPLv2-or-compatible; the project as a whole is
  distributed under GPLv2).
- **Obligation:** any patches we make to QEMU must be published under GPLv2, and
  we must offer corresponding source for the `.wasm` binaries we distribute.
- **How we comply:** the engine lives in `engine/` as a **git submodule** pointing
  at our fork, with our changes kept as readable patches in `engine/patches/`.
  We never vendor a modified QEMU as opaque blobs in this MIT repo.

> ⚠️ Keep the GPLv2 engine clearly separated from the MIT frontend. The frontend
> talks to the engine through its published JS/WASM interface; it is not a
> derivative work of QEMU.

## Android guest image

- **Component:** an AArch64 Android system image (GSI — Generic System Image — or
  a minimal AOSP build).
- **License:** AOSP is **Apache 2.0** for most components, **GPLv2** for the Linux
  kernel. Both are redistributable.
- **Obligation:** preserve notices; provide kernel source offer.
- **We DO NOT and MUST NOT bundle:**
  - **Google Play Services / GMS / Play Store** — proprietary, not redistributable.
  - **`libhoudini` / `ndk_translation`** — proprietary Intel/Google ARM→x86
    translation. We don't need it anyway: the guest is **ARM-native**, so ARM
    APKs run directly. This is a core reason we chose AArch64 over x86.
- **Delivery:** images are large and are **fetched/built via `scripts/`**, served
  as static range-fetchable chunks. Raw images are gitignored, never committed.

## Frontend libraries

- Vite, TypeScript, and any runtime deps — permissive licenses (MIT/ISC/BSD),
  recorded in `web/package.json` and `web/package-lock.json`.

## Attribution summary

| Component            | Source                              | License        |
|----------------------|-------------------------------------|----------------|
| Emulator (QEMU-WASM) | ktock/qemu-wasm → upstream QEMU     | GPLv2          |
| Android guest        | AOSP GSI / AOSP                     | Apache 2.0 + GPLv2 (kernel) |
| Frontend tooling     | Vite / TypeScript / deps            | MIT / BSD / ISC |
| Dropdroid frontend    | this repo                           | MIT            |
