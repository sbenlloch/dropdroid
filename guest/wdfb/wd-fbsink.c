/*
 * wd-fbsink — redroid frame consumer that puts Android's screen on /dev/fb0.
 *
 * redroid's hwcomposer.redroid never touches a display device: with
 * androidboot.use_redroid_stream=1 it listens on /ipc/hwcomposer.sock and, for
 * every composed frame, sends the client a gralloc_handle_t (plain bytes) plus
 * the buffer's fd (SCM_RIGHTS). redroid's own client is vncserver, which imports
 * the buffer into GLES and reads it back with glReadPixels for VNC clients.
 *
 * WebDroid has no VNC client and pays dearly for GL under emulation, so this
 * replaces vncserver: mmap the buffer fd and copy the pixels straight into the
 * virtio-gpu framebuffer (fb0), which QEMU's wasmfb paints onto the page canvas.
 * No GL, one memcpy-like pass per frame.
 *
 * Static binary (glibc -static): runs on Android without bionic.
 * Logs to /dev/kmsg as "wd-fbsink: ...".
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/fb.h>
#include <drm/drm.h>
#include <drm/virtgpu_drm.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

#define SOCK_PATH "/ipc/hwcomposer.sock"

/* libdrm android/gralloc_handle.h (what gralloc.redroid hands around) */
struct gralloc_handle {
    int32_t nh_version, nh_num_fds, nh_num_ints; /* native_handle_t */
    int32_t prime_fd;
    uint32_t magic, version;
    uint32_t width, height, format, usage;
    uint32_t stride; /* bytes */
    int32_t data_owner;
    uint64_t modifier;
    uint64_t data;
};

static int kfd = -1;

static void klog(const char *fmt, ...)
{
    char buf[512];
    va_list ap;
    int n = snprintf(buf, sizeof(buf), "wd-fbsink: ");
    va_start(ap, fmt);
    n += vsnprintf(buf + n, sizeof(buf) - n, fmt, ap);
    va_end(ap);
    if (kfd < 0) kfd = open("/dev/kmsg", O_WRONLY | O_CLOEXEC);
    if (kfd >= 0) (void)!write(kfd, buf, n > (int)sizeof(buf) ? (int)sizeof(buf) : n);
    fprintf(stderr, "%s\n", buf);
}

static struct {
    int fd;
    uint8_t *mem;
    struct fb_var_screeninfo var;
    struct fb_fix_screeninfo fix;
} fb = { .fd = -1 };

static int fb_open(void)
{
    const char *paths[] = { "/dev/graphics/fb0", "/dev/fb0" };
    for (unsigned i = 0; i < 2 && fb.fd < 0; i++) fb.fd = open(paths[i], O_RDWR | O_CLOEXEC);
    if (fb.fd < 0) { klog("open fb0: %s", strerror(errno)); return -1; }
    if (ioctl(fb.fd, FBIOGET_VSCREENINFO, &fb.var) || ioctl(fb.fd, FBIOGET_FSCREENINFO, &fb.fix)) {
        klog("fb ioctl: %s", strerror(errno)); return -1;
    }
    fb.mem = mmap(NULL, fb.fix.smem_len, PROT_READ | PROT_WRITE, MAP_SHARED, fb.fd, 0);
    if (fb.mem == MAP_FAILED) { klog("fb mmap: %s", strerror(errno)); return -1; }
    klog("fb0 %ux%u bpp=%u stride=%u r=%u g=%u b=%u", fb.var.xres, fb.var.yres,
         fb.var.bits_per_pixel, fb.fix.line_length, fb.var.red.offset,
         fb.var.green.offset, fb.var.blue.offset);
    return 0;
}

