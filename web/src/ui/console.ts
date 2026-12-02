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
        await navigator.clipboard.writeText(this.pre.textContent ?? "");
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

  log = (line: string): void => {
    const atBottom = this.pre.scrollHeight - this.pre.scrollTop - this.pre.clientHeight < 40;
    this.pre.textContent += line + "\n";
    if (atBottom) this.pre.scrollTop = this.pre.scrollHeight;
  };

  clear(): void {
    this.pre.textContent = "";
  }
}
