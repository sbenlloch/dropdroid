/**
 * Minimal client-side APK validation (Phase 3 groundwork).
 *
 * An APK is a ZIP containing AndroidManifest.xml. We check the ZIP local-file
 * magic and scan for the manifest entry name. Everything happens in-browser;
 * the file is never uploaded (no backend).
 */
export interface ApkCheck {
  ok: boolean;
  reason?: string;
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // "PK\x03\x04"

export async function validateApk(file: File): Promise<ApkCheck> {
  if (!file.name.toLowerCase().endsWith(".apk")) {
    return { ok: false, reason: "File does not have an .apk extension." };
  }
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!ZIP_MAGIC.every((b, i) => head[i] === b)) {
    return { ok: false, reason: "Not a valid ZIP/APK (bad magic bytes)." };
  }
  // Cheap manifest presence check: scan raw bytes for the entry name.
  // (A full parse happens in the guest's PackageManager at install time.)
  const buf = new Uint8Array(await file.arrayBuffer());
  const needle = "AndroidManifest.xml";
  if (indexOfAscii(buf, needle) === -1) {
    return { ok: false, reason: "No AndroidManifest.xml found — not an APK." };
  }
  return { ok: true };
}

function indexOfAscii(hay: Uint8Array, needle: string): number {
  const n = needle.length;
  outer: for (let i = 0; i + n <= hay.length; i++) {
    for (let j = 0; j < n; j++) {
      if (hay[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}
