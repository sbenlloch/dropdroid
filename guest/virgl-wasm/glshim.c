/*
 * What epoxy and desktop OpenGL provide that virglrenderer needs but WebGL2
 * (through Emscripten's GLES3 layer) does not.
 *  - epoxy_*: the host is always "OpenGL ES 3.0"; extensions come from the
 *    context's own list.
 *  - gl* functions WebGL2 lacks: mapped to the nearest ES equivalent when there
 *    is one, otherwise a stub that logs once. virglrenderer only reaches them
 *    when the matching extension is advertised, and WebGL2 does not.
 */
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include <GLES3/gl3.h>
#include <GLES3/gl2ext.h>

int epoxy_gl_version(void) { return 30; }
bool epoxy_is_desktop_gl(void) { return false; }

bool epoxy_has_gl_extension(const char *name)
{
    static char *list;
    static GLint count = -1;
    if (count < 0) {
        glGetIntegerv(GL_NUM_EXTENSIONS, &count);
        if (count < 0) count = 0;
    }
    (void)list;
    const char *bare = strncmp(name, "GL_", 3) == 0 ? name + 3 : name;
    for (GLint i = 0; i < count; i++) {
        const char *e = (const char *)glGetStringi(GL_EXTENSIONS, i);
        if (!e) continue;
        if (strncmp(e, "GL_", 3) == 0) e += 3;
        if (strcmp(e, bare) == 0) return true;
    }
    return false;
}

static void unsupported(const char *fn)
{
    static const char *seen[64];
    static int n;
    for (int i = 0; i < n; i++)
        if (seen[i] == fn) return;
    if (n < 64) seen[n++] = fn;
    fprintf(stderr, "virgl: WebGL2 has no %s (ignored)\n", fn);
}

#define STUB(name, proto) void name proto { unsupported(#name); }

STUB(glAlphaFunc, (GLenum func, GLfloat ref))
STUB(glDebugMessageCallback, (void *cb, const void *user))
STUB(glDeleteMemoryObjectsEXT, (GLsizei n, const GLuint *objs))
STUB(glDeleteProgramPipelines, (GLsizei n, const GLuint *p))
STUB(glFramebufferTexture, (GLenum t, GLenum a, GLuint tex, GLint level))
STUB(glFramebufferTexture1D, (GLenum t, GLenum a, GLenum tt, GLuint tex, GLint level))
STUB(glTexImage2DMultisample, (GLenum t, GLsizei s, GLenum f, GLsizei w, GLsizei h, GLboolean fixed))
STUB(glTexStorage2DMultisample, (GLenum t, GLsizei s, GLenum f, GLsizei w, GLsizei h, GLboolean fixed))
STUB(glFramebufferTexture2DMultisampleEXT, (GLenum t, GLenum a, GLenum tt, GLuint tex, GLint level, GLsizei s))

/* 3D attachments: ES attaches one layer of a 3D/array texture */
void glFramebufferTexture3D(GLenum target, GLenum attachment, GLenum textarget, GLuint texture, GLint level, GLint zoffset)
{
    glFramebufferTextureLayer(target, attachment, texture, level, zoffset);
}
void glFramebufferTexture3DOES(GLenum target, GLenum attachment, GLenum textarget, GLuint texture, GLint level, GLint zoffset)
{
    glFramebufferTextureLayer(target, attachment, texture, level, zoffset);
}
void glRenderbufferStorageMultisampleEXT(GLenum target, GLsizei samples, GLenum fmt, GLsizei w, GLsizei h)
{
    glRenderbufferStorageMultisample(target, samples, fmt, w, h);
}

int pthread_setname_np(unsigned long thread, const char *name) { (void)thread; (void)name; return 0; }

/* OES/KHR/EXT variants only declared in the GLES extension headers */
STUB(glClearTexSubImageEXT, (GLuint t, GLint l, GLint x, GLint y, GLint z, GLsizei w, GLsizei h, GLsizei d, GLenum f, GLenum ty, const void *data))
STUB(glDebugMessageInsertKHR, (GLenum s, GLenum t, GLuint id, GLenum sev, GLsizei len, const GLchar *buf))
STUB(glDepthRangeIndexedfOES, (GLuint i, GLfloat n, GLfloat f))
STUB(glReadnPixelsKHR, (GLint x, GLint y, GLsizei w, GLsizei h, GLenum f, GLenum t, GLsizei size, void *data))
STUB(glBindFragDataLocationIndexedEXT, (GLuint p, GLuint c, GLuint i, const GLchar *n))
