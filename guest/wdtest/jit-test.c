/*
 * jit-test — does guest-generated code run correctly? (WebDroid engine check)
 *
 * In the browser engine (TCG -> wasm), zygote crashed with the ART JIT on and
 * apps crash in RenderThread (ANGLE/Vulkan shader JIT); natively all is fine.
 * This exercises what a JIT does, from simple to nasty, and prints PASS/FAIL:
 *   1  single RWX mapping: write fn, run, rewrite in place, run again
 *   2  dual mapping (memfd: RW view + RX view, like ART / Mesa)
 *   3  many rewrites of the same address (TB invalidation churn)
 *   4  cross-thread: a writer recycles code-cache slots, publishes, others run
 *   5  memory ordering: store-buffering litmus with dmb ish (r1=r2=0 forbidden)
 * Static binary (glibc), no Android deps:  jit-test [iterations]
 */
#define _GNU_SOURCE
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>

typedef int (*fn_t)(void);

/* movz w0, #imm ; ret */
static void emit_ret_imm(uint32_t *p, uint16_t imm)
{
    p[0] = 0x52800000u | ((uint32_t)imm << 5);
    p[1] = 0xd65f03c0u;
}

static void sync_code(void *rx, size_t len)
{
    __builtin___clear_cache((char *)rx, (char *)rx + len);
}

static int fails;
#define CHECK(name, got, want) do { \
    if ((got) != (want)) { printf("FAIL %s: got %d want %d\n", name, (got), (want)); fails++; } \
} while (0)

