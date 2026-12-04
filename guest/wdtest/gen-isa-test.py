#!/usr/bin/env python3
"""Generate isa-blocks.S: seeded random blocks of A64 instructions for
wd-isa-test, a differential tester for the browser engine (TCG -> wasm).

Each block is a function  void blk_N(uint64_t *st):
    x16 = st; load x0-x15, v0-v7, NZCV from st; run ~24 random instructions
    (integer, bitfield, conditional, branches, loads/stores into a scratch area
    of st, NEON, FP); store everything back.
The driver (isa-test.c) runs every block from a seeded state, hashes the result
and compares (a) the first run (the wasm engine interprets new TBs) with a run
after the TB was compiled to wasm, and (b) native QEMU vs the browser.

Usage: gen-isa-test.py OUT.S [nblocks] [seed]
"""
import random
import sys

out = sys.argv[1]
NB = int(sys.argv[2]) if len(sys.argv) > 2 else 2000
R = random.Random(int(sys.argv[3]) if len(sys.argv) > 3 else 1234)

SCRATCH = 8 * 48           # byte offset of the scratch area inside st
SCRATCH_LEN = 256
CONDS = "eq ne cs cc mi pl vs vc hi ls ge lt gt le".split()


def x(): return f"x{R.randrange(16)}"
def w(): return f"w{R.randrange(16)}"
def v(): return f"v{R.randrange(8)}"


def reg(sf): return x() if sf else w()


