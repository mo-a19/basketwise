/** Answers the cases sent by test_parity.py with the website's TypeScript copy of the code. */
import { readFileSync } from 'node:fs';
import * as core from '../../../packages/core/src/index.ts';

const calls = {
  parseSize: core.parseSize,
  normaliseGtin: core.normaliseGtin,
  unitPrice: core.unitPrice,
  matchItems: core.matchItems,
  tokens: (name, brand) => [...core.tokens(name, brand)],
  lineCost: core.lineCost,
  formatPence: core.formatPence,
  optimise: core.optimise,
  sorted: (names) => [...names].sort((a, b) => a.localeCompare(b, 'en-GB')),
};
const cases = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(cases.map(([name, ...args]) => calls[name](...args) ?? null)));
