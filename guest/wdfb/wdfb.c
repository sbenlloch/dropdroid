/*
 * libwdfb.so — WebDroid frame tap for redroid (bionic/arm64, LD_PRELOAD).
 *
 * Redroid's composer does not drive a display: it hands composed buffers over
 * /ipc/hwcomposer.sock to its bundled vncserver, which draws them with GLES and
 * reads the result back with glReadPixels() to feed libvncserver. In the
 * browser there is no network, but our virtio-gpu framebuffer (/dev/fb0) *is*
 * the canvas (wasmfb). So we interpose glReadPixels and, after the real call,
 * copy the RGBA frame into fb0 (XRGB8888 on virtio-gpu), scaled to fit.
 *
 * Deliberately libc-header-free: built with a generic aarch64 GCC and linked
 * against redroid's own bionic libc/libdl, so no glibc symbols leak in.
 */
#include <linux/fb.h>

typedef unsigned int GLenum; typedef int GLint; typedef int GLsizei;
#define GL_RGBA 0x1908
#define GL_UNSIGNED_BYTE 0x1401
#define O_RDWR 2
#define PROT_RW 3
#define MAP_SHARED 1
#define RTLD_NEXT ((void *)-1L)

extern void *dlsym(void *, const char *);
extern int open(const char *, int, ...);
extern int ioctl(int, unsigned long, ...);
extern void *mmap(void *, unsigned long, int, int, int, long);
extern int __android_log_print(int, const char *, const char *, ...);
extern char *getenv(const char *);

typedef void (*rp_fn)(GLint, GLint, GLsizei, GLsizei, GLenum, GLenum, void *);

static int fb_state;               /* 0 = untried, 1 = ok, -1 = failed */
static unsigned char *fb;
static struct fb_var_screeninfo var;
static struct fb_fix_screeninfo fix;
static int flip = -1;              /* glReadPixels rows are bottom-up */

static void fb_init(void) {
  int fd = open("/dev/graphics/fb0", O_RDWR);
  if (fd < 0) fd = open("/dev/fb0", O_RDWR);
  if (fd < 0 || ioctl(fd, FBIOGET_VSCREENINFO, &var) || ioctl(fd, FBIOGET_FSCREENINFO, &fix)) {
    fb_state = -1; __android_log_print(6, "wdfb", "cannot open fb0"); return;
  }
  fb = mmap(0, fix.smem_len, PROT_RW, MAP_SHARED, fd, 0);
  if (fb == (void *)-1) { fb_state = -1; __android_log_print(6, "wdfb", "mmap fb0 failed"); return; }
  fb_state = 1;
  __android_log_print(4, "wdfb", "fb0 %ux%u bpp=%u stride=%u r@%u b@%u", var.xres, var.yres,
                      var.bits_per_pixel, fix.line_length, var.red.offset, var.blue.offset);
}

static void blit(const unsigned char *src, int w, int h) {
  if (flip < 0) { const char *e = getenv("WDFB_FLIP"); flip = (e && e[0] == '0') ? 0 : 1; }
  unsigned dw = var.xres, dh = var.yres;
  /* fit (letterbox) w x h into dw x dh, nearest-neighbour */
  unsigned sw = dw, sh = (unsigned)((unsigned long)h * dw / w);
  if (sh > dh) { sh = dh; sw = (unsigned)((unsigned long)w * dh / h); }
  unsigned ox = (dw - sw) / 2, oy = (dh - sh) / 2;
  for (unsigned y = 0; y < sh; y++) {
    unsigned sy = (unsigned)((unsigned long)y * h / sh);
    if (flip) sy = h - 1 - sy;
    const unsigned char *srow = src + (unsigned long)sy * w * 4;
    unsigned int *drow = (unsigned int *)(fb + (unsigned long)(y + oy) * fix.line_length) + ox;
    for (unsigned x = 0; x < sw; x++) {
      const unsigned char *p = srow + (unsigned long)((unsigned long)x * w / sw) * 4;
      /* redroid's vncserver swizzles in its shader: readback bytes are B,G,R,A.
       * virtio-gpu scans out XRGB8888 (verified against an in-guest screencap;
       * the fbdev var offsets are not trustworthy here, so don't use them). */
      drow[x] = 0xff000000u | ((unsigned)p[2] << 16) | ((unsigned)p[1] << 8) | p[0];
    }
  }
}

void glReadPixels(GLint x, GLint y, GLsizei w, GLsizei h, GLenum fmt, GLenum type, void *px) {
  static rp_fn real;
  if (!real) real = (rp_fn)dlsym(RTLD_NEXT, "glReadPixels");
  real(x, y, w, h, fmt, type, px);
  if (fmt != GL_RGBA || type != GL_UNSIGNED_BYTE || w <= 0 || h <= 0 || !px) return;
  if (!fb_state) fb_init();
  if (fb_state == 1 && var.bits_per_pixel == 32) blit((const unsigned char *)px, w, h);
}
