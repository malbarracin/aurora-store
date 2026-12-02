/** MIME types accepted for product photos. */
export const ALLOWED_PHOTO_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTO_ALT_LENGTH = 200;

const JPEG_SOI = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Detects image MIME from magic bytes (ignores the client-declared Content-Type).
 */
export function detectImageMime(buffer: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(JPEG_SOI.subarray(0, 3))) {
    return 'image/jpeg';
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIG)) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function extensionForMime(mime: string): string {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return 'jpg';
  }
}

/**
 * Removes EXIF / metadata chunks before storing in object storage.
 * JPEG: drops APP1 (EXIF) segments. PNG: drops eXIf chunks. WebP: drops EXIF chunks.
 */
export function stripImageMetadata(buffer: Buffer, mime: string): Buffer {
  switch (mime) {
    case 'image/jpeg':
      return stripJpegExif(buffer);
    case 'image/png':
      return stripPngExif(buffer);
    case 'image/webp':
      return stripWebpExif(buffer);
    default:
      return buffer;
  }
}

function stripJpegExif(buffer: Buffer): Buffer {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return buffer;
  }

  const parts: Buffer[] = [buffer.subarray(0, 2)];
  let i = 2;

  while (i + 1 < buffer.length) {
    if (buffer[i] !== 0xff) {
      parts.push(buffer.subarray(i));
      break;
    }

    const marker = buffer[i + 1]!;

    // Standalone markers (no length)
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      parts.push(buffer.subarray(i, i + 2));
      i += 2;
      if (marker === 0xd9) {
        break;
      }
      continue;
    }

    // Start of Scan — copy remainder (entropy-coded data)
    if (marker === 0xda) {
      parts.push(buffer.subarray(i));
      break;
    }

    if (i + 3 >= buffer.length) {
      parts.push(buffer.subarray(i));
      break;
    }

    const length = buffer.readUInt16BE(i + 2);
    const segmentEnd = i + 2 + length;
    if (segmentEnd > buffer.length) {
      parts.push(buffer.subarray(i));
      break;
    }

    // Skip APP1 (0xE1) — EXIF / XMP
    if (marker !== 0xe1) {
      parts.push(buffer.subarray(i, segmentEnd));
    }
    i = segmentEnd;
  }

  return Buffer.concat(parts);
}

function stripPngExif(buffer: Buffer): Buffer {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIG)) {
    return buffer;
  }

  const parts: Buffer[] = [buffer.subarray(0, 8)];
  let i = 8;

  while (i + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(i);
    const type = buffer.subarray(i + 4, i + 8).toString('ascii');
    const chunkEnd = i + 12 + length;
    if (chunkEnd > buffer.length) {
      parts.push(buffer.subarray(i));
      break;
    }

    if (type !== 'eXIf') {
      parts.push(buffer.subarray(i, chunkEnd));
    }
    i = chunkEnd;
    if (type === 'IEND') {
      break;
    }
  }

  return Buffer.concat(parts);
}

function stripWebpExif(buffer: Buffer): Buffer {
  if (
    buffer.length < 12 ||
    buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return buffer;
  }

  const chunks: Buffer[] = [];
  let i = 12;

  while (i + 8 <= buffer.length) {
    const fourcc = buffer.subarray(i, i + 4).toString('ascii');
    const size = buffer.readUInt32LE(i + 4);
    const dataEnd = i + 8 + size;
    const paddedEnd = dataEnd + (size % 2);
    if (paddedEnd > buffer.length) {
      break;
    }

    if (fourcc !== 'EXIF') {
      chunks.push(buffer.subarray(i, paddedEnd));
    }
    i = paddedEnd;
  }

  const body = Buffer.concat(chunks);
  const out = Buffer.alloc(12 + body.length);
  buffer.copy(out, 0, 0, 8);
  out.write('WEBP', 8, 4, 'ascii');
  out.writeUInt32LE(4 + body.length, 4);
  body.copy(out, 12);
  return out;
}
