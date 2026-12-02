/** Reloj inyectable: las pruebas lo reemplazan para simular una fecha sin esperar a que llegue. */
export const DATE_PROVIDER = Symbol('DATE_PROVIDER');

export interface DateProvider {
  now(): Date;
}

export const systemDateProvider: DateProvider = { now: () => new Date() };

/**
 * Zona en la que se definen el inicio y el fin de las campañas. Las fechas se guardan y se comparan
 * como instantes UTC, así que una campaña que empieza a las 00:00 de esta zona se activa en ese instante.
 */
export const CAMPAIGN_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/**
 * Reloj de producción/prueba: si `PROMOTIONS_CLOCK_NOW` tiene un ISO-8601 válido, congela el tiempo
 * (p. ej. `2026-11-29T03:00:00Z` para el Black Friday). Si no, usa el reloj del sistema.
 */
export function dateProviderFromEnv(env: NodeJS.ProcessEnv = process.env): DateProvider {
  const raw = env.PROMOTIONS_CLOCK_NOW?.trim();
  if (!raw) return systemDateProvider;
  const fixed = new Date(raw);
  if (Number.isNaN(fixed.getTime())) return systemDateProvider;
  return { now: () => new Date(fixed.getTime()) };
}