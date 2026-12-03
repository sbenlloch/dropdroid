/** Append-only boot/log console with copy + clear. */
export class Console {
  readonly el: HTMLDivElement;
  private pre: HTMLPreElement;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "panel";

    const header = document.createElement("div");
    header.className = "panel__header";
    const title = document.createElement("div");
    title.className = "panel__title";
    title.innerHTML = `<span class="statusbar__dot statusbar__dot--busy"></span> Guest log`;

    const actions = document.createElement("div");
    actions.className = "panel__actions";
    const copyBtn = document.createElement("button");
    copyBtn.className = "icon-btn";
    copyBtn.textContent = "Copy";
    copyBtn.title = "Copy log to clipboard";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(this.text());
        copyBtn.textContent = "Copied";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
      } catch {
        copyBtn.textContent = "—";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
      }
    });
    const clearBtn = document.createElement("button");
    clearBtn.className = "icon-btn";
    clearBtn.textContent = "Clear";
    clearBtn.addEventListener("click", () => this.clear());
    actions.append(copyBtn, clearBtn);

    header.append(title, actions);

    this.pre = document.createElement("pre");
    this.pre.className = "console__body";
    this.el.append(header, this.pre);
  }

  /** Guest boots print tens of thousands of lines: buffer per animation frame and
   *  keep only the tail, so logging never stalls the page (O(1) DOM work per frame). */
  private static readonly MAX_LINES = 3000;
  private pending: string[] = [];
  private lines: string[] = [];
  private scheduled = false;

  log = (line: string): void => {
    this.pending.push(line);
    if (!this.scheduled) {
      this.scheduled = true;
      requestAnimationFrame(this.flush);
    }
  };

  private flush = (): void => {
    this.scheduled = false;
    const atBottom = this.pre.scrollHeight - this.pre.scrollTop - this.pre.clientHeight < 40;
    for (const chunk of this.pending) this.lines.push(...chunk.replace(/\r/g, "").split("\n"));
    this.pending = [];
    if (this.lines.length > Console.MAX_LINES) this.lines.splice(0, this.lines.length - Console.MAX_LINES);
    this.pre.textContent = this.lines.join("\n") + "\n";
    if (atBottom) this.pre.scrollTop = this.pre.scrollHeight;
  };

  /** Full retained text (for Copy and for tests). */
  text(): string {
    return this.lines.concat(this.pending).join("\n");
  }

  clear(): void {
    this.lines = [];
    this.pending = [];
    this.pre.textContent = "";
  }
}
