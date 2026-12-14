/**
 * Page side of QEMU's `wdpipe` chardev (engine/patches: chardev/char-wdpipe.c).
 *
 * Each channel is a pair of byte rings in the shared wasm heap:
 *   out: guest -> page (we poll it),  in: page -> guest (QEMU polls it every 20 ms).
 * Header layout (u32 words): magic, out_size, out_head, out_dropped,
 *                            in_size, in_head, in_tail, out_ptr, in_ptr, pad[7]
 * Channels used by Dropdroid: 0 = logcat (/dev/hvc0), 1 = root shell (/dev/hvc1).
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

  /** Queue raw bytes for the guest; returns how many fit in the ring now. */
  writeBytes(bytes: Uint8Array): number {
    const h = this.hdr();
    if (!h) return 0;
    const U32: Uint32Array = this.M.HEAPU32;
    if (U32[h] !== MAGIC) return 0;
    const size = U32[h + 4];
    const head = Atomics.load(U32, h + 5);
    const tail = Atomics.load(U32, h + 6);
    const n = Math.min(bytes.length, size - ((head - tail) >>> 0));
    if (n <= 0) return 0;
    const base = U32[h + 8];
    const U8: Uint8Array = this.M.HEAPU8;
    const at = head % size;
    const first = Math.min(n, size - at);
    U8.set(bytes.subarray(0, first), base + at);
    if (first < n) U8.set(bytes.subarray(first, n), base);
    Atomics.store(U32, h + 5, (head + n) >>> 0);
    return n;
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

/**
 * The guest root shell, shared by the page's terminal pane (keystrokes) and
 * page automation (rotation, APK install). Automation wraps each command as
 *   echo WD:$((id)):B; <cmd>; echo WD:$((id)):$?
 * The tty echoes the *typed* line (with "$((id))" unexpanded), so only the
 * shell's own output contains "WD:<digits>:", which delimits the result.
 */
export class ShellChannel {
  pipe: WdPipe | null = null;
  /** Raw virtio-serial port (no tty in the guest) for bulk copies, if the VM has one. */
  dataPipe: WdPipe | null = null;
  private nextId = 1000 + Math.floor(Math.random() * 8000);
  private buf = "";
  private waiters: Array<{ re: RegExp; resolve: (m: RegExpExecArray) => void }> = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private onData: (text: string) => void) {}

  feed = (text: string): void => {
    this.onData(text);
    if (!this.waiters.length) return;
    this.buf = (this.buf + text).slice(-262144);
    for (const w of [...this.waiters]) {
      const m = w.re.exec(this.buf);
      if (m) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(m);
      }
    }
  };

  /** Keystrokes from the terminal pane. */
  type(text: string): boolean {
    this.prime();
    return this.write(text);
  }

  write(text: string): boolean {
    return !!this.pipe && this.pipe.write(text);
  }

  private wait(re: RegExp, timeoutMs: number): Promise<RegExpExecArray | null> {
    return new Promise((resolve) => {
      const w = { re, resolve: (m: RegExpExecArray) => { clearTimeout(t); resolve(m); } };
      const t = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        resolve(null);
      }, timeoutMs);
      this.waiters.push(w);
    });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.queue.then(fn, fn);
    this.queue = r.catch(() => {});
    return r;
  }

  private primed = false;
  /**
   * mksh's line editor redraws the whole line for every typed character (and
   * scrolls it horizontally on a narrow tty): under emulation a long command
   * takes seconds to "type". The page has its own input line, so switch the
   * editor off and let the kernel's canonical tty collect lines (fast, echoes once).
   */
  private prime(): void {
    if (this.primed) return;
    this.primed = true;
    // mksh flushes pending tty input when it switches modes: nothing else may be
    // queued until it has answered.
    void this.serial(async () => {
      const id = this.nextId++;
      const ok = this.wait(new RegExp(`WD:${id}:P`), 20_000);
      this.pipe?.write(` set +o emacs; set +o vi; stty cols 4000 2>/dev/null; echo WD:$((${id})):P\n`);
      await ok;
      await new Promise((r) => setTimeout(r, 150));
    });
  }

  /** Run a command; resolves with its exit status and output. */
  exec(cmd: string, timeoutMs = 120_000): Promise<{ rc: number; out: string }> {
    this.prime();
    return this.serial(async () => {
      const id = this.nextId++;
      this.buf = "";
      const done = this.wait(new RegExp(`WD:${id}:B\\r?\\n([\\s\\S]*?)WD:${id}:(\\d+)`), timeoutMs);
      if (!this.write(` echo WD:$((${id})):B; ${cmd}; echo WD:$((${id})):$?\n`)) return { rc: -1, out: "shell busy" };
      const m = await done;
      if (!m) return { rc: -1, out: "timeout" };
      return { rc: Number(m[2]), out: m[1].replace(/\r/g, "") };
    });
  }

  /**
   * Copy a local file into the guest through the tty: switch it to raw mode
   * without echo, `head -c <size>` the exact byte count into the file, restore.
   */
  upload(file: File, path: string, onProgress?: (sent: number) => void): Promise<{ ok: boolean; detail: string }> {
    this.prime();
    return this.serial(async () => {
      const id = this.nextId++;
      this.buf = "";
      const ready = this.wait(new RegExp(`WD:${id}:B`), 30_000);
      const done = this.wait(new RegExp(`WD:${id}:(\\d+):(\\d+)`), 60 * 60_000);
      // Fast path: the raw port (virtio queue -> head, no tty line discipline
      // or hvc's 16-byte reads). Fallback: the shell's own tty in raw mode.
      const raw = !!this.dataPipe?.ready;
      const cmd = raw
        ? ` P=$(for f in /sys/class/virtio-ports/*; do [ "$(cat $f/name)" = webdroid.data ] && echo /dev/\${f##*/}; done); echo WD:$((${id})):B; head -c ${file.size} < $P > ${path}; echo WD:$((${id})):$?:$(stat -c %s ${path})\n`
        : ` S=$(stty -g); stty raw -echo -iexten; echo WD:$((${id})):B; head -c ${file.size} > ${path}; R=$?; stty $S; echo WD:$((${id})):$R:$(stat -c %s ${path})\n`;
      const sink = raw ? this.dataPipe! : this.pipe!;
      if (!this.write(cmd)) return { ok: false, detail: "shell busy" };
      if (!(await ready)) return { ok: false, detail: "shell did not answer" };
      const CH = 256 * 1024;
      let sent = 0;
      while (sent < file.size) {
        const chunk = new Uint8Array(await file.slice(sent, sent + CH).arrayBuffer());
        let off = 0;
        while (off < chunk.length) {
          const n = sink.writeBytes(chunk.subarray(off));
          off += n;
          if (n === 0) await new Promise((r) => setTimeout(r, 8));
        }
        sent += chunk.length;
        onProgress?.(sent);
      }
      const m = await done;
      if (!m) return { ok: false, detail: "timeout" };
      if (m[1] !== "0" || Number(m[2]) !== file.size) return { ok: false, detail: `rc=${m[1]}, ${m[2]} of ${file.size} bytes` };
      return { ok: true, detail: `${file.size} bytes` };
    });
  }
}
