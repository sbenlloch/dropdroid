/*
 * wd-lat-test — where does guest time go when the CPU is idle?
 *   sleep:    clock_nanosleep(N us) actual duration (timer interrupt latency)
 *   pingpong: two threads hand a token back and forth through a futex
 *             (cross-vCPU wakeup latency: IPI + scheduler)
 *   cpu:      a dependent integer loop (raw emulated CPU speed)
 * Usage: wd-lat-test [iterations=200]
 */
#define _GNU_SOURCE
#include <linux/futex.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

static double now_us(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1e6 + t.tv_nsec / 1e3;
}

static void sleep_test(int us, int n)
{
    double sum = 0, mx = 0;
    for (int i = 0; i < n; i++) {
        struct timespec ts = { 0, us * 1000L };
        double t0 = now_us();
        clock_nanosleep(CLOCK_MONOTONIC, 0, &ts, NULL);
        double d = now_us() - t0;
        sum += d;
        if (d > mx) mx = d;
    }
    printf("sleep %6d us: avg %8.0f us  max %8.0f us\n", us, sum / n, mx);
}

static volatile int token;
static int futex(volatile int *a, int op, int v) { return syscall(SYS_futex, a, op, v, NULL, NULL, 0); }

static void *ponger(void *arg)
{
    int n = *(int *)arg;
    for (int i = 0; i < n; i++) {
        while (__atomic_load_n(&token, __ATOMIC_ACQUIRE) != 1) futex(&token, FUTEX_WAIT, 0);
        __atomic_store_n(&token, 0, __ATOMIC_RELEASE);
        futex(&token, FUTEX_WAKE, 1);
    }
    return NULL;
}

int main(int argc, char **argv)
{
    int n = argc > 1 ? atoi(argv[1]) : 200;
    setvbuf(stdout, NULL, _IONBF, 0);
    sleep_test(100, n);
    sleep_test(1000, n);
    sleep_test(10000, n / 4 + 1);

    pthread_t th;
    pthread_create(&th, NULL, ponger, &n);
    double t0 = now_us(), mx = 0;
    for (int i = 0; i < n; i++) {
        double a = now_us();
        __atomic_store_n(&token, 1, __ATOMIC_RELEASE);
        futex(&token, FUTEX_WAKE, 1);
        while (__atomic_load_n(&token, __ATOMIC_ACQUIRE) != 0) futex(&token, FUTEX_WAIT, 1);
        double d = now_us() - a;
        if (d > mx) mx = d;
    }
    printf("futex ping-pong: avg %8.0f us  max %8.0f us (round trip)\n", (now_us() - t0) / n, mx);
    pthread_join(th, NULL);

    volatile uint64_t x = 1;
    t0 = now_us();
    uint64_t v = x;
    for (long i = 0; i < 20000000; i++) v = v * 6364136223846793005ULL + 1442695040888963407ULL;
    x = v;
    double d = now_us() - t0;
    printf("cpu: 20M dependent mul-add in %.0f ms (%.1f M iter/s)\n", d / 1000, 20e6 / d);
    return 0;
}
