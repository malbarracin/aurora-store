import { CAMPAIGN_THEMES } from '@aurora/contracts/promotions';

export type CampaignThemeName = (typeof CAMPAIGN_THEMES)[number];

const THEMES: ReadonlySet<string> = new Set(CAMPAIGN_THEMES);
const MAX_HREF_LENGTH = 2048;
/** Barras codificadas (`%2f`, `%5c`): un navegador o un proxy las puede leer como `//host`. */
const ENCODED_SLASH = /%(?:2f|5c)/i;
const DELETE_CHAR = 0x7f;
const SPACE_CHAR = 0x20;

function hasUnsafeHrefChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= SPACE_CHAR || code === DELETE_CHAR) return true;
  }
  return false;
}

/**
 * Devuelve el destino solo si es una ruta interna del sitio (`/campanas/black-friday`); si no, `null`.
 * Corta el redirect abierto: `//host`, `/\host`, barras codificadas, espacios y caracteres de control.
 */
export function safeInternalHref(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_HREF_LENGTH) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (value.includes('\\') || hasUnsafeHrefChars(value) || ENCODED_SLASH.test(value)) return null;
  return value;
}

/** Devuelve el tema solo si está en la lista cerrada de temas de temporada; si no, `null`. */
export function validateSeasonTheme(value: unknown): CampaignThemeName | null {
  return typeof value === 'string' && THEMES.has(value) ? (value as CampaignThemeName) : null;
}
