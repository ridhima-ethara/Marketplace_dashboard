/**
 * Some seller-redacted Office files (DOCX, XLSX, PPTX) were saved as text: every
 * byte above 0x7F was re-encoded as UTF-8, so the zip no longer opens. The
 * original bytes come back by decoding the UTF-8 and writing each character as
 * one byte. Applied when a file is served; the stored file is never changed.
 */

const OFFICE = /\.(docx|docm|xlsx|xlsm|pptx|pptm)$/i;

/** Office files are read whole (to repair them) up to this size. */
export const OFFICE_REPAIR_MAX_BYTES = 30 * 1024 * 1024;

export const isOfficeFile = (name: string) => OFFICE.test(name);

const isZip = (b: Uint8Array) => b.length >= 22 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/**
 * True when the zip's directory is where its end record says: the end record
 * survives the damage (its bytes are ASCII), the offsets around it do not.
 */
function zipConsistent(b: Uint8Array): boolean {
  const u32 = (i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b[i] !== 0x50 || b[i + 1] !== 0x4b || b[i + 2] !== 0x05 || b[i + 3] !== 0x06) continue;
    const size = u32(i + 12);
    const offset = u32(i + 16);
    return offset + size === i && b[offset] === 0x50 && b[offset + 1] === 0x4b && b[offset + 2] === 0x01 && b[offset + 3] === 0x02;
  }
  return false;
}

/** The repaired bytes, or null when the file is intact or not damaged in this way. */
export function repairTextMangledZip(buf: Uint8Array): Uint8Array | null {
  if (!isZip(buf) || zipConsistent(buf)) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return null;
  }
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 0xff) return null;
    out[i] = c;
  }
  return isZip(out) && zipConsistent(out) ? out : null;
}
