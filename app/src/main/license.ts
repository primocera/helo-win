// One-time purchase licensing through Polar's license keys (the customer portal endpoints, made for apps on people's
// PCs: they need no access token, so none is in the app).
// The buyer gets a key from Polar after paying and pastes it here. The number of PCs per key (3) is "Limit Activations"
// on the License Keys benefit in Polar; it must be on, or Polar refuses to activate.
//
// No Polar-Version header is sent, on purpose: Polar removes each version after about six months and then answers 404
// to everything, and an installed copy lives longer than that.
//
// On disk: with a codec (Windows data protection in the app) the trial start, key and
// activation are in `license.bin`, which cannot be edited by hand or copied to another
// account. Without one it is the plain `license.json` of older versions. Deleting the file
// still restarts the trial; for a small one-time purchase that is accepted.
import fs from 'node:fs';
import os from 'node:os';
import type { LicenseStatus } from '../shared/types';

const API = 'https://api.polar.sh/v1/customer-portal/license-keys';
const DAY = 86_400_000;
const REVALIDATE_AFTER = 7 * DAY;
/** How long a call to the license server may take. */
export const LICENSE_TIMEOUT_MS = 10_000;

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** Encrypts and decrypts the license file (Electron's safeStorage in the app). */
export interface LicenseCodec {
  seal(data: Buffer): Buffer;
  open(data: Buffer): Buffer;
}

interface LicenseData {
  firstRunAt: number;
  key?: string;
  /** Polar's activation id for this PC. */
  instanceId?: string;
  validatedAt?: number;
}

interface StoreIds {
  /** Whose keys are accepted. Without it no key can be activated. */
  organizationId?: string | null;
  /** The product's License Keys benefit: keys for the seller's other products are refused. */
  benefitId?: string | null;
}

interface PolarAnswer {
  status: number;
  body: {
    /** On an error: its kind, e.g. "ResourceNotFound" or "NotPermitted", and a sentence (or a list, for a malformed request). */
    error?: string;
    detail?: unknown;
    /** On an activation. */
    id?: string;
    license_key?: { benefit_id?: string };
  };
}

/** Polar says the key (or this PC's activation) is not there or no longer counts. Any other 404 is not about the key. */
const notFound = (r: PolarAnswer) => r.status === 404 && r.body.error === 'ResourceNotFound';
const UNREADABLE = 'The license server sent an answer that could not be read. Try again in a few minutes.';

function problem(r: PolarAnswer, fallback: string): Error {
  if (notFound(r)) return new Error('This license key was not found. Check that you copied all of it.');
  if (r.status === 429) return new Error('Too many tries. Wait a minute and try again.');
  if (r.status >= 500) return new Error('The license server is having trouble. Try again in a few minutes.');
  return new Error(r.status === 403 && typeof r.body.detail === 'string' && r.body.detail ? r.body.detail : fallback);
}

export interface License {
  status(): LicenseStatus;
  activate(rawKey: string): Promise<void>;
  revalidate(): Promise<void>;
  deactivate(): Promise<void>;
}

export function createLicense({
  file,
  store = {},
  trialDays = 7,
  fetchImpl = fetch as unknown as FetchLike,
  now = Date.now,
  codec = null,
  timeoutMs = LICENSE_TIMEOUT_MS,
}: { file: string; store?: StoreIds; trialDays?: number; fetchImpl?: FetchLike; now?: () => number; codec?: LicenseCodec | null; timeoutMs?: number }): License {
  // `file` is the plain file's path; the encrypted one sits beside it.
  const sealedFile = file.replace(/\.json$/i, '') + '.bin';
  let data = {} as LicenseData;
  let needsSave = false;
  let loaded = false;
  if (codec && fs.existsSync(sealedFile)) {
    try {
      data = JSON.parse(codec.open(fs.readFileSync(sealedFile)).toString('utf8')) as LicenseData;
      loaded = true;
    } catch { /* unreadable: start again, as with a missing file */ }
  }
  if (!loaded) {
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8')) as LicenseData;
      // A plain file from an older version: it is encrypted now.
      needsSave = Boolean(codec);
    } catch { /* first run */ }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {} as LicenseData;
  // A date in the future is a set-back clock or an edited file. Neither extends the trial
  // or skips the check with the store.
  if (typeof data.firstRunAt !== 'number' || !Number.isFinite(data.firstRunAt) || data.firstRunAt > now()) {
    data.firstRunAt = now();
    needsSave = true;
  }
  if (typeof data.validatedAt === 'number' && data.validatedAt > now()) {
    data.validatedAt = 0;
    needsSave = true;
  }
  if (needsSave) save();

  /** Writes through a temp file and a rename, so a crash mid-write cannot reset the trial. */
  function save() {
    try {
      const target = codec ? sealedFile : file;
      const bytes = codec ? codec.seal(Buffer.from(JSON.stringify(data), 'utf8')) : Buffer.from(JSON.stringify(data, null, 2), 'utf8');
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, target);
      if (codec) fs.rmSync(file, { force: true });
    } catch { /* a read-only or full disk: the license still works for this run */ }
  }

  async function post(action: string, params: Record<string, string>): Promise<PolarAnswer> {
    let res: { status: number; json(): Promise<unknown> };
    try {
      res = await fetchImpl(`${API}/${action}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...params, organization_id: store.organizationId }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      throw new Error(name === 'TimeoutError' || name === 'AbortError'
        ? 'The license server did not answer in time. Check your connection and try again.'
        : 'Could not reach the license server. Check your connection and try again.');
    }
    if (res.status === 204) return { status: 204, body: {} };
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      // An error page instead of an answer (a proxy, a captive portal, the store being down).
      throw new Error(UNREADABLE);
    }
    if (!json || typeof json !== 'object') throw new Error(UNREADABLE);
    return { status: res.status, body: json as PolarAnswer['body'] };
  }

  function clear() {
    data = { firstRunAt: data.firstRunAt };
    save();
  }

  return {
    status() {
      if (data.key && data.instanceId) return { state: 'licensed' };
      const daysLeft = Math.ceil(trialDays - (now() - data.firstRunAt) / DAY);
      return daysLeft > 0 ? { state: 'trial', daysLeft } : { state: 'expired' };
    },

    async activate(rawKey) {
      const key = String(rawKey || '').trim();
      if (!key) throw new Error('Enter your license key.');
      if (!store.organizationId) throw new Error('License keys cannot be activated yet: the store is not set up.');
      const res = await post('activate', { key, label: os.hostname() || 'PC' });
      if (res.status !== 200 || typeof res.body.id !== 'string') throw problem(res, 'This key could not be activated.');
      const id = res.body.id;
      if (store.benefitId && res.body.license_key?.benefit_id !== store.benefitId) {
        // Give the activation back; the key belongs to another product.
        await post('deactivate', { key, activation_id: id }).catch(() => {});
        throw new Error('This key is for a different product.');
      }
      data = { firstRunAt: data.firstRunAt, key, instanceId: id, validatedAt: now() };
      save();
    },

    /** Checks the stored key with the server now and then. Offline is fine. */
    async revalidate() {
      if (!data.key || !data.instanceId || !store.organizationId) return;
      if (now() - (data.validatedAt || 0) < REVALIDATE_AFTER) return;
      let res: PolarAnswer;
      try {
        res = await post('validate', { key: data.key, activation_id: data.instanceId });
      } catch {
        return;
      }
      // Refunded, revoked, or this PC was removed in Polar's customer portal.
      if (notFound(res)) {
        clear();
        return;
      }
      // Anything else that is not a yes (the store being down, too many calls) is no reason to lock anyone out.
      if (res.status !== 200) return;
      data.validatedAt = now();
      save();
    },

    /** Frees this PC's slot so the key can be used on another one. */
    async deactivate() {
      if (!data.key || !data.instanceId) return;
      const res = await post('deactivate', { key: data.key, activation_id: data.instanceId });
      // Not found: Polar no longer counts this PC, so there is nothing left to free.
      if (res.status !== 204 && !notFound(res)) throw problem(res, 'Could not deactivate this PC.');
      clear();
    },
  };
}
