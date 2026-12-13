# Contributing to Emuldroid

Thanks for your interest. Emuldroid is a research project that stitches together QEMU,
an ARM Android image and a static web frontend. This guide covers how it is built,
tested and how changes are expected to land.

## Ground rules

- **Keep the GPLv2 engine separate from the MIT frontend.** Changes to QEMU live in the
  `engine/` submodule and are exported as readable patches under `engine/patches/` — never
  vendored as opaque blobs into this repo. See [`THIRD_PARTY.md`](THIRD_PARTY.md).
- **Never commit proprietary or private content**: no GMS / `libhoudini`, no closed-source
  APKs, no private app binaries or screenshots. The `apks/` folder is git-ignored.
- **Build artifacts stay out of git.** Everything heavy (the engine drop, Android images,
  logs, screenshots) lives under `.build/` (git-ignored). Don't commit generated files.

## Prerequisites

- Node.js 22+ and npm (frontend and its tests)
- Python 3 (build and test scripts)
- Docker with `buildx` (the WASM toolchain and image builds run in containers)
- A desktop Chromium-based browser for end-to-end checks

## Build & run

```bash
cd web && npm install
npm run build && npm run preview        # real engine; open the URL, pick a device, Power on
```

The engine drop (`web/public/engine/`) is produced by `scripts/build-wasm-android.sh`
and is git-ignored. See [`docs/02-engine-build.md`](docs/02-engine-build.md) for the
toolchain and [`docs/03-android-image.md`](docs/03-android-image.md) for the guest image.

## Tests — run before every PR

```bash
python3 -m unittest discover -s scripts/tests   # native harness + binary-patch logic
node --test web/tests/*.test.ts                 # frontend logic
cd web && npx tsc --noEmit                       # type-check
```

For behavioural changes to the guest or engine, also run the end-to-end harness
(`scripts/apk-test.py`) and attach before/after numbers or screenshots.

## Commit & PR style

- **Conventional Commits** subjects (`feat:`, `fix:`, `perf:`, `docs:`, `chore:`, `test:`),
  optionally scoped (`fix(android): …`). A commit-msg hook enforces this.
- Keep commits focused; explain the *why* in the body when it isn't obvious.
- No AI / co-authorship trailers.
- Report real results: if something is unverified or slow, say so. Honesty about limits is
  a design value of this project (see the README's "Honest limits").

## Where things live

| Area | Start here |
|---|---|
| Frontend / engine bridge | `web/src/` |
| Guest overlay & helpers | `guest/redroid-overlay/`, `guest/wdfb/`, `guest/wdtest/` |
| Engine changes | `engine/patches/` |
| Build & test tooling | `scripts/` |
| Design & status | `docs/` |
