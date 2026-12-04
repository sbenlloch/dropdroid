#!/usr/bin/env python3
"""wd-serve — the static file server WebDroid needs (still no backend logic).

Serves files only, but with what a generic static host may not do out of the box:
  * cross-origin isolation (COOP/COEP/CORP) -> SharedArrayBuffer for wasm threads
  * pre-compressed chunks: a request for X that has X.gz on disk is answered with
    the .gz bytes + `Content-Encoding: gzip` (the browser inflates transparently,
    even for the synchronous XHRs QEMU's wdchunk driver makes from a worker)
  * several roots mounted under URL prefixes (the multi-GB Android chunks live in
    .build/, so they are never copied into dist/)
  * long-lived caching for immutable chunks, threading, HEAD/Range for the rest

Equivalent config is easy on Netlify/Cloudflare (`_headers` + pre-gzipped files).

Usage: wd-serve.py [--port 4173] [--mount /=web/dist] [--mount /android=.build/android-web]
"""
import argparse
import mimetypes
import os
import posixpath
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOUNTS = []

mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")


LOG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".build", "browser-logs")


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet: chunk traffic is very chatty
        if os.environ.get("WD_SERVE_LOG"):
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def do_POST(self):
        """Dev aid: POST /__log/<name> stores the body in .build/browser-logs/<name>.
        Lets a test harness pull the full guest log out of the page. Only for
        loopback clients; the deployed site is plain static hosting."""
        if not self.path.startswith("/__log/") or self.client_address[0] not in ("127.0.0.1", "::1"):
            self.send_error(404)
            return
        name = os.path.basename(self.path[len("/__log/"):]) or "log.txt"
        n = int(self.headers.get("Content-Length", "0"))
        os.makedirs(LOG_DIR, exist_ok=True)
        with open(os.path.join(LOG_DIR, name), "wb") as f:
            f.write(self.rfile.read(n))
        self.send_response(204)
        self.end_headers()

    def translate_path(self, path):
        path = urllib.parse.unquote(path.split("?", 1)[0].split("#", 1)[0])
        path = posixpath.normpath(path)
        for prefix, base in MOUNTS:
            if path == prefix or path.startswith(prefix.rstrip("/") + "/") or prefix == "/":
                rel = path[len(prefix.rstrip("/")):].lstrip("/")
                full = os.path.realpath(os.path.join(base, rel))
                if full != base and not full.startswith(base + os.sep):
                    return os.path.join(base, "__forbidden__")
                return full
        return os.path.join(MOUNTS[-1][1], "__notfound__")

    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            index = os.path.join(path, "index.html")
            if os.path.exists(index):
                path = index
            else:
                self.send_error(404)
                return None
        gz = path + ".gz"
        encoding = None
        # pre-compressed sibling: used when it's the only copy (disk chunks) or
        # at least as new as the original (engine .wasm/.js gzipped at build time)
        if os.path.exists(gz) and "gzip" in self.headers.get("Accept-Encoding", "") and \
                (not os.path.exists(path) or os.path.getmtime(gz) >= os.path.getmtime(path)):
            path, encoding = gz, "gzip"
        try:
            f = open(path, "rb")
        except OSError:
            self.send_error(404)
            return None
        fs = os.fstat(f.fileno())
        # validators: "no-cache" files are revalidated, not re-downloaded
        etag = '"%x-%x%s"' % (int(fs.st_mtime_ns // 1000), fs.st_size, "-gz" if encoding else "")
        if self.headers.get("If-None-Match") == etag:
            f.close()
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Vary", "Accept-Encoding")
            self.end_headers()
            return None
        self.send_response(200)
        self.send_header("ETag", etag)
        self.send_header("Vary", "Accept-Encoding")
        ctype = mimetypes.guess_type(path[:-3] if encoding else path)[0]
        self.send_header("Content-Type", ctype or "application/octet-stream")
        if encoding:
            self.send_header("Content-Encoding", encoding)
        self.send_header("Content-Length", str(fs.st_size))
        if self.path.endswith(".json"):
            self.send_header("Cache-Control", "no-cache")
        elif "/disk-" in self.path:  # versioned image builds: never change once written
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        else:
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        return f


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=4173)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--mount", action="append", default=[])
    a = ap.parse_args()
    mounts = a.mount or ["/android=.build/android-web", "/=web/dist"]
    for m in mounts:
        prefix, base = m.split("=", 1)
        MOUNTS.append((prefix, os.path.realpath(os.path.join(ROOT, base))))
    MOUNTS.sort(key=lambda pb: -len(pb[0]))  # longest prefix first, "/" last
    print("wd-serve on http://%s:%d  %s" % (a.host, a.port,
          "  ".join(f"{p} -> {b}" for p, b in MOUNTS)), flush=True)
    ThreadingHTTPServer((a.host, a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
