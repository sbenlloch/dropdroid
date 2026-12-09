#pragma once
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <stdbool.h>
bool epoxy_has_egl_extension(void *dpy, const char *ext);
int epoxy_egl_version(void *dpy);
