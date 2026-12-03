#!/usr/bin/env python3
"""Make emscripten's pthread worker report crash stacks to the page.

A crashing vCPU/IO pthread only surfaces in the page as
"worker sent an error! ...: Uncaught RuntimeError: null function" without a
stack, and console output of workers is not visible to page-level tooling.
Forward `ex.stack` through the existing 'callHandler' -> Module.printErr path
(tagged [wd-crash]) from both the entry-point catch and unhandled rejections.

Usage: patch-worker-crash.py qemu-system-aarch64.worker.js   (idempotent)
"""
import sys

p = sys.argv[1]
s = open(p).read()
FWD = "try { postMessage({cmd:'callHandler', handler:'printErr', args:['[wd-crash] ' + (%s && %s.stack || %s)]}); } catch (_) {}"
if "[wd-crash]" not in s:
    s = s.replace("""self.onunhandledrejection = (e) => {
  throw e.reason || e;""", """self.onunhandledrejection = (e) => {
  var r = e.reason || e; """ + FWD % ("r", "r", "r") + """
  throw e.reason || e;""", 1)
    s = s.replace("""        if (ex != 'unwind') {""", """        if (ex != 'unwind') {
          """ + FWD % ("ex", "ex", "ex"), 1)
open(p, "w").write(s)
print(f"patch-worker-crash: {s.count('[wd-crash]')} hooks in {p}", file=sys.stderr)
