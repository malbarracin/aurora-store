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

  it('documents alt max length aligned with ProductPhoto.alt VarChar(200)', () => {
    expect(MAX_PHOTO_ALT_LENGTH).toBe(200);
  });
});
