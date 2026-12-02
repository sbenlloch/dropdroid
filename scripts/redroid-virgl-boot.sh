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
KIMG="$ROOT/.build/virt-kernel/out2/Image"
IMG=qemu-virgl:latest
BOOT_SECS="${BOOT_SECS:-260}"
RENDERNODE="${RENDERNODE:-/dev/dri/renderD128}"

# 1. Ensure the virgl-capable qemu image exists.
if ! docker image inspect "$IMG" >/dev/null 2>&1; then
  echo "== building $IMG (qemu-system-aarch64 + virglrenderer) =="
  docker build -t "$IMG" "$ROOT/guest" -f "$ROOT/guest/qemu-virgl.Dockerfile"
fi

[ -f "$KIMG" ] || { echo "binder kernel missing: $KIMG (build guest/virt-kernel.Dockerfile)"; exit 1; }
[ -f "$AND/redroid.ext4" ] || { echo "redroid ext4 missing: run scripts/redroid-native-boot.sh first"; exit 1; }
cp -n "$KIMG" "$AND/Image.android" 2>/dev/null || true

# 2. Assemble GPU access flags.
GPU_ARGS=()
ENV_ARGS=()
if [ "${USE_GPUS:-0}" = "1" ]; then
  GPU_ARGS=(--gpus all)
elif [ "${MANUAL:-0}" = "1" ]; then
  NV="$ROOT/.build/qemu-virgl/nvlibs"; rm -rf "$NV"; mkdir -p "$NV/gbm"
  pushd /usr/lib/x86_64-linux-gnu >/dev/null
  for f in libEGL_nvidia.so.0 libEGL_nvidia.so.* libGLX_nvidia.so.0 libGLX_nvidia.so.* \
           libnvidia-eglcore.so.* libnvidia-glcore.so.* libnvidia-glsi.so.* libnvidia-tls.so.* \
           libnvidia-glvkspirv.so.* libnvidia-egl-gbm.so.* libnvidia-allocator.so.* \
           libEGL.so.1 libGLdispatch.so.0 libGLX.so.0 libOpenGL.so.0 libGL.so.1; do
    cp -a $f "$NV/" 2>/dev/null || true
  done
  cp -a gbm/nvidia-drm_gbm.so "$NV/gbm/" 2>/dev/null || true
  popd >/dev/null
  cp /usr/share/glvnd/egl_vendor.d/10_nvidia.json "$NV/"
  GPU_ARGS=(--device /dev/nvidia0 --device /dev/nvidiactl --device /dev/nvidia-uvm
            --device /dev/nvidia-modeset --device "$RENDERNODE" -v "$NV":/nv:ro)
  ENV_ARGS=(-e LD_LIBRARY_PATH=/nv -e __EGL_VENDOR_LIBRARY_FILENAMES=/nv/10_nvidia.json
            -e GBM_BACKENDS_PATH=/nv/gbm)
else
  echo "Set USE_GPUS=1 (toolkit) or MANUAL=1 (manual passthrough). See header."; exit 2
fi

echo "== virgl boot: redroid Android on binder kernel + GLES (${BOOT_SECS}s) =="
docker run --rm "${GPU_ARGS[@]}" "${ENV_ARGS[@]}" \
  -v "$AND":/and \
  "$IMG" bash -lc "
    timeout ${BOOT_SECS} /src/qemu-9.1.0/build/qemu-system-aarch64 \
      -M virt -cpu cortex-a57 -m 4096M -smp 4 -accel tcg \
      -kernel /and/Image.android -drive file=/and/redroid.ext4,format=raw,if=virtio \
      -device virtio-gpu-gl-pci -display egl-headless,rendernode=${RENDERNODE} \
      -append 'console=ttyAMA0 root=/dev/vda rw init=/init androidboot.hardware=redroid androidboot.redroid_width=720 androidboot.redroid_height=1280 androidboot.redroid_dpi=320 androidboot.use_memfd=1 androidboot.selinux=permissive androidboot.redroid_gpu_mode=guest' \
      -nic none -serial file:/and/redroid-virgl-boot.log >/dev/null 2>&1 || true"

echo "== highlights =="
grep -iE "virgl|cap sets|hwcomposer|surfaceflinger|boot_completed|Boot is finished|bootanim|sys.boot" \
  "$AND/redroid-virgl-boot.log" 2>/dev/null | tail -40
echo "--- tail ---"; tail -8 "$AND/redroid-virgl-boot.log" 2>/dev/null
