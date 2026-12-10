#!/bin/bash
# Run INSIDE a build container (as root). Applies the WebDroid overlay to the
# exported redroid rootfs at $1 (default /and/rrfs), idempotently:
#   - copies guest/redroid-overlay (mounted at /overlay) as root-owned files
#   - merges vendor/wd-low-ram.prop into vendor/build.prop (replacing keys)
#   - (re)stages /and/stage.apk as the boot-time app, if present
#   - lengthens SurfaceFlinger's 2 s GPU-fence timeout (patch-surfaceflinger.py)
#   - lets HWUI draw straight to Vulkan on SwiftShader (patch-hwui.py)
#   - draws app windows in software, no shader compilation (patch-framework.py;
#     WD_SOFTWARE_RENDER=0 keeps hardware rendering for the ?gpu= image)
set -e
R="${1:-/and/rrfs}"
cp -r --no-preserve=ownership,mode /overlay/. "$R/"
rm -f "$R/vendor/etc/init/zz-wd-debug.rc"
# --no-preserve=mode drops exec bits on new files: our binaries/scripts need them
chmod 0755 "$R"/vendor/bin/wd-*
chmod 0644 "$R"/vendor/etc/init/*.rc "$R"/vendor/usr/idc/*.idc 2>/dev/null || true
P="$R/vendor/wd-low-ram.prop"
if [ -f "$P" ]; then
  grep -vE '^\s*(#|$)' "$P" | while IFS='=' read -r k v; do
    sed -i "/^${k//./\\.}=/d" "$R/vendor/build.prop"
    echo "$k=$v" >> "$R/vendor/build.prop"
  done
fi
rm -rf "$R/vendor/etc/webdroid/apk"; mkdir -p "$R/vendor/etc/webdroid/apk"
if [ -f /and/stage.apk ]; then mv /and/stage.apk "$R/vendor/etc/webdroid/apk/app.apk"; echo "apk staged"; fi
python3 "$(dirname "$0")/patch-surfaceflinger.py" "$R/system/bin/surfaceflinger"
python3 "$(dirname "$0")/patch-hwui.py" "$R/system/lib64/libhwui.so"
if [ "${WD_SOFTWARE_RENDER:-1}" = 1 ]; then
  python3 "$(dirname "$0")/patch-framework.py" "$R/system/framework/arm64/boot-framework.oat"
fi
echo "overlay applied"
