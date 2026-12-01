# 05 — APK drag-and-drop install

*Status: not yet implemented (Phase 3). Design of record.*

## Principle

The guest is **already a running Android**. Installing an app is not a rebuild —
it's the same thing a real phone does: get the file onto the device, then
`pm install`. We make that feel like a drag-and-drop.

## The channel

Two cooperating pieces in the WASM engine:

1. **File transport — virtio-9p shared directory.** A host-side directory
   exposed to the guest (mounted at e.g. `/mnt/shared`). The frontend writes the
   dropped APK bytes into it. No per-app image rebuild.
2. **Control — ADB-over-virtio or scripted serial console.** Used to run shell
   commands in the guest, primarily `pm install`.

## Flow

```
drop app.apk
  → apk/install.ts validates it's an APK (zip magic + AndroidManifest.xml)
  → write bytes into virtio-9p share (/mnt/shared/app.apk)
  → control channel: `pm install -r /mnt/shared/app.apk`
  → parse result (Success / failure reason)
  → on success: app is in launcher; clean up the shared file
  → install persists via the IndexedDB disk overlay (survives reload)
```

## Validation & safety

- Confirm ZIP magic (`PK\x03\x04`) and presence of `AndroidManifest.xml` before
  attempting install; reject non-APKs with a clear message.
- Surface `pm install` failure reasons verbatim (e.g. `INSTALL_FAILED_*`).
- The APK is the user's own file, processed entirely client-side — nothing is
  uploaded anywhere (consistent with the no-backend guarantee).

## Fallbacks considered

- **Rebuild image with APK baked in** — rejected: slow, not "drag-and-drop",
  breaks the live-install UX.
- **adb over WebUSB** — that's for *real devices*, not an in-browser guest; not
  applicable here.

## Verification (Phase 3)

Drop a known-good simple `.apk` → it appears in the launcher, opens, and is still
there after a page reload.
