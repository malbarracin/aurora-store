# Seguridad de Accounts

## Protección de origen en login

- Hallazgo resuelto: `POST /auth/login` rechaza solicitudes de navegador cuyo encabezado `Origin` no figura en `CORS_ORIGINS`.
- Los clientes que no sean navegadores y no envíen `Origin` siguen admitidos.
- La respuesta de origen no permitido usa `403 ORIGIN_NOT_ALLOWED`.
- Las cookies de sesión mantienen `httpOnly`, `Secure` y `SameSite=Lax`.

## Enlaces pendientes al cambiar contraseña o email

- Hallazgo resuelto (alto): un cambio de email pendiente sobrevivía al cambio o reseteo de contraseña, y confirmarlo no invalidaba los enlaces de recuperación enviados al correo anterior. Quien tuvo la sesión unos minutos podía quedarse con la cuenta.
- `POST /me/password` y `POST /auth/reset-password` invalidan, en la misma transacción, los `PASSWORD_RESET` y `EMAIL_CHANGE` pendientes de la cuenta.
- Confirmar un `EMAIL_CHANGE` en `POST /auth/verify-email` invalida los `PASSWORD_RESET` y los otros `EMAIL_CHANGE` pendientes y revoca todos los tokens de renovación.
- `DELETE /me` invalida todos los tokens de un solo uso, y `POST /auth/verify-email` rechaza los de cuentas inactivas.

## Límite de pedidos en perfil

- Hallazgo resuelto (medio): `POST /me/password` y `POST /me/email` tienen un límite propio de 5 pedidos por minuto. Frena la fuerza bruta de la contraseña actual y el envío de correos a terceros.

## Borrado de cuenta

- Hallazgo resuelto (medio, en parte): `DELETE /me` anula `googleId`.
- Hallazgos resueltos (bajos): `POST /me/email` comprueba que la cuenta esté activa antes de responder `EMAIL_TAKEN`; un hash de contraseña malformado responde `401 INVALID_CREDENTIALS` en vez de `500`.

## Pendientes

- **Media — `POST /me/email` no pide la contraseña actual ni avisa al correo anterior.** La especificación define que recibe solo `{ newEmail }`. Falta decidir si se suma `currentPassword` y un evento de aviso al email anterior; es un cambio de contrato.
- **Media — `DELETE /me` conserva las direcciones y preferencias de la cuenta.** Son datos personales. Falta decidir si se borran junto con la cuenta o si los pedidos las necesitan como dato histórico.
- **Baja — `accounts.service.ts` tiene un `verify()` duplicado** cuyo ramal `EMAIL_CHANGE` no comprueba `isActive`. Su controlador no está registrado en el módulo, así que no es alcanzable; conviene retirarlo.
- **Sin correr:** `pnpm audit --prod` y `docker run --rm -v "<carpeta>:/repo" zricethezav/gitleaks:latest detect --source /repo --no-git`.

## Verificación

- Prueba de integración: "seguridad: rechaza login con un Origin no permitido".
- Pruebas de integración en `apps/api/src/modules/accounts/me/__tests__/`: `password.spec.ts` (cambiar o resetear la contraseña invalida los enlaces pendientes), `email.spec.ts` (confirmar el cambio de email invalida recuperación y otros cambios, y cierra sesiones), `rate-limit.spec.ts` (sexto pedido responde 429) y `delete.spec.ts` (anula `googleId` e invalida enlaces).
