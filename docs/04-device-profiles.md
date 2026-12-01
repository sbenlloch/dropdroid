# 04 — Device profiles & skins

A **device profile** makes the emulator *look and measure* like a specific phone
or tablet. It is decoupled from the guest Android version: the skin + geometry
wrap whatever Android actually boots.

## Schema

`web/src/devices/*.json`:

```jsonc
{
  "id": "pixel-9",
  "name": "Pixel 9",
  "width": 1080,          // logical px, portrait
  "height": 2424,
  "dpi": 422,             // density; applied via `wm density`
  "cornerRadius": 48,     // CSS px, for the rounded screen mask
  "skin": "skins/pixel-9.svg",   // bezel art drawn around the screen
  "safeInsets": { "top": 48, "bottom": 24, "left": 0, "right": 0 },
  "defaultOrientation": "portrait",
  "targetImage": "aosp-arm64-12"  // which guest image this profile prefers
}
```

> **Note on "Pixel 9 exactly":** we match **screen geometry + DPI + bezel skin**.
> The Android *version* booting underneath may differ until the Phase 5 stretch
> goal lands. This is called out in the UI and in `06-limits`.

## Applying a profile at runtime

1. Set `<canvas>` logical size to `width × height` (swapped for landscape).
2. Tell the guest: `wm size {width}x{height}` and `wm density {dpi}` over the
   control channel.
3. Render the **bezel skin** around the canvas; apply `cornerRadius` as a mask.
4. Respect `safeInsets` for notch/cutout visuals.

## Orientation

The orientation toggle:
- swaps `width`/`height` for the canvas + skin,
- issues a guest rotation (e.g. `settings put system user_rotation` / `wm`),
- re-lays the bezel (landscape skin variant if provided).

## Adding a device

1. Add `web/src/devices/<id>.json` with the schema above.
2. Add bezel art to `web/src/devices/skins/<id>.svg` (SVG preferred — scales
   cleanly in both themes; keep it lightweight).
3. It appears in the dropdown automatically (profiles are enumerated at build).

## Starter set (Phase 4)

- A **Pixel-class phone** (tall 20:9, high DPI).
- A **compact phone** (smaller screen, lower res — also a perf-friendly default).
- A **7–10" tablet** (landscape-first).
