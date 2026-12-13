# `web/` — the frontend (product UI + engine bridge)

The static web app: a **Vite + TypeScript** project that renders the device frame, lets
you drop an APK, and drives the WebAssembly engine. No framework, no backend — it builds
to plain static files that run from any host sending the cross-origin-isolation headers
(`COOP`/`COEP`, see `public/_headers`).

## Run it

```bash
npm install
npm run build && npm run preview   # open the URL, pick a device, press Power on
```

`npm run dev` serves a **mock** UI only — Vite's dev server can't serve the engine from
`/public` as a module, so the real engine loads only from a production build (`preview`),
which is also the real static-hosting path. Tests: `node --test tests/*.test.ts` (Node 22+).

The engine drop (`public/engine/`, ~20 MB, git-ignored) is built by
[`../scripts/build-wasm-android.sh`](../scripts/). Without it the app runs the mock engine.

## Layout

```
src/
 ├─ main.ts            app entry: wires the UI, boot/power-off, APK drop, dev panes
 ├─ style.css          all styling (single sheet, light/dark)
 ├─ support.ts         environment checks (WASM threads, COOP/COEP, RAM)
 ├─ share-link.ts      the ?apk=… deep-link that boots and installs on load
 ├─ compat.json        per-app notes shown in the UI
 ├─ engine/            the bridge to the WebAssembly emulator
 │   ├─ types.ts         GuestEngine interface (the UI depends only on this)
 │   ├─ qemu.ts          QemuEngine: loads out.js/wasm, runs the frame + input loops
 │   ├─ mock.ts          MockEngine: a fake guest for `npm run dev` / preview
 │   ├─ present.ts       framebuffer → <canvas> (WebGL2, 2D fallback)
 │   ├─ pipes.ts         shared-memory byte rings (logcat, root shell, data port)
 │   ├─ geometry.ts      screen size / DPI / rotation maths
 │   ├─ storage.ts       chunk cache (IndexedDB)
 │   └─ mode.ts          picks QemuEngine vs MockEngine
 ├─ devices/           device profiles (Pixel 9, tablet, …): geometry + bezel skin
 ├─ apk/               APK parsing/validation done in the page before install
 └─ ui/                presentational pieces: device frame, console panes, icons
```

The one rule that keeps this clean: **the UI talks to the engine only through
`engine/types.ts`** (`GuestEngine`), so the QEMU and mock backends are interchangeable.

See the architecture doc: [`../docs/01-architecture.md`](../docs/01-architecture.md).
