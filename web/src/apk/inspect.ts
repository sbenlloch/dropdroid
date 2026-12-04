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
  /** From the binary AndroidManifest.xml (best effort). */
  packageName?: string;
  versionName?: string;
  minSdk?: number;
  targetSdk?: number;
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
  let manifestHdr = -1, manifestMethod = 0, manifestCSize = 0;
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
    if (name === "AndroidManifest.xml") {
      manifest = true;
      manifestMethod = dv.getUint16(off + 10, true);
      manifestCSize = dv.getUint32(off + 20, true);
      manifestHdr = dv.getUint32(off + 42, true);
    }
    if (/^classes\d*\.dex$/.test(name)) dexCount++;
    const m = name.match(/^lib\/([^/]+)\//);
    if (m && KNOWN_ABIS.includes(m[1])) abis.add(m[1]);
    off += 46 + nameLen + extraLen + commentLen;
  }

  if (!manifest) return { ...empty, reason: "No AndroidManifest.xml — not an APK." };

  const ordered = KNOWN_ABIS.filter((a) => abis.has(a));
  let meta: ManifestInfo = {};
  try {
    meta = parseManifest(await readEntry(buf, dv, manifestHdr, manifestMethod, manifestCSize));
  } catch {
    /* report what the ZIP directory told us */
  }
  return {
    ...meta,
    ok: true,
    abis: ordered,
    arm64Native: abis.has("arm64-v8a"),
    dexCount,
    uncompressedBytes: uncompressed,
    entryCount: count,
  };
}

interface ManifestInfo {
  packageName?: string;
  versionName?: string;
  minSdk?: number;
  targetSdk?: number;
}

/** Bytes of a ZIP entry from its local header (stored or deflated). */
async function readEntry(buf: Uint8Array, dv: DataView, hdr: number, method: number, csize: number): Promise<Uint8Array> {
  if (hdr < 0 || dv.getUint32(hdr, true) !== 0x04034b50) throw new Error("bad local header");
  const start = hdr + 30 + dv.getUint16(hdr + 26, true) + dv.getUint16(hdr + 28, true);
  const raw = buf.subarray(start, start + csize);
  if (method === 0) return raw;
  if (method !== 8) throw new Error("unsupported compression");
  const ds = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(ds).arrayBuffer());
}

/**
 * Minimal Android binary XML (AXML) reader: string pool + the attributes of
 * <manifest> and <uses-sdk>. Enough for package name, version and SDK levels.
 */
function parseManifest(x: Uint8Array): ManifestInfo {
  const dv = new DataView(x.buffer, x.byteOffset, x.byteLength);
  const out: ManifestInfo = {};
  let strings: string[] = [];
  let off = dv.getUint16(2, true); // after the XML chunk header
  while (off + 8 <= x.length) {
    const type = dv.getUint16(off, true);
    const hsize = dv.getUint16(off + 2, true);
    const size = dv.getUint32(off + 4, true);
    if (size < 8) break;
    if (type === 0x0001) strings = readStringPool(dv, x, off);
    else if (type === 0x0102) {
      // RES_XML_START_ELEMENT: ext at off+hsize: ns, name, attrStart, attrSize, attrCount
      const ext = off + hsize;
      const tag = strings[dv.getUint32(ext + 4, true)];
      const attrStart = dv.getUint16(ext + 8, true);
      const attrSize = dv.getUint16(ext + 10, true);
      const attrCount = dv.getUint16(ext + 12, true);
      for (let i = 0; i < attrCount; i++) {
        const a = ext + attrStart + i * attrSize;
        const name = strings[dv.getUint32(a + 4, true)];
        const rawIdx = dv.getUint32(a + 8, true);
        const dataType = x[a + 15];
        const data = dv.getUint32(a + 16, true);
        const str = rawIdx !== 0xffffffff ? strings[rawIdx] : dataType === 0x03 ? strings[data] : undefined;
        const num = dataType >= 0x10 && dataType <= 0x1f ? data : str !== undefined ? Number(str) : undefined;
        if (tag === "manifest" && name === "package") out.packageName = str;
        if (tag === "manifest" && name === "versionName") out.versionName = str;
        if (tag === "uses-sdk" && name === "minSdkVersion" && num !== undefined) out.minSdk = num;
        if (tag === "uses-sdk" && name === "targetSdkVersion" && num !== undefined) out.targetSdk = num;
      }
      if (tag === "application") break;
    }
    off += size;
  }
  return out;
}

function readStringPool(dv: DataView, x: Uint8Array, off: number): string[] {
  const count = dv.getUint32(off + 8, true);
  const flags = dv.getUint32(off + 16, true);
  const stringsStart = off + dv.getUint32(off + 20, true);
  const utf8 = (flags & 0x100) !== 0;
  const dec = new TextDecoder(utf8 ? "utf-8" : "utf-16le");
  const res: string[] = [];
  for (let i = 0; i < count; i++) {
    let p = stringsStart + dv.getUint32(off + 28 + i * 4, true);
    if (utf8) {
      p += x[p] & 0x80 ? 2 : 1; // utf-16 length
      let n = x[p];
      if (n & 0x80) { n = ((n & 0x7f) << 8) | x[p + 1]; p += 2; } else p += 1;
      res.push(dec.decode(x.subarray(p, p + n)));
    } else {
      let n = dv.getUint16(p, true);
      if (n & 0x8000) { n = ((n & 0x7fff) << 16) | dv.getUint16(p + 2, true); p += 4; } else p += 2;
      res.push(dec.decode(x.subarray(p, p + n * 2)));
    }
  }
  return res;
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
