# Webs base

La tienda y el panel de administración usan Tailwind con el preset compartido de `@aurora/config/tailwind`. Todavía no dependen de `packages/ui`; se incorporará cuando esté disponible.

Cada módulo de interfaz va en `apps/web/src/features/<módulo>` o `apps/admin/src/features/<módulo>`. El cliente HTTP usa `NEXT_PUBLIC_API_URL` (por defecto, `http://localhost:4000`) y los contratos compartidos de `@aurora/contracts`.
