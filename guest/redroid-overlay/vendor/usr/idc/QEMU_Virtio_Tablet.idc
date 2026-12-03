# WebDroid: the page's pointer/touch arrives through QEMU's virtio-tablet
# (BTN_TOUCH + ABS_X/Y, 0..32767). Make it a direct touchscreen, not a touchpad.
touch.deviceType = touchScreen
touch.orientationAware = 1
device.internal = 1
