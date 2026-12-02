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
