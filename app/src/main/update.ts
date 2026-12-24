// A new-version check. Once a day the app reads one small static file from the site and compares version numbers.
// It sends nothing about the person or the PC, and it never downloads or installs anything: the tray says a new version
// is out and opens the changelog. The address opened is fixed in config.ts, never taken from the file.
type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;

export function isNewer(candidate: string, current: string): boolean {
  if (!VERSION.test(candidate) || !VERSION.test(current)) return false;
  const a = candidate.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] as number) > (b[i] as number);
  return false;
}

/** The newer version's number, or null: up to date, offline, or an answer that makes no sense. */
export async function findUpdate(url: string, current: string, fetchImpl: FetchLike = fetch as unknown as FetchLike, timeoutMs = 10_000): Promise<string | null> {
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const version = (await res.json() as { version?: unknown } | null)?.version;
    return typeof version === 'string' && isNewer(version, current) ? version : null;
  } catch {
    return null;
  }
}
