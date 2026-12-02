import { describe, expect, it } from 'vitest';
import {
  detectImageMime,
  MAX_PHOTO_ALT_LENGTH,
  stripImageMetadata,
} from './image-upload';

function jpegWithExif(): Buffer {
  // SOI + APP1(EXIF) + EOI
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0xff, 0xd9,
  ]);
}

describe('image-upload utils', () => {
  it('detects JPEG/PNG/WebP from magic bytes and rejects spoofed mime payloads', () => {
    expect(detectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBe('image/jpeg');
    expect(
      detectImageMime(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]),
      ),
    ).toBe('image/png');

    const webp = Buffer.alloc(12);
    webp.write('RIFF', 0);
    webp.writeUInt32LE(4, 4);
    webp.write('WEBP', 8);
    expect(detectImageMime(webp)).toBe('image/webp');

    expect(detectImageMime(Buffer.from('not-an-image'))).toBeNull();
  });

  it('strips JPEG APP1 EXIF before storage', () => {
    const cleaned = stripImageMetadata(jpegWithExif(), 'image/jpeg');
    expect(cleaned.equals(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBe(true);
    expect(cleaned.includes(Buffer.from('Exif'))).toBe(false);
  });

  it('strips PNG eXIf chunk before storage', () => {
    // signature + IHDR(len=0) + eXIf(len=4) + IEND
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x00]),
      Buffer.from([0x00, 0x00, 0x00, 0x04, 0x65, 0x58, 0x49, 0x66, 0x01, 0x02, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]),
      Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0x00, 0x00, 0x00, 0x00]),
    ]);

    const cleaned = stripImageMetadata(png, 'image/png');
    expect(cleaned.includes(Buffer.from('eXIf'))).toBe(false);
    expect(cleaned.includes(Buffer.from('IHDR'))).toBe(true);
    expect(cleaned.includes(Buffer.from('IEND'))).toBe(true);
  });

  it('strips WebP EXIF chunk before storage', () => {
    const exifChunk = Buffer.alloc(12);
    exifChunk.write('EXIF', 0);
    exifChunk.writeUInt32LE(4, 4);
    exifChunk.write('meta', 8);

    const vp8Chunk = Buffer.alloc(12);
    vp8Chunk.write('VP8 ', 0);
    vp8Chunk.writeUInt32LE(4, 4);
    vp8Chunk.write('data', 8);

    const body = Buffer.concat([vp8Chunk, exifChunk]);
    const webp = Buffer.alloc(12 + body.length);
    webp.write('RIFF', 0);
    webp.writeUInt32LE(4 + body.length, 4);
    webp.write('WEBP', 8);
    body.copy(webp, 12);

    const cleaned = stripImageMetadata(webp, 'image/webp');
    expect(cleaned.includes(Buffer.from('EXIF'))).toBe(false);
    expect(cleaned.includes(Buffer.from('VP8 '))).toBe(true);
    expect(cleaned.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(cleaned.subarray(8, 12).toString('ascii')).toBe('WEBP');
  });

  it('documents alt max length aligned with ProductPhoto.alt VarChar(200)', () => {
    expect(MAX_PHOTO_ALT_LENGTH).toBe(200);
  });
});