/* Android HAL_PIXEL_FORMAT_RGBA_8888 = 1, RGBX_8888 = 2, BGRA_8888 = 5 */
static void blit(const uint8_t *src, const struct gralloc_handle *h)
{
    uint32_t W = fb.var.xres, H = fb.var.yres, bw = h->width, bh = h->height;
    uint32_t sstride = h->stride ? h->stride : bw * 4;
    int bgra = h->format == 5;
    unsigned ro = fb.var.red.offset, go = fb.var.green.offset, bo = fb.var.blue.offset;
    /* letterbox scale (nearest) if the guest display and fb0 differ */
    uint64_t sx = ((uint64_t)bw << 16) / W, sy = ((uint64_t)bh << 16) / H;
    uint64_t s = sx > sy ? sx : sy;
    uint32_t dw = (uint32_t)(((uint64_t)bw << 16) / s), dh = (uint32_t)(((uint64_t)bh << 16) / s);
    uint32_t ox = (W - dw) / 2, oy = (H - dh) / 2;

    if (fb.var.bits_per_pixel != 32) return;
    for (uint32_t y = 0; y < dh; y++) {
        const uint8_t *srow = src + (uint64_t)((y * s) >> 16) * sstride;
        uint32_t *drow = (uint32_t *)(fb.mem + (uint64_t)(y + oy) * fb.fix.line_length) + ox;
        if (s == 0x10000 && !bgra && ro == 16 && go == 8 && bo == 0) {
            for (uint32_t x = 0; x < dw; x++) {
                const uint8_t *p = srow + x * 4;
                drow[x] = 0xff000000u | (uint32_t)p[0] << 16 | (uint32_t)p[1] << 8 | p[2];
            }
            continue;
        }
        for (uint32_t x = 0; x < dw; x++) {
            const uint8_t *p = srow + ((x * s) >> 16) * 4;
            uint32_t r = bgra ? p[2] : p[0], g = p[1], b = bgra ? p[0] : p[2];
            drow[x] = r << ro | g << go | b << bo;
        }
    }
}

/*
 * Fast path (display geometry == fb0): ship raw RGBA rows, and only the rows
 * that changed since the previous frame.
 *  - no per-pixel swizzle in the guest: under emulation that loop cost more than
 *    the rest of the frame path; the page converts RGBA on the GPU instead
 *    (disk.json "fb": "rgba" tells it the bytes are RGBA, not XRGB);
 *  - pwrite() instead of stores into the mmap: drm's fbdev emulation then gets
 *    an exact damage range (no write-protect fault per 4 KiB page), and both the
 *    kernel's shadow->BO blit and virtio-gpu's transfer cover only those rows,
 *    so a button ripple moves a few KB through the pipeline instead of 4.6 MB.
 */
static uint8_t *prev;          /* last frame shipped, same layout as fb0 rows */
static int prev_valid;

static int blit_rows_raw(const uint8_t *src, uint32_t W, uint32_t H)
{
    size_t row = (size_t)W * 4;
    if (fb.var.bits_per_pixel != 32 || fb.var.xres != W || fb.var.yres < H || fb.fix.line_length != row)
        return -1;
    if (!prev && !(prev = malloc(row * H))) return -1;
    uint32_t y = 0, dirty = 0;
    while (y < H) {
        if (prev_valid && !memcmp(prev + y * row, src + y * row, row)) { y++; continue; }
        uint32_t y0 = y;
        /* extend the run; tolerate short clean gaps (fewer syscalls) */
        uint32_t clean = 0;
        while (y < H && clean < 8) {
            if (prev_valid && !memcmp(prev + y * row, src + y * row, row)) clean++;
            else clean = 0;
            y++;
        }
        uint32_t y1 = y - clean;
        memcpy(prev + y0 * row, src + y0 * row, (y1 - y0) * row);
        size_t len = (y1 - y0) * row, done = 0;
        while (done < len) {
            ssize_t n = pwrite(fb.fd, prev + y0 * row + done, len - done, (off_t)y0 * row + done);
            if (n <= 0) { klog("fb pwrite: %s", strerror(errno)); prev_valid = 0; return -1; }
            done += n;
        }
        dirty += y1 - y0;
    }
    prev_valid = 1;
    return (int)dirty;
}

static void send_fence(int s)
{
    static int nullfd = -1;
    char byte = 0, cbuf[CMSG_SPACE(sizeof(int))];
    struct iovec iov = { &byte, 1 };
    struct msghdr m = { .msg_iov = &iov, .msg_iovlen = 1, .msg_control = cbuf, .msg_controllen = sizeof(cbuf) };
    struct cmsghdr *c = CMSG_FIRSTHDR(&m);

    if (nullfd < 0) nullfd = open("/dev/null", O_RDONLY | O_CLOEXEC);
    c->cmsg_level = SOL_SOCKET;
    c->cmsg_type = SCM_RIGHTS;
    c->cmsg_len = CMSG_LEN(sizeof(int));
    memcpy(CMSG_DATA(c), &nullfd, sizeof(int));
    if (sendmsg(s, &m, MSG_NOSIGNAL) < 0) klog("send fence: %s", strerror(errno));
}

static int connect_hwc(void)
{
    struct sockaddr_un a = { .sun_family = AF_UNIX };
    strncpy(a.sun_path, SOCK_PATH, sizeof(a.sun_path) - 1);
    for (;;) {
        int s = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
        if (s >= 0 && connect(s, (struct sockaddr *)&a, sizeof(a)) == 0) return s;
        if (s >= 0) close(s);
        sleep(1);
    }
}

