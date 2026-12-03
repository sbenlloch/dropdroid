#!/usr/bin/env python3
"""Make libffi's emscripten JS glue safe for wasm32 heaps larger than 2 GB.

libffi (src/wasm32/ffi.c) marshals arguments with EM_JS macros that compute
heap indices with a *signed* shift, e.g. HEAPU32[(arg_ptr >> 2) + 0 >>> 0]. Any
pointer >= 2^31 becomes negative, the load reads garbage (0), and QEMU's TCG
interpreter dies with "RuntimeError: null function" in helper_set_cp_reg64 as
soon as the guest RAM pushes allocations above 2 GB. Pointers are unsigned:
rewrite `>> N)` to `>>> N)` inside the ffi_call_js / closure glue only.

Usage: fix-ffi-2gb.py out.js   (idempotent)
"""
import re
import sys

p = sys.argv[1]
s = open(p).read()
n_total = 0
for name in ("function ffi_call_js(", "function ffi_closure_alloc_js(", "function ffi_prep_closure_loc_js("):
    i = s.find(name)
    if i < 0:
        continue
    # function body ends at the first line that is exactly "}" after the start
    j = s.find("\n}\n", i)
    body = s[i:j]
    fixed, n = re.subn(r"(\w+(?:\s*\+\s*\d+)?)\s*>>\s*([123])\)", r"\1 >>> \2)", body)
    s = s[:i] + fixed + s[j:]
    n_total += n
# qemu-wasm's TB->wasm JIT glue (tcg/wasm32.c) reads pointers with getInt32 and
# receives them as signed ints; fixed in source too, repeated here for old builds.
for a, b in (
    ("const tb_ptr = memory_v.getInt32(Module.__wasm32_tb.tb_ptr_ptr, true);",
     "const tb_ptr = memory_v.getUint32(Module.__wasm32_tb.tb_ptr_ptr, true);"),
    ("function init_wasm32_js(tb_ptr_ptr, cur_core_num, to_remove_instance_ptr, to_remove_instance_idx_ptr, instance_garbage_collected_ptr) {\n",
     "function init_wasm32_js(tb_ptr_ptr, cur_core_num, to_remove_instance_ptr, to_remove_instance_idx_ptr, instance_garbage_collected_ptr) {\n"
     " tb_ptr_ptr >>>= 0; to_remove_instance_ptr >>>= 0; to_remove_instance_idx_ptr >>>= 0; instance_garbage_collected_ptr >>>= 0;\n"),
):
    if a in s and b not in s:
        s = s.replace(a, b)
        n_total += 1
open(p, "w").write(s)
print(f"fix-ffi-2gb: {n_total} signed shifts made unsigned in {p}", file=sys.stderr)
