/**
 * PNG 1×1 sintético (sin metadatos EXIF), generado localmente para la semilla.
 * No proviene de un servicio externo: es dominio público / uso libre en demo.
 * Origen: buffer embebido en este repositorio (CA-6).
 */
const PLACEHOLDER_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** Bytes PNG libres de derechos (placeholder sintético local). */
export const PLACEHOLDER_PNG = Buffer.from(PLACEHOLDER_PNG_BASE64, 'base64');

export const PLACEHOLDER_MIME = 'image/png' as const;

export const PLACEHOLDER_EXT = 'png' as const;

/** Referencia de origen documentada para auditoría de licencia. */
export const PLACEHOLDER_ORIGIN = 'local:apps/api/src/modules/catalog/seed/placeholder-image.ts';
