# engine/

This directory will hold the emulator engine as a **git submodule** pointing at
our **fork of [`ktock/qemu-wasm`](https://github.com/ktock/qemu-wasm)** (QEMU → WebAssembly,
GPLv2), plus our changes as readable patches in `patches/`.

It is intentionally empty until **Phase 1**. Adding the submodule:

```bash
git submodule add https://github.com/<our-fork>/qemu-wasm.git engine/qemu-wasm
```

Build instructions: [`../docs/02-engine-build.md`](../docs/02-engine-build.md).
Licensing obligations: [`../THIRD_PARTY.md`](../THIRD_PARTY.md) (GPLv2 — keep our
QEMU changes as published patches, never opaque blobs in the MIT repo).