/*
 * GPU mode (androidboot.redroid_gpu_mode=host, virtio-gpu with virgl): the
 * frame is a virgl resource that lives on the host GPU. hwcomposer sends a
 * libdrm gralloc_handle (magic 0x60585350) with width/height/stride and the
 * buffer's dmabuf. We import it into the render node, ask virtio-gpu to copy
 * the texture into guest memory (TRANSFER_FROM_HOST), wait, and read it through
 * the dmabuf mmap like any other buffer.
 */
#define GBM_HANDLE_MAGIC 0x60585350u

struct gbm_frame { uint32_t w, h, format, stride; };

static int drm_fd = -1;

static int gbm_frame_parse(const uint8_t *buf, ssize_t len, struct gbm_frame *f)
{
    const uint32_t *w = (const uint32_t *)buf;
    if (len < 44 || w[4] != GBM_HANDLE_MAGIC) return 0;
    f->w = w[6]; f->h = w[7]; f->format = w[8]; f->stride = w[10];
    return f->w && f->h && f->stride >= f->w * 4;
}

static struct { uint32_t handle; void *ptr; size_t size; } maps[8];

/* Copy a GPU frame to the CPU; returns a readable pointer or NULL. */
static const uint8_t *gpu_frame_read(int dmabuf, const struct gbm_frame *f)
{
    struct drm_prime_handle ph = { .fd = dmabuf };
    size_t size = (size_t)f->stride * f->h;
    if (drm_fd < 0) drm_fd = open("/dev/dri/renderD128", O_RDWR | O_CLOEXEC);
    if (drm_fd < 0) { klog("open renderD128: %s", strerror(errno)); return NULL; }
    if (ioctl(drm_fd, DRM_IOCTL_PRIME_FD_TO_HANDLE, &ph)) { klog("prime import: %s", strerror(errno)); return NULL; }
    struct drm_virtgpu_3d_transfer_from_host xfer = {
        /* stride must stay 0 for non-blob resources: the kernel rejects it (EINVAL) */
        .bo_handle = ph.handle, .box = { 0, 0, 0, f->w, f->h, 1 },
    };
    if (ioctl(drm_fd, DRM_IOCTL_VIRTGPU_TRANSFER_FROM_HOST, &xfer)) { klog("transfer: %s", strerror(errno)); return NULL; }
    struct drm_virtgpu_3d_wait wait = { .handle = ph.handle };
    if (ioctl(drm_fd, DRM_IOCTL_VIRTGPU_WAIT, &wait)) { klog("wait: %s", strerror(errno)); return NULL; }
    for (unsigned i = 0; i < 8; i++)
        if (maps[i].ptr && maps[i].handle == ph.handle && maps[i].size == size) return maps[i].ptr;
    void *p = mmap(NULL, size, PROT_READ, MAP_SHARED, dmabuf, 0);
    if (p == MAP_FAILED) { klog("dmabuf mmap: %s", strerror(errno)); return NULL; }
    static unsigned next;
    unsigned slot = next++ % 8;
    if (maps[slot].ptr) munmap(maps[slot].ptr, maps[slot].size);
    maps[slot].handle = ph.handle; maps[slot].ptr = p; maps[slot].size = size;
    return p;
}

static uint32_t disp_w, disp_h;

static void read_geometry(void)
{
    char buf[4096] = { 0 };
    int fd = open("/proc/cmdline", O_RDONLY | O_CLOEXEC);
    if (fd >= 0) { (void)!read(fd, buf, sizeof(buf) - 1); close(fd); }
    char *p;
    if ((p = strstr(buf, "redroid_width="))) disp_w = strtoul(p + 14, NULL, 10);
    if ((p = strstr(buf, "redroid_height="))) disp_h = strtoul(p + 15, NULL, 10);
    if (!disp_w || !disp_h) { disp_w = fb.var.xres; disp_h = fb.var.yres; }
    klog("display %ux%u (frames are RGBA_8888, stride = width)", disp_w, disp_h);
}

