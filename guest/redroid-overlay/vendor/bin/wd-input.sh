#!/system/bin/sh
# redroid's early-init does `rm -rf /dev/input` (it expects no host input devices),
# racing ueventd's coldboot. Re-announce the input devices so ueventd recreates
# /dev/input/event* for the virtio keyboard/tablet.
for f in /sys/class/input/*/uevent; do echo add > "$f"; done
