#!/usr/bin/env python3
"""Source edits virglrenderer needs to run on WebGL2 inside the engine thread.

Applied in place (idempotent) by build.sh. Usage: apply-patches.py VIRGL_SRC_DIR

1. Fences. A WebGL2 sync object is only signalled after the JavaScript task that
   created it ends, but the QEMU main-loop thread never returns to its event
   loop while it polls fences, so glClientWaitSync(0) would report "not yet"
   forever. glFinish() blocks until the GPU is done in WebGL, so on Emscripten a
   fence is just: glFinish(), then it counts as signalled.
2. Context switches: all guest contexts share one WebGL context, so there is no
   second context to wait for.
"""
import pathlib
import sys

src = pathlib.Path(sys.argv[1]) / "src" / "vrend_renderer.c"
s = src.read_text()
MARK = "/* WEBDROID */"
if MARK in s:
    print("virglrenderer: already patched")
    sys.exit(0)


def sub(old, new):
    global s
    if s.count(old) != 1:
        sys.exit(f"patch site not found exactly once: {old[:60]!r}")
    s = s.replace(old, new)


sub('''void vrend_sync_make_current(virgl_gl_context gl_cxt) {
   GLsync sync = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
   vrend_clicbs->make_current(gl_cxt);
   glWaitSync(sync, 0, GL_TIMEOUT_IGNORED);
   glDeleteSync(sync);
}''', '''void vrend_sync_make_current(virgl_gl_context gl_cxt) {
#ifdef __EMSCRIPTEN__ /* WEBDROID */
   vrend_clicbs->make_current(gl_cxt);
#else
   GLsync sync = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
   vrend_clicbs->make_current(gl_cxt);
   glWaitSync(sync, 0, GL_TIMEOUT_IGNORED);
   glDeleteSync(sync);
#endif
}''')
sub('''      glDeleteSync(fence->glsyncobj);''', '''#ifdef __EMSCRIPTEN__
      if (fence->glsyncobj != WD_DONE_FENCE)
#endif
      glDeleteSync(fence->glsyncobj);''')
sub('''   bool done = false;
   int timeout = can_block ? 1000000000 : 0;''', '''#ifdef __EMSCRIPTEN__
   if (fence->glsyncobj == WD_DONE_FENCE)
      return true;
#endif
   bool done = false;
   int timeout = can_block ? 1000000000 : 0;''')
sub('''      fence->glsyncobj = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
   }
   glFlush();''', '''#ifdef __EMSCRIPTEN__
      glFinish();
      fence->glsyncobj = WD_DONE_FENCE;
#else
      fence->glsyncobj = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
#endif
   }
   glFlush();''')
sub('''static bool do_wait(struct vrend_fence *fence, bool can_block)''', '''#ifdef __EMSCRIPTEN__
/* a fence that was already waited for with glFinish() (see apply-patches.py) */
#define WD_DONE_FENCE ((GLsync)1)
#endif

static bool do_wait(struct vrend_fence *fence, bool can_block)''')
# free_fence_locked is defined before do_wait: give it the macro too
s = s.replace('#ifdef __EMSCRIPTEN__\n      if (fence->glsyncobj != WD_DONE_FENCE)\n#endif', '#ifdef __EMSCRIPTEN__\n      if (fence->glsyncobj != ((GLsync)1))\n#endif')
src.write_text(s)
print("virglrenderer: patched")
