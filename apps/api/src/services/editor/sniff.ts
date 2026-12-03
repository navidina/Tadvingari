import type { Readable } from 'node:stream';
import type { AssetKind } from '@tadvingari/shared';

/*
 * Content sniffing for uploads: the declared MIME type is never trusted. We read the first bytes of
 * the stored object and recognise the container from its magic numbers, then check it fits the
 * asset kind. Covers every type in ACCEPTED_MIME_TYPES.
 */

export const SNIFF_BYTES = 4100;

export interface SniffResult {
  /** Canonical MIME type of the detected format. */
  mime: string;
  /** Broad family used for kind checks. */
  family: 'video' | 'audio' | 'image' | 'font';
}

function ascii(buf: Buffer, start: number, end: number): string {
  return buf.subarray(start, Math.min(end, buf.length)).toString('latin1');
}

/** ISO-BMFF (`ftyp`) major/compatible brands → mp4/quicktime/m4a. */
function sniffFtyp(buf: Buffer): SniffResult | null {
  if (buf.length < 12 || ascii(buf, 4, 8) !== 'ftyp') return null;
  const size = Math.min(buf.readUInt32BE(0), buf.length);
  const brands = [ascii(buf, 8, 12)];
  for (let off = 16; off + 4 <= size; off += 4) brands.push(ascii(buf, off, off + 4));
  const major = brands[0]!;
  if (major === 'qt  ') return { mime: 'video/quicktime', family: 'video' };
  if (major === 'M4A ' || major === 'M4B ' || major === 'F4A ') return { mime: 'audio/mp4', family: 'audio' };
  if (/^(avif|avis|heic|heix|mif1|msf1)$/.test(major)) return null; // still images in a BMFF box: unsupported
  return { mime: 'video/mp4', family: 'video' };
}

/** EBML header → webm or matroska (by DocType). */
function sniffEbml(buf: Buffer): SniffResult | null {
  if (buf.length < 4 || buf.readUInt32BE(0) !== 0x1a45dfa3) return null;
  const head = ascii(buf, 0, Math.min(buf.length, 64));
  if (head.includes('webm')) return { mime: 'video/webm', family: 'video' };
  return { mime: 'video/x-matroska', family: 'video' };
}

function isMp3Frame(buf: Buffer, off: number): boolean {
  if (off + 1 >= buf.length) return false;
  const b1 = buf[off + 1]!;
  // Sync word 11 bits, MPEG version != reserved (01), layer != reserved (00).
  return buf[off] === 0xff && (b1 & 0xe0) === 0xe0 && (b1 & 0x18) !== 0x08 && (b1 & 0x06) !== 0x00;
}

function looksLikeSvg(buf: Buffer): boolean {
  let text = buf.subarray(0, Math.min(buf.length, 2048)).toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.trimStart();
  if (!text.startsWith('<')) return false;
  // Allow an XML declaration, comments and a doctype before the root element.
  const withoutProlog = text
    .replace(/^<\?xml[\s\S]*?\?>\s*/i, '')
    .replace(/^(<!--[\s\S]*?-->\s*)+/, '')
    .replace(/^<!DOCTYPE[\s\S]*?>\s*/i, '')
    .replace(/^(<!--[\s\S]*?-->\s*)+/, '');
  return /^<svg[\s>]/i.test(withoutProlog);
}

/** Detect the format of a file from its first bytes (`SNIFF_BYTES` is enough). */
export function sniffBuffer(buf: Buffer): SniffResult | null {
  if (buf.length < 4) return looksLikeSvg(buf) ? { mime: 'image/svg+xml', family: 'image' } : null;
  const ftyp = sniffFtyp(buf);
  if (ftyp) return ftyp;
  const ebml = sniffEbml(buf);
  if (ebml) return ebml;
  if (buf[0] === 0x89 && ascii(buf, 1, 4) === 'PNG') return { mime: 'image/png', family: 'image' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', family: 'image' };
  if (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a') return { mime: 'image/gif', family: 'image' };
  if (ascii(buf, 0, 4) === 'RIFF' && buf.length >= 12) {
    const form = ascii(buf, 8, 12);
    if (form === 'WEBP') return { mime: 'image/webp', family: 'image' };
    if (form === 'WAVE') return { mime: 'audio/wav', family: 'audio' };
    return null;
  }
  if (ascii(buf, 0, 4) === 'OggS') {
    // Ogg Theora is video; Vorbis/Opus/FLAC-in-Ogg are audio.
    if (ascii(buf, 0, Math.min(buf.length, 64)).includes('theora')) return null;
    return { mime: 'audio/ogg', family: 'audio' };
  }
  if (ascii(buf, 0, 3) === 'ID3') return { mime: 'audio/mpeg', family: 'audio' };
  if (buf[0] === 0xff && (buf[1]! & 0xf6) === 0xf0) return { mime: 'audio/aac', family: 'audio' }; // ADTS
  if (isMp3Frame(buf, 0)) return { mime: 'audio/mpeg', family: 'audio' };
  if (ascii(buf, 0, 4) === 'wOF2') return { mime: 'font/woff2', family: 'font' };
  if (ascii(buf, 0, 4) === 'wOFF') return { mime: 'font/woff', family: 'font' };
  if (ascii(buf, 0, 4) === 'OTTO') return { mime: 'font/otf', family: 'font' };
  if (buf.readUInt32BE(0) === 0x00010000 || ascii(buf, 0, 4) === 'true') return { mime: 'font/ttf', family: 'font' };
  if (looksLikeSvg(buf)) return { mime: 'image/svg+xml', family: 'image' };
  return null;
}

/** Which sniffed formats an asset kind accepts. */
export function sniffMatchesKind(kind: AssetKind, sniff: SniffResult): boolean {
  switch (kind) {
    case 'video':
      return sniff.family === 'video';
    case 'audio':
      // An .m4a/.mp4 with only an audio track sniffs as video/mp4 (same container); ffprobe decides later.
      return sniff.family === 'audio' || sniff.mime === 'video/mp4' || sniff.mime === 'video/webm';
    case 'image':
      return sniff.family === 'image';
    case 'logo':
      return sniff.family === 'image' && sniff.mime !== 'image/gif';
    case 'font':
      return sniff.family === 'font';
  }
}

/** Read up to `max` bytes from the start of a stream, then destroy it. */
export async function readHead(stream: Readable, max = SNIFF_BYTES): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      chunks.push(b);
      total += b.length;
      if (total >= max) break;
    }
  } finally {
    stream.destroy();
  }
  return Buffer.concat(chunks).subarray(0, max);
}
