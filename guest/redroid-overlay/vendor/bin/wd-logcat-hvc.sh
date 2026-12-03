#!/system/bin/sh
# Stream logcat to the page's "Logcat" panel (virtconsole port 0 = /dev/hvc0,
# backed by QEMU's wdpipe chardev in the browser). Idles without the port.
[ -c /dev/hvc0 ] || exec sleep 2147483647  # no port (native harness): stay idle, no restart loop
stty -F /dev/hvc0 raw -echo 2>/dev/null
exec /system/bin/logcat -b main -b system -b crash -b events -v threadtime > /dev/hvc0 2>&1
