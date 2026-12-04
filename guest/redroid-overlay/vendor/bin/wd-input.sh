#!/system/bin/sh
# Give Android its touchscreen/keyboard (runs `on init`, before system_server).
# redroid is built for containers: its early-init does `rm -rf /dev/input`
# (no host input devices expected) and its ueventd does not recreate the
# nodes. Without them EventHub finds no devices and every tap is lost.
# Create /dev/input/event* from sysfs ourselves, as ueventd.rc would
# (0660 root:input). Done before EventHub starts watching the directory, so
# it sees complete nodes (it does not retry a node it failed to open).
mkdir -p /dev/input
chmod 0755 /dev/input
for d in /sys/class/input/event*; do
  [ -f "$d/dev" ] || continue
  n=${d##*/}
  [ -c /dev/input/$n ] && continue
  IFS=: read ma mi < "$d/dev"
  mknod -m 0660 /dev/input/$n c "$ma" "$mi"
  chown root:input /dev/input/$n
done
