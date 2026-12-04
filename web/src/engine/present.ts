/**
 * Puts the guest framebuffer (wasmfb, in the shared wasm heap) on the page canvas.
 *
 * WebGL2 path (default): the heap rows are uploaded straight into a texture —
 * only the rectangles QEMU reported as changed since the last presented frame
 * (wasmfb's damage ring) — and a fragment shader does the channel order, so the
 * main thread never touches individual pixels. The GPU also does the (linear)
 * scaling to whatever size the phone is shown at.
 * 2D fallback: the old per-pixel copy + putImageData.
 *
 * Pixel order: "rgba" images (wd-fbsink ships raw RGBA rows, disk.json "fb")
 * vs "bgrx" (XRGB8888 little-endian: what QEMU's fbcon / older fbsinks write).
 */
export type PixelOrder = "rgba" | "bgrx";

const MAGIC = 0x57465231;
/** u32 word offsets in WasmfbInfo (ui/wasmfb.c). */
const W = { magic: 0, gen: 1, data: 2, width: 3, height: 4, stride: 5, rectCount: 8, rects: 16 };

export interface FrameStats {
  /** Frames presented since boot. */
  frames: number;
  /** performance.now() of the last presented frame. */
  lastFrameAt: number;
  /** Rows uploaded by the last frame (damage size). */
  lastRows: number;
}

export class Presenter {
  readonly stats: FrameStats = { frames: 0, lastFrameAt: 0, lastRows: 0 };
  /** Called after every presented frame. */
  onFrame?: () => void;
  order: PixelOrder = "bgrx";

  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private tex: WebGLTexture | null = null;
  private uSwap: WebGLUniformLocation | null = null;
  private infoPtr = 0;
  private lastGen = -1;
  private tw = 0;
  private th = 0;
  private img: ImageData | null = null;
  private raf = 0;
  private sharedUploadOk = true;
  private staging: Uint8Array | null = null;

  constructor(
    private M: any,
    private canvas: HTMLCanvasElement,
  ) {
    const gl = canvas.getContext("webgl2", {
      alpha: false, antialias: false, depth: false, stencil: false,
      preserveDrawingBuffer: true, // screenshots / toBlob read the last frame
      powerPreference: "high-performance", desynchronized: true,
    });
    if (gl && this.initGl(gl)) this.gl = gl;
    else this.ctx2d = canvas.getContext("2d", { alpha: false, desynchronized: true });
  }

  get backend(): "webgl2" | "2d" {
    return this.gl ? "webgl2" : "2d";
  }

  start(): void {
    const tick = () => {
      this.present();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  private initGl(gl: WebGL2RenderingContext): boolean {
    const vs = `#version 300 es
      out vec2 uv;
      void main() {
        vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
        uv = p;
        gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
        gl_Position.y = -gl_Position.y;
      }`;
    const fs = `#version 300 es
      precision mediump float;
      in vec2 uv; uniform sampler2D t; uniform bool swapRB; out vec4 o;
      void main() { vec4 c = texture(t, uv); o = vec4(swapRB ? c.bgr : c.rgb, 1.0); }`;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return false;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, v);
    gl.attachShader(prog, f);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);
    this.uSwap = gl.getUniformLocation(prog, "swapRB");
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    return true;
  }

  /** Present if QEMU published a new generation. Returns true if a frame was drawn. */
  present(): boolean {
    const M = this.M;
    if (!this.infoPtr) {
      try { this.infoPtr = M._wasmfb_get_info ? M._wasmfb_get_info() >>> 0 : 0; } catch { this.infoPtr = 0; }
      if (!this.infoPtr) return false;
    }
    const U32: Uint32Array = M.HEAPU32;
    const b = this.infoPtr >> 2;
    if (U32[b + W.magic] !== MAGIC) return false;
    const gen = Atomics.load(U32, b + W.gen);
    if (gen === this.lastGen) return false;
    const data = U32[b + W.data], w = U32[b + W.width], h = U32[b + W.height], stride = U32[b + W.stride];
    if (!w || !h || !data) return false;

    // damage since lastGen: union of rects (y range is what matters: rows upload)
    let y0 = 0, y1 = h;
    const nRects = U32[b + W.rectCount];
    if (nRects && this.lastGen >= 0 && w === this.tw && h === this.th && ((gen - this.lastGen) >>> 0) < nRects) {
      y0 = h; y1 = 0;
      for (let g = (this.lastGen + 1) >>> 0; ; g = (g + 1) >>> 0) {
        const r = b + W.rects + (g % nRects) * 5;
        if (U32[r + 4] !== g) { y0 = 0; y1 = h; break; } // overwritten or a surface switch
        const ry = U32[r + 1], rh = U32[r + 3];
        if (ry < y0) y0 = ry;
        if (ry + rh > y1) y1 = Math.min(h, ry + rh);
        if (g === gen) break;
      }
    }
    this.lastGen = gen;
    if (y1 <= y0) return false;

    if (this.gl) this.uploadGl(data, w, h, stride, y0, y1);
    else this.draw2d(data, w, h, stride);
    const s = this.stats;
    s.frames++;
    s.lastFrameAt = performance.now();
    s.lastRows = y1 - y0;
    this.onFrame?.();
    return true;
  }

  private uploadGl(data: number, w: number, h: number, stride: number, y0: number, y1: number): void {
    const gl = this.gl!;
    if (w !== this.tw || h !== this.th) {
      this.canvas.width = w;
      this.canvas.height = h;
      gl.viewport(0, 0, w, h);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.tw = w; this.th = h;
      y0 = 0; y1 = h;
    }
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, stride >> 2);
    const len = (y1 - y0 - 1) * stride + w * 4;
    let src: Uint8Array = this.M.HEAPU8.subarray(data + y0 * stride, data + y0 * stride + len);
    if (this.sharedUploadOk) {
      try {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, w, y1 - y0, gl.RGBA, gl.UNSIGNED_BYTE, src);
      } catch {
        this.sharedUploadOk = false; // browser refuses views on a SharedArrayBuffer
      }
    }
    if (!this.sharedUploadOk) {
      if (!this.staging || this.staging.length < len) this.staging = new Uint8Array(stride * h);
      this.staging.set(src);
      src = this.staging.subarray(0, len);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, w, y1 - y0, gl.RGBA, gl.UNSIGNED_BYTE, src);
    }
    gl.uniform1i(this.uSwap, this.order === "bgrx" ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private draw2d(data: number, w: number, h: number, stride: number): void {
    const ctx = this.ctx2d;
    if (!ctx) return;
    if (w !== this.tw || h !== this.th || !this.img) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.img = ctx.createImageData(w, h);
      this.tw = w; this.th = h;
    }
    const u8: Uint8Array = this.M.HEAPU8;
    const d = this.img.data;
    const bgr = this.order === "bgrx";
    for (let y = 0; y < h; y++) {
      let src = data + y * stride, dst = y * w * 4;
      for (let x = 0; x < w; x++, src += 4, dst += 4) {
        d[dst] = u8[src + (bgr ? 2 : 0)];
        d[dst + 1] = u8[src + 1];
        d[dst + 2] = u8[src + (bgr ? 0 : 2)];
        d[dst + 3] = 255;
      }
    }
    ctx.putImageData(this.img, 0, 0);
  }

  /** PNG of the current guest screen (upright, as the guest drew it). */
  screenshot(): Promise<Blob | null> {
    return new Promise((res) => this.canvas.toBlob((b) => res(b), "image/png"));
  }
}
