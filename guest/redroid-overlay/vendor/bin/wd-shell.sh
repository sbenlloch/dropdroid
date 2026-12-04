#!/system/bin/sh
# Interactive root shell for the page's "ADB shell" panel (virtconsole port 1 =
# /dev/hvc1). Like `adb root && adb shell`. init restarts it when it exits.
[ -c /dev/hvc1 ] || exec sleep 2147483647
export HOME=/data/local/tmp TERM=dumb PS1='webdroid:${PWD} # '
cd /data/local/tmp 2>/dev/null || cd /
# The page pane wraps lines itself: a very wide tty stops mksh's line editor from
# horizontally scrolling/redrawing long command lines (garbled echo otherwise).
stty -F /dev/hvc1 cols 4000 rows 50 2>/dev/null
# setsid -c: new session with hvc1 as controlling tty, so Ctrl-C reaches the job.
# -w: toybox setsid forks when already a group leader (every init service) and the
# parent would exit at once; wait so init keeps tracking the shell.
exec /system/bin/setsid -cw /system/bin/sh -i 0<>/dev/hvc1 1>&0 2>&0