static void t1_rwx(int iters)
{
    uint32_t *p = mmap(NULL, 4096, PROT_READ | PROT_WRITE | PROT_EXEC,
                       MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (p == MAP_FAILED) { perror("mmap rwx"); fails++; return; }
    for (int i = 0; i < iters; i++) {
        uint16_t v = (uint16_t)(i * 7 + 1);
        emit_ret_imm(p, v);
        sync_code(p, 8);
        CHECK("t1 rwx rewrite", ((fn_t)p)(), v);
    }
    munmap(p, 4096);
    printf("t1 rwx: done\n");
}

static void t2_dual(int iters)
{
    int fd = memfd_create("jit-test", 0);
    if (fd < 0 || ftruncate(fd, 65536)) { perror("memfd"); fails++; return; }
    uint32_t *rw = mmap(NULL, 65536, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    uint32_t *rx = mmap(NULL, 65536, PROT_READ | PROT_EXEC, MAP_SHARED, fd, 0);
    if (rw == MAP_FAILED || rx == MAP_FAILED) { perror("mmap dual"); fails++; return; }
    for (int i = 0; i < iters; i++) {
        int slot = (i % 16) * 64;            /* reuse a few slots, like a code cache */
        uint16_t v = (uint16_t)(i * 13 + 3);
        emit_ret_imm(rw + slot, v);
        sync_code(rx + slot, 8);
        CHECK("t2 dual-map", ((fn_t)(rx + slot))(), v);
    }
    munmap(rw, 65536); munmap(rx, 65536); close(fd);
    printf("t2 dual: done\n");
}

static void t3_churn(int iters)
{
    uint32_t *p = mmap(NULL, 4096, PROT_READ | PROT_WRITE | PROT_EXEC,
                       MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    int bad = 0;
    for (int i = 0; i < iters * 20; i++) {
        uint16_t v = (uint16_t)(i & 0xffff);
        emit_ret_imm(p, v);
        sync_code(p, 8);
        for (int k = 0; k < 3; k++) {        /* run it a few times so it gets hot */
            if (((fn_t)p)() != v) bad++;
        }
    }
    CHECK("t3 churn mismatches", bad, 0);
    munmap(p, 4096);
    printf("t3 churn: done\n");
}

/*
 * t4 — the way real JITs share code across threads (ART code cache, SwiftShader
 * routines): the compiler thread writes a routine into a *free* slot of a code
 * cache that is recycled, then publishes the pointer; other threads call
 * whatever is published. (Rewriting code *while another vCPU is executing it*
 * is racy in every QEMU MTTCG -- the TB is invalidated before the store lands,
 * so a concurrent retranslation can pick up the old bytes -- and no real JIT
 * does it, so it is not tested here.)
 */
#define T4_SLOTS 16
static uint32_t *t4_cache;
static fn_t volatile t4_fn;
static volatile int t4_gen, t4_stop, t4_bad, t4_runs;

static void *t4_runner(void *arg)
{
    while (!t4_stop) {
        int g = __atomic_load_n(&t4_gen, __ATOMIC_ACQUIRE);
        fn_t f = __atomic_load_n(&t4_fn, __ATOMIC_ACQUIRE);
        int g2 = __atomic_load_n(&t4_gen, __ATOMIC_ACQUIRE);
        int r = f();
        /* f was published together with gen g (consistent snapshot) */
        if (g >= 0 && g == g2 && r != (g & 0xffff)) {   /* -1: publishing */
            if (t4_bad < 5) printf("  stale: gen %d ran %d\n", g, r);
            t4_bad++;
        }
        t4_runs++;
    }
    return NULL;
}

static void t4_cross(int iters)
{
    pthread_t th;
    t4_cache = mmap(NULL, T4_SLOTS * 4096, PROT_READ | PROT_WRITE | PROT_EXEC,
                    MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    emit_ret_imm(t4_cache, 0);
    sync_code(t4_cache, 8);
    t4_fn = (fn_t)t4_cache;
    pthread_create(&th, NULL, t4_runner, NULL);
    for (int i = 1; i <= iters; i++) {
        /* next slot: not the published one, recycled every T4_SLOTS gens */
        uint32_t *slot = t4_cache + (i % T4_SLOTS) * 1024 + (i % 7) * 4;
        emit_ret_imm(slot, (uint16_t)i);
        sync_code(slot, 8);
        __atomic_store_n(&t4_gen, -1, __ATOMIC_RELEASE);
        __atomic_store_n(&t4_fn, (fn_t)slot, __ATOMIC_RELEASE);
        __atomic_store_n(&t4_gen, i, __ATOMIC_RELEASE);
        usleep(2000);
    }
    t4_stop = 1;
    pthread_join(th, NULL);
    printf("t4 cross-thread publish: %d runs\n", t4_runs);
    CHECK("t4 cross-thread stale results", t4_bad, 0);
}

/*
 * t5 — SB litmus:  A: x=1; dmb ish; r1=y     B: y=1; dmb ish; r2=x
 * r1 == r2 == 0 is forbidden by the barrier. On an x86 host it shows up as
 * soon as the guest dmb is not turned into a real fence (store buffer).
 */
static volatile int sb_x, sb_y, sb_r[2], sb_go, sb_done;

static void *t5_thread(void *arg)
{
    long me = (long)arg;
    volatile int *mine = me ? &sb_y : &sb_x, *other = me ? &sb_x : &sb_y;
    for (int it = 1; ; it++) {
        int g;
        while ((g = __atomic_load_n(&sb_go, __ATOMIC_ACQUIRE)) >= 0 && g < it)
            ;
        if (g < 0) break;
        int r;
        __asm__ volatile("str %w2, [%1]\n\tdmb ish\n\tldr %w0, [%3]"
                         : "=&r"(r) : "r"(mine), "r"(1), "r"(other) : "memory");
        sb_r[me] = r;
        __atomic_add_fetch(&sb_done, 1, __ATOMIC_ACQ_REL);
    }
    return NULL;
}

static void t5_sb(int iters)
{
    pthread_t a, b;
    int forbidden = 0;
    pthread_create(&a, NULL, t5_thread, (void *)0L);
    pthread_create(&b, NULL, t5_thread, (void *)1L);
    for (int it = 1; it <= iters; it++) {
        sb_x = sb_y = 0;
        sb_done = 0;
        __atomic_store_n(&sb_go, it, __ATOMIC_RELEASE);
        while (__atomic_load_n(&sb_done, __ATOMIC_ACQUIRE) < 2)
            ;
        if (sb_r[0] == 0 && sb_r[1] == 0) forbidden++;
    }
    __atomic_store_n(&sb_go, -1, __ATOMIC_RELEASE);
    pthread_join(a, NULL); pthread_join(b, NULL);
    printf("t5 store-buffering litmus: %d iterations\n", iters);
    CHECK("t5 forbidden r1=r2=0 outcomes", forbidden, 0);
}

int main(int argc, char **argv)
{
    int iters = argc > 1 ? atoi(argv[1]) : 200;
    setvbuf(stdout, NULL, _IONBF, 0);
    t1_rwx(iters);
    t2_dual(iters);
    t3_churn(iters);
    t4_cross(iters);
    t5_sb(iters * 500);
    printf(fails ? "RESULT: FAIL (%d)\n" : "RESULT: PASS\n", fails);
    return fails != 0;
}