def bitmask_imm(size):
    """A valid A64 logical immediate for a `size`-bit register."""
    e = R.choice([e for e in (2, 4, 8, 16, 32, 64) if e <= size])
    ones = R.randrange(1, e)
    rot = R.randrange(e)
    elt = (1 << ones) - 1
    elt = ((elt >> rot) | (elt << (e - rot))) & ((1 << e) - 1)
    val = 0
    for i in range(size // e):
        val |= elt << (i * e)
    return hex(val)


def int_insn():
    sf = R.random() < 0.6
    n = 64 if sf else 32
    d, a, b = reg(sf), reg(sf), reg(sf)
    k = R.randrange(40)
    if k == 0:
        return f"{R.choice(['add','adds','sub','subs'])} {d}, {a}, #{R.randrange(4096)}" + R.choice(["", ", lsl #12"])
    if k == 1:
        return f"{R.choice(['add','adds','sub','subs'])} {d}, {a}, {b}, {R.choice(['lsl','lsr','asr'])} #{R.randrange(n)}"
    if k == 2:
        ext = R.choice(["uxtb", "uxth", "uxtw", "sxtb", "sxth", "sxtw"] + (["uxtx", "sxtx"] if sf else []))
        m = w() if sf and ext[-1] != "x" else b
        return f"{R.choice(['add','adds','sub','subs'])} {d}, {a}, {m}, {ext} #{R.randrange(5)}"
    if k == 3:
        return f"{R.choice(['and','orr','eor','ands'])} {d}, {a}, #{bitmask_imm(n)}"
    if k == 4:
        return f"{R.choice(['and','orr','eor','bic','orn','eon','ands','bics'])} {d}, {a}, {b}, {R.choice(['lsl','lsr','asr','ror'])} #{R.randrange(n)}"
    if k == 5:
        return f"{R.choice(['madd','msub'])} {d}, {a}, {b}, {reg(sf)}"
    if k == 6:
        return f"{R.choice(['smaddl','umaddl','smsubl','umsubl'])} {x()}, {w()}, {w()}, {x()}"
    if k == 7:
        return f"{R.choice(['smulh','umulh'])} {x()}, {x()}, {x()}"
    if k == 8:
        return f"{R.choice(['udiv','sdiv'])} {d}, {a}, {b}"
    if k == 9:
        return f"{R.choice(['lslv','lsrv','asrv','rorv'])} {d}, {a}, {b}"
    if k == 10:
        return f"{R.choice(['lsl','lsr','asr','ror'])} {d}, {a}, #{R.randrange(n)}"
    if k == 11:
        ops = ["clz", "cls", "rbit", "rev", "rev16"] + (["rev32"] if sf else [])
        return f"{R.choice(ops)} {d}, {a}"
    if k == 12:
        lsb = R.randrange(n)
        wid = R.randrange(1, n - lsb + 1)
        return f"{R.choice(['ubfx','sbfx','bfxil','ubfiz','sbfiz','bfi'])} {d}, {a}, #{lsb}, #{wid}"
    if k == 13:
        return f"extr {d}, {a}, {b}, #{R.randrange(n)}"
    if k == 14:
        return f"{R.choice(['csel','csinc','csinv','csneg'])} {d}, {a}, {b}, {R.choice(CONDS)}"
    if k == 15:
        return f"{R.choice(['cset','csetm'])} {d}, {R.choice(CONDS)}"
    if k == 16:
        return f"{R.choice(['ccmp','ccmn'])} {a}, {b}, #{R.randrange(16)}, {R.choice(CONDS)}"
    if k == 17:
        return f"{R.choice(['ccmp','ccmn'])} {a}, #{R.randrange(32)}, #{R.randrange(16)}, {R.choice(CONDS)}"
    if k == 18:
        return f"{R.choice(['adc','adcs','sbc','sbcs'])} {d}, {a}, {b}" if R.random() < 0.8 else f"{R.choice(['ngc','ngcs'])} {d}, {a}"
    if k == 19:
        sh = R.randrange(4 if sf else 2) * 16
        return f"{R.choice(['movz','movn','movk'])} {d}, #{R.randrange(65536)}, lsl #{sh}"
    if k == 20:
        return R.choice([f"{R.choice(['sxtb','sxth'])} {d}, {w()}", f"{R.choice(['uxtb','uxth'])} {w()}, {w()}", f"sxtw {x()}, {w()}"])
    if k == 21:
        return f"{R.choice(['cmp','cmn','tst'])} {a}, {b}"
    if k == 22:
        return f"{R.choice(['cmp','cmn'])} {a}, #{R.randrange(4096)}"
    if k == 23:
        return f"{R.choice(['neg','negs','mvn'])} {d}, {a}"
    if k == 24:
        return f"{R.choice(['mul','mneg'])} {d}, {a}, {b}"
    if k == 25:
        return f"{R.choice(['smull','umull','smnegl','umnegl'])} {x()}, {w()}, {w()}"
    if k == 26:
        return f"tst {a}, #{bitmask_imm(n)}"
    # loads / stores in the scratch area
    if k in (27, 28, 29):
        sz, ops = R.choice([(1, ["ldrb", "ldrsb", "strb"]), (2, ["ldrh", "ldrsh", "strh"]),
                            (4, ["ldr", "ldrsw", "str"]), (8, ["ldr", "str"])])
        op = R.choice(ops)
        off = SCRATCH + R.randrange(SCRATCH_LEN // sz) * sz
        if op in ("ldr", "str"):
            r = x() if sz == 8 else w()
        elif op in ("ldrsb", "ldrsh"):
            r = reg(R.random() < 0.5)
        elif op == "ldrsw":
            r = x()
        else:
            r = w()
        return f"{op} {r}, [x16, #{off}]"
    if k == 30:
        off = R.randrange(SCRATCH_LEN // 16 - 1) * 16
        sf2 = R.random() < 0.5
        r1, r2 = reg(sf2), reg(sf2)
        if R.random() < 0.5:
            if r1[1:] == r2[1:]:
                r2 = ("x" if sf2 else "w") + str((int(r1[1:]) + 1) % 16)
            return f"add x17, x16, #{SCRATCH}\n\tldp {r1}, {r2}, [x17, #{off}]"
        return f"add x17, x16, #{SCRATCH}\n\tstp {r1}, {r2}, [x17, #{off}]"
    if k == 31:
        return f"add x17, x16, #{SCRATCH}\n\tldur {reg(R.random() < 0.5)}, [x17, #{R.randrange(1, 240)}]"
    if k == 32:  # forward branches: brcond paths of the backend
        lab = R.randrange(10**9)
        br = R.choice([f"cbz {a}, .L{lab}", f"cbnz {a}, .L{lab}",
                       f"tbz {a}, #{R.randrange(n)}, .L{lab}", f"tbnz {a}, #{R.randrange(n)}, .L{lab}",
                       f"b.{R.choice(CONDS)} .L{lab}"])
        return f"{br}\n\t{int_insn()}\n.L{lab}:"
    if k == 33:  # exclusive pair, retried like real code (a store-exclusive
        # may fail spuriously, e.g. after a fault between the pair: not a bug)
        off = SCRATCH + R.randrange(SCRATCH_LEN // 8) * 8
        r, t = x(), x()
        while t == r:
            t = x()
        lab = R.randrange(10**9)
        return (f"add x17, x16, #{off}\n.Lx{lab}:\n\tldaxr {r}, [x17]\n\tadd {t}, {r}, #{R.randrange(100)}\n"
                f"\tstlxr w18, {t}, [x17]\n\tcbnz w18, .Lx{lab}")
    if k == 34:
        return f"{R.choice(['lsl','lsr','asr'])} {d}, {a}, {b}"
    if k == 35:
        return f"mov {d}, #{bitmask_imm(n)}"
    if k == 36:
        return f"{R.choice(['crc32b','crc32h','crc32w','crc32cb','crc32ch','crc32cw'])} {w()}, {w()}, {w()}"
    return fp_or_simd()


ARR_ALL = ["8b", "16b", "4h", "8h", "2s", "4s"]
ARR_Q = ["16b", "8h", "4s", "2d"]


def fp_or_simd():
    k = R.randrange(26)
    d, a, b = v(), v(), v()
    if k == 0:
        arr = R.choice(ARR_Q)
        return f"{R.choice(['add','sub','cmeq','cmgt','cmge','cmhi','cmhs','uqadd','sqadd','uqsub','sqsub','addp','ushl','sshl','cmtst'])} {d}.{arr}, {a}.{arr}, {b}.{arr}"
    if k == 1:
        arr = R.choice(ARR_ALL)
        return f"{R.choice(['mul','umax','smax','umin','smin','uabd','sabd','mla','mls','uhadd','shadd','urhadd','umaxp','sminp'])} {d}.{arr}, {a}.{arr}, {b}.{arr}"
    if k == 2:
        return f"{R.choice(['and','orr','eor','bic','orn','bsl','bit','bif'])} {d}.16b, {a}.16b, {b}.16b"
    if k == 3:
        arr = R.choice(ARR_Q)
        bits = {"16b": 8, "8h": 16, "4s": 32, "2d": 64}[arr]
        op = R.choice(["shl", "ushr", "sshr", "usra", "ssra", "sri", "sli", "urshr", "srshr"])
        sh = R.randrange(bits) if op in ("shl", "sli") else R.randrange(1, bits + 1)
        return f"{op} {d}.{arr}, {a}.{arr}, #{sh}"
    if k == 4:
        arr = R.choice(ARR_Q)
        return f"{R.choice(['zip1','zip2','uzp1','uzp2','trn1','trn2'])} {d}.{arr}, {a}.{arr}, {b}.{arr}"
    if k == 5:
        return f"ext {d}.16b, {a}.16b, {b}.16b, #{R.randrange(16)}"
    if k == 6:
        return f"tbl {d}.16b, {{{a}.16b}}, {b}.16b"
    if k == 7:
        return R.choice([f"cnt {d}.16b, {a}.16b", f"rev64 {d}.4s, {a}.4s", f"rev32 {d}.8h, {a}.8h",
                         f"rev16 {d}.16b, {a}.16b", f"not {d}.16b, {a}.16b", f"neg {d}.2d, {a}.2d",
                         f"abs {d}.4s, {a}.4s", f"clz {d}.8h, {a}.8h", f"cls {d}.4s, {a}.4s",
                         f"cmeq {d}.4s, {a}.4s, #0", f"cmlt {d}.8h, {a}.8h, #0"])
    if k == 8:
        return R.choice([f"addv b{R.randrange(8)}, {a}.16b", f"addv h{R.randrange(8)}, {a}.8h",
                         f"umaxv s{R.randrange(8)}, {a}.4s", f"uminv b{R.randrange(8)}, {a}.16b",
                         f"smaxv h{R.randrange(8)}, {a}.8h", f"uaddlv h{R.randrange(8)}, {a}.16b",
                         f"addp d{R.randrange(8)}, {a}.2d"])
    if k == 9:
        return R.choice([f"dup {d}.4s, {w()}", f"dup {d}.2d, {x()}", f"dup {d}.16b, {a}.b[{R.randrange(16)}]",
                         f"ins {d}.s[{R.randrange(4)}], {w()}", f"ins {d}.d[{R.randrange(2)}], {x()}",
                         f"ins {d}.h[{R.randrange(8)}], {a}.h[{R.randrange(8)}]"])
    if k == 10:
        return R.choice([f"umov {w()}, {a}.b[{R.randrange(16)}]", f"umov {x()}, {a}.d[{R.randrange(2)}]",
                         f"smov {x()}, {a}.h[{R.randrange(8)}]", f"smov {w()}, {a}.b[{R.randrange(16)}]",
                         f"fmov {x()}, d{R.randrange(8)}", f"fmov d{R.randrange(8)}, {x()}",
                         f"fmov {w()}, s{R.randrange(8)}", f"fmov {x()}, {a}.d[1]"])
    if k == 11:
        return R.choice([f"xtn {d}.8b, {a}.8h", f"xtn2 {d}.16b, {a}.8h", f"uxtl {d}.4s, {a}.4h",
                         f"sxtl2 {d}.2d, {a}.4s", f"uqxtn {d}.4h, {a}.4s", f"sqxtn {d}.2s, {a}.2d",
                         f"shrn {d}.8b, {a}.8h, #{R.randrange(1, 9)}", f"rshrn {d}.4h, {a}.4s, #{R.randrange(1, 17)}"])
    if k == 12:
        return R.choice([f"umull {d}.8h, {a}.8b, {b}.8b", f"smull2 {d}.4s, {a}.8h, {b}.8h",
                         f"umlal {d}.2d, {a}.2s, {b}.2s", f"uaddl {d}.8h, {a}.8b, {b}.8b",
                         f"uaddw {d}.4s, {a}.4s, {b}.4h", f"pmull {d}.8h, {a}.8b, {b}.8b",
                         f"usubl2 {d}.2d, {a}.4s, {b}.4s", f"sqdmulh {d}.4s, {a}.4s, {b}.4s"])
    if k in (13, 14):
        arr = R.choice(["4s", "2d"])
        return f"{R.choice(['fadd','fsub','fmul','fdiv','fmax','fmin','fmaxnm','fminnm','fabd','fcmeq','fcmgt','fcmge','fmla','fmls'])} {d}.{arr}, {a}.{arr}, {b}.{arr}"
    if k == 15:
        arr = R.choice(["4s", "2d"])
        return f"{R.choice(['fcvtzs','fcvtzu','scvtf','ucvtf','frintn','frintz','frintm','frinta','fabs','fneg','fsqrt','frecpe','frsqrte','fcvtns'])} {d}.{arr}, {a}.{arr}"
    if k in (16, 17):
        p = R.choice("sd")
        r = lambda: f"{p}{R.randrange(8)}"
        return R.choice([f"{R.choice(['fadd','fsub','fmul','fdiv','fmax','fmin','fnmul'])} {r()}, {r()}, {r()}",
                         f"{R.choice(['fmadd','fmsub','fnmadd','fnmsub'])} {r()}, {r()}, {r()}, {r()}",
                         f"{R.choice(['fsqrt','fabs','fneg','frintx','frinti','frintp'])} {r()}, {r()}"])
    if k == 18:
        p = R.choice("sd")
        return R.choice([f"fcmp {p}{R.randrange(8)}, {p}{R.randrange(8)}", f"fcmpe {p}{R.randrange(8)}, #0.0",
                         f"fccmp {p}{R.randrange(8)}, {p}{R.randrange(8)}, #{R.randrange(16)}, {R.choice(CONDS)}"])
    if k == 19:
        p = R.choice("sd")
        return f"fcsel {p}{R.randrange(8)}, {p}{R.randrange(8)}, {p}{R.randrange(8)}, {R.choice(CONDS)}"
    if k == 20:
        return R.choice([f"fcvtzs {x()}, d{R.randrange(8)}", f"fcvtzu {w()}, s{R.randrange(8)}",
                         f"scvtf d{R.randrange(8)}, {x()}", f"ucvtf s{R.randrange(8)}, {w()}",
                         f"fcvt s{R.randrange(8)}, d{R.randrange(8)}", f"fcvt d{R.randrange(8)}, s{R.randrange(8)}",
                         f"fcvtas {x()}, d{R.randrange(8)}", f"fcvtms {w()}, d{R.randrange(8)}",
                         f"fcvt h{R.randrange(8)}, s{R.randrange(8)}", f"fcvt d{R.randrange(8)}, h{R.randrange(8)}"])
    if k == 21:
        off = SCRATCH + R.randrange(SCRATCH_LEN // 16) * 16
        return R.choice([f"ldr q{R.randrange(8)}, [x16, #{off}]", f"str q{R.randrange(8)}, [x16, #{off}]",
                         f"ldr d{R.randrange(8)}, [x16, #{off}]", f"ld1 {{{d}.4s}}, [x16]",
                         f"ld1r {{{d}.8h}}, [x16]"])
    if k == 22:
        return R.choice([f"movi {d}.16b, #{R.randrange(256)}", f"movi {d}.2d, #0xff00ff0000ffff00",
                         f"mvni {d}.4s, #{R.randrange(256)}, lsl #{R.choice([0, 8, 16, 24])}",
                         f"orr {d}.4s, #{R.randrange(256)}, lsl #{R.choice([0, 8])}",
                         f"fmov {d}.4s, #{R.choice(['1.0', '-2.5', '0.125', '31.0'])}"])
    if k == 23:
        arr = R.choice(["8h", "4s"])
        return f"{R.choice(['mul','mla','sqdmulh','sqrdmulh'])} {d}.{arr}, {a}.{arr}, {b}.{'h' if arr == '8h' else 's'}[{R.randrange(4)}]"
    if k == 24:
        return R.choice([f"ushll {d}.8h, {a}.8b, #{R.randrange(8)}", f"sshll2 {d}.4s, {a}.8h, #{R.randrange(16)}",
                         f"uqshl {d}.4s, {a}.4s, #{R.randrange(32)}", f"sqshrn {d}.4h, {a}.4s, #{R.randrange(1, 17)}",
                         f"uqrshl {d}.8h, {a}.8h, {b}.8h", f"srshl {d}.2d, {a}.2d, {b}.2d"])
    return R.choice([f"aese {d}.16b, {a}.16b", f"aesmc {d}.16b, {a}.16b", f"sha1h s{R.randrange(8)}, s{R.randrange(8)}",
                     f"sha256su0 {d}.4s, {a}.4s", f"pmull2 {d}.1q, {a}.2d, {b}.2d"])


def block(i):
    lines = [f".globl blk_{i}", f".type blk_{i}, %function", f"blk_{i}:", "\tmov x16, x0"]
    for r in range(0, 16, 2):
        lines.append(f"\tldp x{r}, x{r+1}, [x16, #{r * 8}]")
    for q in range(8):
        lines.append(f"\tldr q{q}, [x16, #{128 + q * 16}]")
    lines += ["\tldr x17, [x16, #256]", "\tmsr nzcv, x17"]
    for _ in range(24):
        lines.append("\t" + int_insn())
    for r in range(0, 16, 2):
        lines.append(f"\tstp x{r}, x{r+1}, [x16, #{r * 8}]")
    for q in range(8):
        lines.append(f"\tstr q{q}, [x16, #{128 + q * 16}]")
    lines += ["\tmrs x17, nzcv", "\tstr x17, [x16, #256]", "\tret"]
    return "\n".join(lines)


with open(out, "w") as f:
    f.write("\t.arch armv8-a+crc+crypto\n\t.text\n\t.p2align 4\n")
    for i in range(NB):
        f.write(block(i) + "\n")
    f.write("\t.section .rodata\n\t.p2align 3\n.globl blk_table\nblk_table:\n")
    for i in range(NB):
        f.write(f"\t.quad blk_{i}\n")
    f.write(f".globl blk_count\nblk_count:\n\t.quad {NB}\n")
