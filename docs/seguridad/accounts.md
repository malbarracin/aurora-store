# Seguridad de Accounts

## Protección de origen en login

- Hallazgo resuelto: `POST /auth/login` rechaza solicitudes de navegador cuyo encabezado `Origin` no figura en `CORS_ORIGINS`.
- Los clientes que no sean navegadores y no envíen `Origin` siguen admitidos.
- La respuesta de origen no permitido usa `403 ORIGIN_NOT_ALLOWED`.
- Las cookies de sesión mantienen `httpOnly`, `Secure` y `SameSite=Lax`.

## Verificación

- Prueba de integración: "seguridad: rechaza login con un Origin no permitido".
