#!/system/bin/sh
# WebDroid boot-time APK channel. Runs once Android has booted (sys.boot_completed):
#   - installs every APK staged under /vendor/etc/webdroid/apk (once per APK:
#     a marker in /data remembers it, so pre-booted images don't reinstall),
#   - launches the first third-party app,
#   - androidboot.webdroid_shots=1  (native harness): screencaps for verification,
#   - androidboot.webdroid_preboot=1 (image build): clean shutdown when done, so
#     the image ships with first-boot work (package scan, dexopt, installs) done.
# Everything is mirrored to /dev/kmsg ("webdroid: ...") -> serial log.
log() { echo "webdroid: $*" > /dev/kmsg; }
DIR=/vendor/etc/webdroid/apk
MARK=/data/local/tmp/webdroid
mkdir -p $MARK
shots=$(getprop ro.boot.webdroid_shots)
preboot=$(getprop ro.boot.webdroid_preboot)
shot() { [ "$shots" = 1 ] || return 0; screencap -p /data/local/tmp/wd-screen$1.png && log "screencap $1 ok"; }
# Package manager / launcher may still be settling right after boot_completed.
sleep 15
shot 1
# Under emulation everything is "slow": never cover the app with ANR /
# "isn't responding" dialogs (stored in /data, so the preboot sets it once).
[ "$(settings get global hide_error_dialogs)" = 1 ] || settings put global hide_error_dialogs 1
# Responsiveness: every animation frame is a full software render (SwiftShader)
# ~20x slower than on a phone, so a 300 ms transition becomes seconds of lag.
# Jump straight to the final frame, like a phone with "Remove animations" on.
for k in window_animation_scale transition_animation_scale animator_duration_scale; do
  [ "$(settings get global $k)" = 0.0 ] || settings put global $k 0
done
# The page rotates the device with user_rotation (never the accelerometer).
settings put system accelerometer_rotation 0
log "display pipeline: $(ps -A -o PID,NAME | grep -E 'fbsink|composer' | tr '\n' ';')"
for apk in "$DIR"/*.apk; do
  [ -f "$apk" ] || continue
  key="$(basename "$apk")-$(stat -c %s "$apk")"
  if [ -f "$MARK/$key" ]; then log "already installed: $key"; continue; fi
  log "installing $apk ($(stat -c %s "$apk") bytes)"
  # preinstalled apps are compiled once on the build host: full AOT is free here
  out=$(pm install -r -g "$apk" 2>&1; cmd package compile -m speed -a 2>&1 | tail -1)
  log "pm install: $out"
  case "$out" in *Success*) touch "$MARK/$key" ;; esac
done
pkgs=$(pm list packages -3 2>&1)
log "third-party packages: $(echo $pkgs)"
first=$(echo "$pkgs" | head -1 | cut -d: -f2)
if [ -n "$first" ] && [ "$preboot" != 1 ]; then
  act=$(cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$first" 2>&1 | tail -1)
  log "launching $first -> $act"
  out=$(am start -W -n "$act" 2>&1)
  log "am start: $(echo $out)"
fi
if [ "$shots" = 1 ]; then sleep 20; shot 2; fi
sync
log "apk channel done"
if [ "$preboot" = 1 ]; then
  # let package manager / dexopt flush, then power off cleanly
  sleep 20
  sync
  log "preboot complete, powering off"
  # Android's orderly shutdown hangs here (no battery/vold teardown target);
  # after sync, remount read-only and power off via sysrq: consistent and instant.
  echo s > /proc/sysrq-trigger; sleep 2
  echo u > /proc/sysrq-trigger; sleep 2
  echo o > /proc/sysrq-trigger
fi
if [ "$(getprop ro.boot.webdroid_snapshot)" = 1 ]; then
  # Instant-on (scripts/wd-snapshot.py): let the app finish its first frames,
  # then shrink what the saved RAM has to carry: drop clean page cache (it is
  # re-read lazily from the disk chunks if needed) and compact. The kernel runs
  # with init_on_free=1, so every freed page is zero -> ~free in the stream.
  sleep 40
  sync
  echo 3 > /proc/sys/vm/drop_caches
  echo 1 > /proc/sys/vm/compact_memory
  sleep 3
  log "snapshot ready ($(grep -E 'MemFree|^Cached' /proc/meminfo | tr -s ' ' | tr '\n' ' '))"
fi
