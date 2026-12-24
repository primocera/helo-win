// Stops `npm run dist` while the shop is not set up, so an installer nobody can activate is never sold.
// For an installer to try yourself: npm run dist:test
import fs from 'node:fs';
import { storeProblems } from '../src/main/store-check.ts';

// Read as text: config.ts imports without file extensions, which Node alone does not follow.
const value = (file: string, name: string): string | null => {
  const text = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
  const m = text.match(new RegExp(`^\\s*${name}:\\s*(?:null|'([^']*)'|"([^"]*)")`, 'm'));
  if (!m) throw new Error(`${name} was not found in ${file}`);
  return m[1] ?? m[2] ?? null;
};

const config = '../src/main/config.ts';
const problems = storeProblems(
  { buyUrl: value(config, 'buyUrl') ?? '', organizationId: value(config, 'organizationId'), benefitId: value(config, 'benefitId') },
  value('../../site/lib/product.ts', 'buyUrl') ?? '',
);
if (problems.length) {
  console.error(`The shop is not ready, so no installer was built:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('Shop settings: ready.');
