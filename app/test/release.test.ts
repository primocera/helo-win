import { expect, test } from 'vitest';
import { storeProblems } from '../src/main/store-check';
import { findUpdate, isNewer } from '../src/main/update';

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const buy = 'https://buy.polar.sh/polar_cl_abc';

test('the shop: ready with a Polar link and organization, refused otherwise', () => {
  expect(storeProblems({ buyUrl: buy, organizationId: id, benefitId: null }, buy)).toEqual([]);
  expect(storeProblems({ buyUrl: buy, organizationId: id, benefitId: id }, buy)).toEqual([]);
  expect(storeProblems({ buyUrl: 'https://example.com/buy', organizationId: null, benefitId: null }, 'https://example.com/buy')).toHaveLength(2);
  expect(storeProblems({ buyUrl: buy, organizationId: id, benefitId: 'x' }, buy)).toHaveLength(1);
  expect(storeProblems({ buyUrl: buy, organizationId: id, benefitId: null }, 'https://example.com/buy')).toHaveLength(1);
  for (const bad of ['https://sandbox.polar.sh/x', 'https://notpolar.sh/x', 'http://buy.polar.sh/x']) {
    expect(storeProblems({ buyUrl: bad, organizationId: id, benefitId: null }, bad)).toHaveLength(1);
  }
});

test('versions compare as numbers, and nonsense is never newer', () => {
  expect(isNewer('0.10.0', '0.9.9')).toBe(true);
  expect(isNewer('1.0.0', '1.0.0')).toBe(false);
  expect(isNewer('0.9.0', '1.0.0')).toBe(false);
  expect(isNewer('2.0.0 <b>', '1.0.0')).toBe(false);
});

test('the update check is quiet when offline or answered with something else', async () => {
  const answer = (body: unknown, ok = true) => async () => ({ ok, json: async () => body });
  expect(await findUpdate('u', '0.1.0', answer({ version: '0.2.0' }))).toBe('0.2.0');
  expect(await findUpdate('u', '0.2.0', answer({ version: '0.2.0' }))).toBe(null);
  expect(await findUpdate('u', '0.1.0', answer({ version: '0.2.0' }, false))).toBe(null);
  expect(await findUpdate('u', '0.1.0', answer(null))).toBe(null);
  expect(await findUpdate('u', '0.1.0', async () => { throw new Error('offline'); })).toBe(null);
});
