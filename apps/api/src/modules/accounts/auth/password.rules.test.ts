import { describe, expect, it } from 'vitest';
import { isWeakPassword } from './password';

describe('regla de contraseñas (RN-3)', () => {
  it.each(['password', 'PASSWORD', 'Password', '12345678', 'qwerty123', 'iloveyou', '1234567', 'abc', ''])(
    'CA-1.3 rechaza la contraseña filtrada o corta %j', (password) => {
      expect(isWeakPassword(password)).toBe(true);
    });

  it.each(['xK9#mQ2$', 'Tq7!vZp4', 'k3Vw9zLp'])(
    'CA-1.1 acepta una contraseña de exactamente 8 caracteres que no está filtrada: %j', (password) => {
      expect(isWeakPassword(password)).toBe(false);
    });

  it.each(['h7$Lq2@x9', 'Gato.Verde.9-mesa', 'Nube!salta72-rio-azul'])(
    'CA-1.1 acepta una contraseña larga que no está filtrada: %j', (password) => {
      expect(isWeakPassword(password)).toBe(false);
    });
});
