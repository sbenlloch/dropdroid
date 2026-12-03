#!/usr/bin/env bash
# redroid-virgl-boot.sh — boot redroid's Android userspace on our binder kernel
# under a qemu built WITH virglrenderer, giving the guest a real GLES context so
# SurfaceFlinger/hwcomposer can come up and Android reaches sys.boot_completed.
#
# This is the "native proof" path (plan option 1). It needs a working host EGL
# render node inside the container. The host here has an NVIDIA RTX 3060:
#
#   PREREQUISITE — reboot first. We observed a driver version mismatch
#   (kernel module 580.178.04 vs userspace libs 580.196.07): a driver update
#   was installed but the matching kernel module only loads after a reboot.
#   NVIDIA EGL refuses to initialise (eglGetDisplay fails) until they match.
#   After a reboot `cat /proc/driver/nvidia/version` should equal the userspace
#   lib version under /usr/lib/x86_64-linux-gnu/libnvidia-eglcore.so.*.
#
# The cleanest supported way to expose the NVIDIA GPU to Docker is the NVIDIA
# Container Toolkit (sets up the GBM backend + EGL vendor correctly):
#   sudo apt-get install -y nvidia-container-toolkit
#   sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker
# then run this script with USE_GPUS=1 (adds `--gpus all`).
#
# Without the toolkit we fall back to manual device+lib passthrough (MANUAL=1),
# which got as far as the GPU being seen in-container but hit qemu's Mesa-GBM
# assumption on NVIDIA; the toolkit path is recommended.
#
# Usage:
#   USE_GPUS=1 bash scripts/redroid-virgl-boot.sh      # after toolkit install
#   MANUAL=1   bash scripts/redroid-virgl-boot.sh      # manual passthrough try
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AND="$ROOT/.build/android"
KIMG="${KIMG:-$ROOT/.build/virt-kernel/out3/Image}"
IMG=qemu-virgl:latest
BOOT_SECS="${BOOT_SECS:-260}"
RENDERNODE="${RENDERNODE:-/dev/dri/renderD128}"

# 1. Ensure the virgl-capable qemu image exists.
if ! docker image inspect "$IMG" >/dev/null 2>&1; then
  echo "== building $IMG (qemu-system-aarch64 + virglrenderer) =="
  docker build -t "$IMG" "$ROOT/guest" -f "$ROOT/guest/qemu-virgl.Dockerfile"
fi

[ -f "$KIMG" ] || { echo "binder kernel missing: $KIMG (build guest/virt-kernel.Dockerfile)"; exit 1; }
[ -d "$AND/rrfs" ] || { echo "redroid rootfs missing: run scripts/redroid-native-boot.sh first"; exit 1; }
cp "$KIMG" "$AND/Image.android"

# 2. Assemble GPU access flags.
GPU_ARGS=()
ENV_ARGS=()
QGPU="-device virtio-gpu-gl-pci -display egl-headless,rendernode=${RENDERNODE}"
if [ "${NOGPU:-0}" = "1" ]; then
  # Same as the WASM engine: plain 2D virtio-gpu, no host GL at all. Redroid's
  # guest mode renders in software (gralloc.redroid + SwiftShader) and presents
  # through fb0, so this is the configuration that matters for the browser.
  QGPU="-device virtio-gpu-pci,xres=${WD_W:-720},yres=${WD_H:-1280} -display none"
elif [ "${USE_GPUS:-0}" = "1" ]; then
  GPU_ARGS=(--gpus all)
