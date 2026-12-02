import * as common from '@zxcvbn-ts/language-common';

const commonPasswords = new Set(common.dictionary['passwords-common'].map((password) => password.toLowerCase()));

export function isWeakPassword(password: string): boolean {
  return password.length < 8 || commonPasswords.has(password.toLowerCase());
}
