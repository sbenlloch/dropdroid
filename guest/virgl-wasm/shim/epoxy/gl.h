/* epoxy shim: virglrenderer on Emscripten talks to WebGL2 through <GLES3/gl3.h>.
 * Desktop-only enums and functions come from the generated gl_enums.h / gl_funcs.h. */
#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <GLES3/gl3.h>
#include <GLES3/gl2ext.h>
#include <GLES2/gl2ext.h>

typedef double GLdouble;
typedef double GLclampd;
typedef int64_t GLint64EXT;
typedef uint64_t GLuint64EXT;
typedef unsigned int GLhandleARB;
typedef char GLcharARB;
typedef void *GLeglImageOES;
typedef struct __GLsync *GLsync_;
typedef void (*GLDEBUGPROCARB)(GLenum, GLenum, GLuint, GLenum, GLsizei, const GLchar *, const void *);
typedef GLDEBUGPROCARB GLDEBUGPROCAMD;
typedef GLDEBUGPROCARB GLDEBUGPROC;
typedef unsigned short GLhalfNV;
typedef GLsizeiptr GLsizeiptrARB;
typedef GLintptr GLintptrARB;
typedef GLint GLfixed_;

#include "gl_enums.h"
#include "gl_funcs.h"

int epoxy_gl_version(void);
bool epoxy_is_desktop_gl(void);
bool epoxy_has_gl_extension(const char *extension);
