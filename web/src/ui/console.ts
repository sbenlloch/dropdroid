/** Simple append-only boot/log console. */
export class Console {
  readonly el: HTMLDivElement;
  private pre: HTMLPreElement;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "console";
    const header = document.createElement("div");
    header.className = "console__header";
    header.textContent = "guest log";
    this.pre = document.createElement("pre");
    this.pre.className = "console__body";
    this.el.append(header, this.pre);
  }

  log = (line: string): void => {
    this.pre.textContent += line + "\n";
    this.pre.scrollTop = this.pre.scrollHeight;
  };

  clear(): void {
    this.pre.textContent = "";
  }
}