int main(void)
{
    if (fb_open()) return 1;
    read_geometry();
    for (;;) {
        int s = connect_hwc();
        unsigned long frames = 0;
        time_t t0 = time(NULL);
        klog("connected to %s", SOCK_PATH);
        /* Layout-agnostic receive: any message >= 40 bytes is (the start of) a
         * gralloc_handle_t; an fd (SCM_RIGHTS) may ride on it or come in a
         * following message. The first messages are logged to pin the protocol. */
        unsigned long msgs = 0;
        uint32_t hsize = 0, hoff = 0;
        for (;;) {
            uint8_t buf[4096];
            char cbuf[CMSG_SPACE(sizeof(int) * 4)];
            struct iovec iov = { buf, sizeof(buf) };
            struct msghdr m = { .msg_iov = &iov, .msg_iovlen = 1, .msg_control = cbuf, .msg_controllen = sizeof(cbuf) };
            int fds[4], nfds = 0;
            ssize_t r = recvmsg(s, &m, MSG_CMSG_CLOEXEC);
            if (r <= 0) { klog("hwc closed (%s)", r < 0 ? strerror(errno) : "eof"); break; }
            for (struct cmsghdr *c = CMSG_FIRSTHDR(&m); c; c = CMSG_NXTHDR(&m, c))
                if (c->cmsg_level == SOL_SOCKET && c->cmsg_type == SCM_RIGHTS) {
                    int k = (c->cmsg_len - CMSG_LEN(0)) / sizeof(int);
                    for (int i = 0; i < k && nfds < 4; i++) fds[nfds++] = ((int *)CMSG_DATA(c))[i];
                }
            if (msgs++ < 4) {
                uint32_t *w = (uint32_t *)buf;
                klog("msg %lu: %zd bytes, %d fd(s): %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x %08x",
                     msgs, r, nfds, w[0], w[1], w[2], w[3], w[4], w[5], w[6], w[7], w[8], w[9], w[10],
                     w[11], w[12], w[13], w[14], w[15], w[16]);
            }
            /* Protocol (reverse-engineered, redroid 12 hwcomposer <-> vncserver):
             *  1. server: gralloc private_handle_t as plain bytes (64 B; AOSP
             *     gralloc.default layout: native_handle{12,1,8}, fd, magic 0x3141592,
             *     flags, size, offset, base, pid, ...) - no width/height/stride;
             *  2. server: 1 byte carrying the buffer fd (SCM_RIGHTS);
             *  3. client: 1 byte + a release-fence fd (SCM_RIGHTS). hwcomposer
             *     sync_wait()s it (= poll) before reusing the buffer, so an
             *     always-readable fd (/dev/null) is an already-signalled fence.
             *     Without this reply the server never sends another frame. */
            if (r >= 32 && ((uint32_t *)buf)[4] == 0x3141592) {
                hsize = ((uint32_t *)buf)[6];
                hoff = ((uint32_t *)buf)[7];
            }
            struct gbm_frame gf;
            if (nfds > 0 && gbm_frame_parse(buf, r, &gf)) {
                const uint8_t *src = gpu_frame_read(fds[0], &gf);
                if (src) {
                    struct gralloc_handle g = { .width = gf.w, .height = gf.h, .format = gf.format, .stride = gf.stride };
                    int d = gf.stride == gf.w * 4 ? blit_rows_raw(src, gf.w, gf.h) : -1;
                    if (d < 0) blit(src, &g);
                    if (frames < 3) klog("gpu frame %lu: %ux%u stride %u, %d dirty rows", frames, gf.w, gf.h, gf.stride, d);
                }
                send_fence(s);
                if (++frames % 50 == 0)
                    klog("%lu frames (%.1f fps)", frames, frames / (double)(time(NULL) - t0 + 1));
            } else if (nfds > 0 && hsize) {
                struct gralloc_handle g = { .width = disp_w, .height = disp_h, .format = 1, .stride = disp_w * 4 };
                if ((uint64_t)g.stride * g.height <= hsize) {
                    void *p = mmap(NULL, hsize, PROT_READ, MAP_SHARED, fds[0], 0);
                    if (frames == 0)
                        klog("first frame: size=%u off=%u mmap=%s", hsize, hoff, p == MAP_FAILED ? strerror(errno) : "ok");
                    if (p != MAP_FAILED) {
                        int d = blit_rows_raw((uint8_t *)p + hoff, g.width, g.height);
                        if (d < 0) blit((uint8_t *)p + hoff, &g);
                        if (frames < 3) klog("frame %lu: %s, %d dirty rows", frames, d < 0 ? "swizzle" : "raw", d);
                        munmap(p, hsize);
                    }
                } else if (frames == 0) {
                    klog("buffer size %u too small for %ux%u", hsize, disp_w, disp_h);
                }
                send_fence(s);
                hsize = 0;
                if (++frames % 50 == 0)
                    klog("%lu frames (%.1f fps)", frames, frames / (double)(time(NULL) - t0 + 1));
            }
            for (int i = 0; i < nfds; i++) close(fds[i]);
        }
        close(s);
        sleep(1);
    }
}
