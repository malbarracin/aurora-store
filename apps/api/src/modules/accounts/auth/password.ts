import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';

const estimator = new ZxcvbnFactory({ dictionary: common.dictionary, graphs: common.adjacencyGraphs });

export function isWeakPassword(password: string): boolean {
  return password.length < 8 || estimator.check(password.toLowerCase()).score < 3;
}
