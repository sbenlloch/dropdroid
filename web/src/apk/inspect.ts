/**
 * Client-side APK inspector — reads the ZIP central directory in the browser
 * (no backend, no upload) to produce a compatibility report. This is real work
 * the product can do today, before the Android guest exists: it tells the user
 * whether an APK is ARM64-native (runs without translation on our aarch64 guest)
 * and how heavy it is.
 */
export interface ApkReport {
  ok: boolean;
  reason?: string;
  /** Native ABIs found under lib/<abi>/. */
  abis: string[];
  /** True if it ships arm64-v8a — runs natively on our guest. */
  arm64Native: boolean;
  /** Number of classesN.dex (a rough app-size proxy). */
  dexCount: number;
  /** Total uncompressed size of all entries, bytes. */
  uncompressedBytes: number;
  entryCount: number;
}

const KNOWN_ABIS = ["arm64-v8a", "armeabi-v7a", "armeabi", "x86_64", "x86"];

export async function inspectApk(file: File): Promise<ApkReport> {
  const empty: ApkReport = {
    ok: false, abis: [], arm64Native: false, dexCount: 0, uncompressedBytes: 0, entryCount: 0,
  };
  if (!file.name.toLowerCase().endsWith(".apk")) {
    return { ...empty, reason: "File does not have an .apk extension." };
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!(buf[0] === 0x50 && buf[1] === 0x4b)) {
    return { ...empty, reason: "Not a ZIP/APK (bad magic bytes)." };
  }

  const eocd = findEocd(buf);
  if (eocd < 0) return { ...empty, reason: "No ZIP end-of-central-directory found." };

  const dv = new DataView(buf.buffer);
  const total = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);

  const abis = new Set<string>();
  let dexCount = 0;
  let uncompressed = 0;
  let manifest = false;
  let count = 0;

  for (let i = 0; i < total && off + 46 <= buf.length; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break; // central dir header
    const uSize = dv.getUint32(off + 24, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const name = asciiAt(buf, off + 46, nameLen);
    uncompressed += uSize;
    count++;
    if (name === "AndroidManifest.xml") manifest = true;
    if (/^classes\d*\.dex$/.test(name)) dexCount++;
    const m = name.match(/^lib\/([^/]+)\//);
    if (m && KNOWN_ABIS.includes(m[1])) abis.add(m[1]);
    off += 46 + nameLen + extraLen + commentLen;
  }

  if (!manifest) return { ...empty, reason: "No AndroidManifest.xml — not an APK." };

  const ordered = KNOWN_ABIS.filter((a) => abis.has(a));
  return {
    ok: true,
    abis: ordered,
    arm64Native: abis.has("arm64-v8a"),
    dexCount,
    uncompressedBytes: uncompressed,
    entryCount: count,
  };
}

/** Scan backwards for the EOCD signature (0x06054b50). */
function findEocd(buf: Uint8Array): number {
  const min = Math.max(0, buf.length - 65557); // max comment 65535 + 22
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) {
      return i;
    }
  }
  return -1;
}

function asciiAt(buf: Uint8Array, start: number, len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) s += String.fromCharCode(buf[start + i]);
  return s;
}

export function humanSize(bytes: number): string {
  if (bytes >= 1 << 30) return (bytes / (1 << 30)).toFixed(1) + " GB";
  if (bytes >= 1 << 20) return (bytes / (1 << 20)).toFixed(1) + " MB";
  if (bytes >= 1 << 10) return (bytes / (1 << 10)).toFixed(0) + " KB";
  return bytes + " B";
}
