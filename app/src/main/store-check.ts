// What must be filled in before an installer may be sold. Used by scripts/check-store.mts (npm run dist).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StoreValues { buyUrl: string; organizationId: string | null; benefitId: string | null }

/** Sentences about what is wrong; empty when the store is ready. */
export function storeProblems(app: StoreValues, siteBuyUrl: string): string[] {
  const out: string[] = [];
  let host = '';
  try {
    const u = new URL(app.buyUrl);
    if (u.protocol === 'https:') host = u.hostname;
  } catch { /* reported below */ }
  if (host !== 'polar.sh' && !host.endsWith('.polar.sh')) out.push('buyUrl is not a Polar checkout link (app/src/main/config.ts).');
  else if (host.includes('sandbox')) out.push('buyUrl is from the Polar sandbox: nobody can really pay there.');
  if (siteBuyUrl !== app.buyUrl) out.push('buyUrl differs between app/src/main/config.ts and site/lib/product.ts.');
  if (!app.organizationId || !UUID.test(app.organizationId)) out.push('organizationId is not set (Polar: Settings, General). Without it no buyer can activate a key.');
  // Optional: without it, keys for any product of the organization work.
  if (app.benefitId && !UUID.test(app.benefitId)) out.push('benefitId is not a Polar ID.');
  return out;
}
