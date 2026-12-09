/*
 * wd-watch — debugging aid for the GPU guest.
 *
 * When Android stops making progress the shell and logcat die with it, but the
 * kernel can still say which tasks are blocked and where. Every 30 s this asks
 * for SysRq 'w' (uninterruptible tasks with stacks) and 'l' (backtrace of every
 * CPU); the output lands in the kernel log, which the page shows. Started only
 * with androidboot.webdroid_watch=1. Static binary, depends on nothing.
 */
#include <fcntl.h>
#include <unistd.h>

static void sysrq(char key)
{
    int fd = open("/proc/sysrq-trigger", O_WRONLY | O_CLOEXEC);
    if (fd >= 0) {
        (void)!write(fd, &key, 1);
        close(fd);
    }
}

int main(void)
{
    for (;;) {
        sleep(30);
        sysrq('w');
        sysrq('l');
    }
}
