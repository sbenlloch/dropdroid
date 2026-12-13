/**
 * Scrollable log/terminal panel. Emuldroid shows three of them next to the phone:
 * "Kernel · QEMU" (serial console), "Logcat" (filterable) and "ADB shell"
 * (interactive, root). Each panel scrolls on its own and keeps a bounded tail,
 * so a boot that prints tens of thousands of lines never grows the page.
 */
export interface ConsoleOptions {
  /** Dot colour class suffix for the title. */
  tone?: "busy" | "live";
  /** Show a filter box (case-insensitive substring or /regex/). */
  filter?: boolean;
  /** Make it a terminal: an input line whose text (plus "\n") is sent here. */
  onInput?: (data: string) => void;
  /** Placeholder shown while empty. */
  placeholder?: string;
  maxLines?: number;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[()][A-Za-z0-9]|\x1b[=>]/g;

export class Console {
  readonly el: HTMLDivElement;
  private pre: HTMLPreElement;
  private titleEl: HTMLSpanElement;
  private filterInput: HTMLInputElement | null = null;
  private filterFn: ((l: string) => boolean) | null = null;
  private readonly maxLines: number;
  private pending: string[] = [];
  private lines: string[] = [];
  /** Text after the last newline (e.g. a shell prompt). */
  private partial = "";
  private scheduled = false;
  private input: HTMLInputElement | null = null;
  private history: string[] = [];
  private histPos = 0;

  constructor(title = "Guest log", opts: ConsoleOptions = {}) {
    this.maxLines = opts.maxLines ?? 3000;
    this.el = document.createElement("div");
    this.el.className = "panel" + (opts.onInput ? " panel--term" : "");

    const header = document.createElement("div");
    header.className = "panel__header";
    const t = document.createElement("div");
    t.className = "panel__title";
    t.innerHTML = `<span class="statusbar__dot statusbar__dot--${opts.tone ?? "busy"}"></span> `;
    this.titleEl = document.createElement("span");
    this.titleEl.textContent = title;
    t.appendChild(this.titleEl);

    const actions = document.createElement("div");
    actions.className = "panel__actions";
    if (opts.filter) {
      const f = document.createElement("input");
      f.className = "panel__filter";
      f.placeholder = "filter… (text or /regex/)";
      f.spellcheck = false;
      f.addEventListener("input", () => this.setFilter(f.value));
      this.filterInput = f;
      actions.appendChild(f);
    }
    const copyBtn = this.button("Copy", "Copy the retained text", async () => {
      try {
        await navigator.clipboard.writeText(this.text());
        copyBtn.textContent = "Copied";
      } catch {
        copyBtn.textContent = "—";
      }
      setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
    });
    const clearBtn = this.button("Clear", "Clear the panel", () => this.clear());
    actions.append(copyBtn, clearBtn);
    header.append(t, actions);

    this.pre = document.createElement("pre");
    this.pre.className = "console__body";
    this.pre.dataset.placeholder = opts.placeholder ?? "Waiting for boot…";
    this.el.append(header, this.pre);

    if (opts.onInput) this.buildInput(opts.onInput);
  }

  private button(label: string, tip: string, fn: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = "icon-btn";
    b.textContent = label;
    b.title = tip;
    b.addEventListener("click", fn);
    return b;
  }

  private buildInput(send: (d: string) => void): void {
    const row = document.createElement("div");
    row.className = "term__row";
    const prompt = document.createElement("span");
    prompt.className = "term__prompt";
    prompt.textContent = "$";
    const inp = document.createElement("input");
    inp.className = "term__input";
    inp.spellcheck = false;
    inp.autocomplete = "off";
    inp.placeholder = "shell command (e.g. pm list packages -3) — Enter to run";
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const v = inp.value;
        if (v.trim() && this.history[this.history.length - 1] !== v) this.history.push(v);
        this.histPos = this.history.length;
        send(v + "\n");
        inp.value = "";
        this.pre.scrollTop = this.pre.scrollHeight;
      } else if (e.key === "c" && e.ctrlKey && !inp.selectionStart && !inp.selectionEnd) {
        send("\x03");
        e.preventDefault();
      } else if (e.key === "ArrowUp" && this.histPos > 0) {
        inp.value = this.history[--this.histPos];
        e.preventDefault();
      } else if (e.key === "ArrowDown") {
        this.histPos = Math.min(this.history.length, this.histPos + 1);
        inp.value = this.history[this.histPos] ?? "";
        e.preventDefault();
      }
    });
    const ctrlC = this.button("^C", "Send Ctrl-C (interrupt)", () => send("\x03"));
    row.append(prompt, inp, ctrlC);
    this.el.appendChild(row);
    this.input = inp;
    this.pre.addEventListener("click", () => {
      if (!window.getSelection()?.toString()) inp.focus();
    });
  }

  setTitle(t: string): void {
    this.titleEl.textContent = t;
  }

  setEnabled(on: boolean): void {
    if (this.input) this.input.disabled = !on;
  }

  private setFilter(v: string): void {
    const s = v.trim();
    if (!s) this.filterFn = null;
    else if (s.length > 2 && s.startsWith("/") && s.endsWith("/")) {
      try {
        const re = new RegExp(s.slice(1, -1), "i");
        this.filterFn = (l) => re.test(l);
      } catch {
        this.filterFn = null;
      }
    } else {
      const q = s.toLowerCase();
      this.filterFn = (l) => l.toLowerCase().includes(q);
    }
    this.render(true);
  }

  /** Append whole lines (engine/UI messages). */
  log = (line: string): void => {
    this.write(line + "\n");
  };

  /** Append a raw stream chunk (may contain partial lines, \r, ANSI codes). */
  write = (chunk: string): void => {
    this.pending.push(chunk);
    if (!this.scheduled) {
      this.scheduled = true;
      requestAnimationFrame(() => this.flush());
    }
  };

  private flush(): void {
    this.scheduled = false;
    let text = this.partial + this.pending.join("");
    this.pending = [];
    text = text.replace(ANSI, "").replace(/\r\n/g, "\n").replace(/\r/g, "");
    // handle backspaces echoed by the tty
    while (text.includes("\x08")) text = text.replace(/[^\n\x08]\x08|^\x08/m, "");
    const parts = text.split("\n");
    this.partial = parts.pop() ?? "";
    for (const p of parts) this.lines.push(p);
    if (this.lines.length > this.maxLines) this.lines.splice(0, this.lines.length - this.maxLines);
    this.render(false);
  }

  private render(force: boolean): void {
    const atBottom = force || this.pre.scrollHeight - this.pre.scrollTop - this.pre.clientHeight < 40;
    const shown = this.filterFn ? this.lines.filter(this.filterFn) : this.lines;
    this.pre.textContent = shown.join("\n") + (shown.length ? "\n" : "") + (this.filterFn ? "" : this.partial);
    if (atBottom) this.pre.scrollTop = this.pre.scrollHeight;
  }

  /** Full retained text (for Copy and for tests). */
  text(): string {
    return this.lines.join("\n") + "\n" + this.partial + this.pending.join("");
  }

  clear(): void {
    this.lines = [];
    this.pending = [];
    this.partial = "";
    this.pre.textContent = "";
    if (this.filterInput) this.filterInput.value = "";
    this.filterFn = null;
  }
}