elif [ "${MANUAL:-0}" = "1" ]; then
  NV="$ROOT/.build/qemu-virgl/nvlibs"; rm -rf "$NV"; mkdir -p "$NV/gbm"
  pushd /usr/lib/x86_64-linux-gnu >/dev/null
  for f in libEGL_nvidia.so.0 libEGL_nvidia.so.* libGLX_nvidia.so.0 libGLX_nvidia.so.* \
           libnvidia-eglcore.so.* libnvidia-glcore.so.* libnvidia-glsi.so.* libnvidia-tls.so.* \
           libnvidia-glvkspirv.so.* libnvidia-egl-gbm.so.* libnvidia-allocator.so.* libnvidia-gpucomp.so.* \
           libEGL.so.1 libGLdispatch.so.0 libGLX.so.0 libOpenGL.so.0 libGL.so.1; do
    cp -a $f "$NV/" 2>/dev/null || true
  done
  cp -a gbm/nvidia-drm_gbm.so "$NV/gbm/" 2>/dev/null || true
  popd >/dev/null
  cp /usr/share/glvnd/egl_vendor.d/10_nvidia.json "$NV/"
  # NVIDIA's GBM support is an EGL *external platform* (libnvidia-egl-gbm),
  # registered via these JSON files — without them eglGetDisplay(gbm) fails.
  mkdir -p "$NV/extplat"; cp /usr/share/egl/egl_external_platform.d/*.json "$NV/extplat/"
  GPU_ARGS=(--device /dev/nvidia0 --device /dev/nvidiactl --device /dev/nvidia-uvm
            --device /dev/nvidia-modeset --device "$RENDERNODE" --device /dev/dri/card1 -v "$NV":/nv:ro)
  ENV_ARGS=(-e LD_LIBRARY_PATH=/nv -e __EGL_VENDOR_LIBRARY_FILENAMES=/nv/10_nvidia.json
            -e GBM_BACKENDS_PATH=/nv/gbm -e __EGL_EXTERNAL_PLATFORM_CONFIG_DIRS=/nv/extplat)
else
  echo "Set NOGPU=1 (2D, as in the browser), USE_GPUS=1 (toolkit) or MANUAL=1 (manual passthrough). See header."; exit 2
fi

rm -f "$AND/stage.apk"; [ -n "${APK:-}" ] && cp "$APK" "$AND/stage.apk"
echo "== rebuild clean ext4 from rootfs (fresh /data each run) =="
docker run --rm -v "$AND":/and -v "$ROOT/guest/redroid-overlay":/overlay:ro "$IMG" bash -lc '
  rm -f /and/rrfs/vendor/etc/init/zz-wd-debug.rc
  cp -r --no-preserve=ownership,mode /overlay/. /and/rrfs/ && echo overlay applied
  rm -rf /and/rrfs/vendor/etc/webdroid/apk; mkdir -p /and/rrfs/vendor/etc/webdroid/apk
  [ -f /and/stage.apk ] && mv /and/stage.apk /and/rrfs/vendor/etc/webdroid/apk/app.apk && echo "apk staged"
  SZ=$(du -sm /and/rrfs | cut -f1); SZ=$((SZ + 1400)); rm -f /and/redroid.ext4
  mke2fs -q -t ext4 -d /and/rrfs -r 1 -N 0 -m 0 /and/redroid.ext4 ${SZ}M && echo ext4 ok'

echo "== virgl boot: redroid Android on binder kernel + GLES (${BOOT_SECS}s) =="
docker run --rm ${GPU_ARGS[@]+"${GPU_ARGS[@]}"} ${ENV_ARGS[@]+"${ENV_ARGS[@]}"} \
  -v "$AND":/and -v "$ROOT/scripts":/scripts:ro \
  "$IMG" bash -lc "
    rm -f /and/screen*.ppm /and/mon.sock
    timeout ${BOOT_SECS} /src/qemu-9.1.0/build/qemu-system-aarch64 \
      -M virt -cpu cortex-a57 -m 4096M -smp 4 -accel tcg \
      -kernel /and/Image.android -drive file=/and/redroid.ext4,format=raw,if=virtio \
      ${QGPU} \
      -device virtio-keyboard-pci -device virtio-tablet-pci \
      -append 'console=ttyAMA0 root=/dev/vda rw init=/init androidboot.hardware=redroid androidboot.redroid_width=${WD_W:-720} androidboot.redroid_height=${WD_H:-1280} androidboot.use_redroid_stream=1 androidboot.use_redroid_vnc=1 androidboot.redroid_dpi=320 androidboot.use_memfd=1 androidboot.selinux=permissive androidboot.redroid_gpu_mode=${GPU_MODE:-guest} printk.devkmsg=on androidboot.webdroid_debug=${WD_DEBUG:-1} ${EXTRA_APPEND:-}' \
      -monitor unix:/and/mon.sock,server,nowait \
      -nic none -serial file:/and/redroid-virgl-boot.log 2>&1 | grep -v '^$' | head -20 &
    # Screenshot the GPU scanout: once after boot_completed + SETTLE seconds,
    # then every SHOT_EVERY seconds (qemu monitor 'screendump' reads the GL scanout).
    mon() { python3 /scripts/qemu-mon.py /and/mon.sock \"\$1\"; }
    for i in \$(seq 1 ${BOOT_SECS}); do grep -q 'sys.boot_completed=1' /and/redroid-virgl-boot.log 2>/dev/null && break; sleep 1; done
    if grep -q 'sys.boot_completed=1' /and/redroid-virgl-boot.log; then
      echo \"boot_completed seen; settling ${SETTLE:-45}s\"; sleep ${SETTLE:-45}
      n=0; while [ -S /and/mon.sock ] && kill -0 %1 2>/dev/null; do
        n=\$((n+1)); mon \"screendump /and/screen\$n.ppm\" && echo \"screenshot \$n\"
        [ \$n -ge ${SHOTS:-3} ] && break; sleep ${SHOT_EVERY:-20}
      done
      mon quit || true
    fi
    wait || true"

echo "== extract in-guest screencaps from the ext4 (debugfs, no mount) =="
docker run --rm -v "$AND":/and "$IMG" bash -lc '
  rm -f /and/wd-screen*.png
  for n in 1 2; do debugfs -R "dump /data/local/tmp/wd-screen$n.png /and/wd-screen$n.png" /and/redroid.ext4 2>/dev/null; done
  ls -la /and/wd-screen*.png 2>/dev/null || echo "no screencaps in guest"'
echo "== webdroid log =="; grep "webdroid:" "$AND/redroid-virgl-boot.log" | head -20
echo "== highlights =="
grep -iE "virgl|cap sets|hwcomposer|surfaceflinger|boot_completed|Boot is finished|bootanim|sys.boot" \
  "$AND/redroid-virgl-boot.log" 2>/dev/null | tail -40
echo "--- tail ---"; tail -8 "$AND/redroid-virgl-boot.log" 2>/dev/null
