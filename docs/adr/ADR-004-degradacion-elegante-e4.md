# ADR-004: Degradación elegante hacia E4 API para precio final

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

E3 API necesita devolver el precio final (`price_final`) calculado por E4 API (descuentos, campañas). E4 API es un servicio externo que se construirá después que E3. Durante el desarrollo y en cualquier momento en que E4 no esté disponible, E3 no puede fallar ni bloquear las respuestas.

La decisión ya fue tomada por el equipo (ver memoria del proyecto): "el catálogo no calcula descuentos; guarda price_list y llama a E4 API para price_final solo si E4 está disponible; si no, devuelve price_final: null sin error (degradación elegante)".

## Decisión

E3 implementa un `PricingClient` (servicio NestJS) que:
1. Llama a `E4_API_URL` (variable de entorno) con un timeout de 500 ms.
2. Si la llamada tiene éxito, incluye `price_final` en la respuesta.
3. Si la llamada falla (timeout, error de red, 5xx) o `E4_API_URL` no está configurada, devuelve `price_final: null` sin loggear como error (solo `warn`).

El `PricingClient` usa el patrón de circuit breaker opcional: en el piloto se implementa solo con timeout y catch; si se detecta degradación sostenida, se agrega un circuit breaker (no en alcance de E3).

## Alternativas consideradas

- **Cache de precios en Redis**: evita llamar a E4 en cada request. Agrega complejidad y el price_final puede desactualizarse. No se implementa en E3; si E4 lo necesita, E4 lo decide.
- **Llamar a E4 en el job de indexación y guardar price_final en Meilisearch**: el precio indexado se desactualiza rápido (campañas cortas). Se descarta.

## Consecuencias

- Variable de entorno `E4_API_URL` (no requerida): si está vacía, `PricingClient` retorna `null` directamente sin intentar llamada.
- El tipo `ProductCard.price_final` y `ProductDetail.price_final` es `number | null` en los contratos.
- OpenAPI documenta que `price_final` puede ser `null`.
- El test CA-3.3 mockea `PricingClient` para que lance un error y verifica que la respuesta devuelve `price_final: null` con HTTP 200.
