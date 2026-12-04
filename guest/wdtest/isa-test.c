/*
 * wd-isa-test — differential A64 tester for the browser engine (TCG -> wasm).
 * Blocks come from gen-isa-test.py (seeded random integer/bitfield/branch/
 * load-store/NEON/FP instructions). For every block:
 *   cold = result of its 1st run   (the wasm engine interprets fresh TBs)
 *   hot  = result after REPS runs  (by then the TB is compiled to wasm)
 * Prints "MISMATCH" when cold != hot (backend bug, no reference needed) and a
 * per-block hash list to diff against native QEMU:  wd-isa-test [reps] [from] [to] [-v]
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef void (*blk_fn)(uint64_t *);
extern blk_fn blk_table[];
extern uint64_t blk_count;

#define ST_WORDS (48 + 32 + 16)   /* regs, v regs, nzcv, scratch(256B), slack */

static uint64_t rng;
static uint64_t next(void) { rng ^= rng << 13; rng ^= rng >> 7; rng ^= rng << 17; return rng; }

static void seed_state(uint64_t *st, int blk)
{
    rng = 0x9e3779b97f4a7c15ull * (blk + 1);
    for (int i = 0; i < ST_WORDS; i++) {
        uint64_t r = next();
        switch (next() % 8) {            /* bias towards edge values */
        case 0: r = 0; break;
        case 1: r = ~0ull; break;
        case 2: r = 1ull << (next() % 64); break;
        case 3: r &= 0xff; break;
        case 4: r = (uint64_t)(int64_t)(int32_t)r; break;
        default: break;
        }
        st[i] = r;
    }
    st[32] = (next() & 0xf) << 28;       /* NZCV */
}

static uint64_t hash(const uint64_t *st)
{
    uint64_t h = 0xcbf29ce484222325ull;
    for (int i = 0; i < ST_WORDS; i++) { h ^= st[i]; h *= 0x100000001b3ull; h ^= h >> 29; }
    return h;
}

static void dump(const char *tag, const uint64_t *st)
{
    printf("  %s:", tag);
    for (int i = 0; i < 33; i++) printf(" %d=%016llx", i, (unsigned long long)st[i]);
    printf("\n");
}

int main(int argc, char **argv)
{
    int reps = argc > 1 ? atoi(argv[1]) : 1600;
    int from = argc > 2 ? atoi(argv[2]) : 0;
    int to = argc > 3 ? atoi(argv[3]) : (int)blk_count;
    int verbose = argc > 4;
    static uint64_t st[ST_WORDS], cold[ST_WORDS];
    uint64_t all = 0;
    int bad = 0;
    setvbuf(stdout, NULL, _IOLBF, 0);
    for (int b = from; b < to && b < (int)blk_count; b++) {
        seed_state(st, b);
        blk_table[b](st);
        memcpy(cold, st, sizeof st);
        for (int r = 1; r < reps; r++) { seed_state(st, b); blk_table[b](st); }
        uint64_t hc = hash(cold), hh = hash(st);
        if (hc != hh) {
            printf("MISMATCH blk %d cold %016llx hot %016llx\n", b,
                   (unsigned long long)hc, (unsigned long long)hh);
            for (int i = 0; i < ST_WORDS; i++)
                if (cold[i] != st[i]) printf("  word %d: cold %016llx hot %016llx\n", i,
                                             (unsigned long long)cold[i], (unsigned long long)st[i]);
            bad++;
        }
        if (verbose) { printf("blk %d %016llx\n", b, (unsigned long long)hh); dump("out", st); }
        all = all * 31 + hh;
        if (b % 100 == 99 || b == to - 1) printf("H %d-%d %016llx\n", b - b % 100, b, (unsigned long long)all), all = 0;
    }
    printf("RESULT: %s (%d cold/hot mismatches)\n", bad ? "FAIL" : "DONE", bad);
    return bad != 0;
}
