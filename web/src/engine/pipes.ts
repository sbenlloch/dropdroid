/**
 * Page side of QEMU's `wdpipe` chardev (engine/patches: chardev/char-wdpipe.c).
 *
 * Each channel is a pair of byte rings in the shared wasm heap:
 *   out: guest -> page (we poll it),  in: page -> guest (QEMU polls it every 20 ms).
 * Header layout (u32 words): magic, out_size, out_head, out_dropped,
 *                            in_size, in_head, in_tail, out_ptr, in_ptr, pad[7]
 * Channels used by WebDroid: 0 = logcat (/dev/hvc0), 1 = root shell (/dev/hvc1).
 */
const MAGIC = 0x57445031; // "WDP1"
const WORDS = 16;

export class WdPipe {
  private tail = 0;
  private decoder = new TextDecoder();
  private timer = 0;
  private lostReported = 0;

  constructor(
    private M: any,
    private chan: number,
    private onData: (text: string) => void,
  ) {}

  private hdr(): number {
    const p = this.M._wdpipe_get_shared ? this.M._wdpipe_get_shared() >>> 0 : 0;
    return p ? (p >>> 2) + this.chan * WORDS : 0;
  }

  get ready(): boolean {
    const h = this.hdr();
    return !!h && this.M.HEAPU32[h] === MAGIC;
  }

  start(intervalMs = 60): void {
    this.timer = window.setInterval(() => this.poll(), intervalMs);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private poll(): void {
    const h = this.hdr();
    if (!h) return;
    const U32: Uint32Array = this.M.HEAPU32;
    if (U32[h] !== MAGIC) return;
    const size = U32[h + 1];
    const head = Atomics.load(U32, h + 2);
    let avail = (head - this.tail) >>> 0;
    if (!avail) return;
    if (avail > size) {
      // page fell behind (hidden tab): skip to the newest `size` bytes
      const lost = avail - size;
      this.tail = (head - size) >>> 0;
      avail = size;
      if (Date.now() - this.lostReported > 2000) {
        this.lostReported = Date.now();
        this.onData(`\n[… ${lost} bytes skipped while the page was busy …]\n`);
      }
    }
    const base = U32[h + 7];
    const U8: Uint8Array = this.M.HEAPU8;
    const start = this.tail % size;
    const first = Math.min(avail, size - start);
    // copy out of the SharedArrayBuffer (TextDecoder refuses shared views)
    const bytes = new Uint8Array(avail);
    bytes.set(U8.subarray(base + start, base + start + first), 0);
    if (first < avail) bytes.set(U8.subarray(base, base + (avail - first)), first);
    this.tail = head;
    this.onData(this.decoder.decode(bytes, { stream: true }));
  }

  /** Send keystrokes/text to the guest. Returns false if the ring is full. */
  write(text: string): boolean {
    const h = this.hdr();
    if (!h) return false;
    const U32: Uint32Array = this.M.HEAPU32;
    if (U32[h] !== MAGIC) return false;
    const bytes = new TextEncoder().encode(text);
    const size = U32[h + 4];
    let head = Atomics.load(U32, h + 5);
    const tail = Atomics.load(U32, h + 6);
    if (((head - tail) >>> 0) + bytes.length > size) return false;
    const base = U32[h + 8];
    const U8: Uint8Array = this.M.HEAPU8;
    for (const b of bytes) {
      U8[base + (head % size)] = b;
      head = (head + 1) >>> 0;
    }
    Atomics.store(U32, h + 5, head);
    return true;
  }
}
