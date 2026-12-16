/* Settings ("secrets") of the server functions, set in Supabase → Edge Functions → Secrets.
   Every feature that needs a key checks for it and quietly does nothing while it's missing,
   so the system works before the keys are added. The full list is in the CRM README, "Keys and settings". */

/** A secret's value, or undefined when it's missing or empty. Safe to call outside Deno (tests). */
export function env(name: string): string | undefined {
  const deno = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno;
  const value = deno?.env.get(name)?.trim();
  return value ? value : undefined;
}

/** A comma-separated secret as a list: "a, b" -> ["a", "b"]. */
export function envList(name: string, fallback = ''): string[] {
  return (env(name) ?? fallback)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/* ---------- addresses ----------
   Two secrets, and everything follows them: WEBSITE_URL (who may send forms) and CRM_URL (links in emails and
   Telegram, invitations, who may use crm-actions). Without them, the addresses below are used.
   ALLOWED_ORIGINS only ADDS addresses, for example the old one while a move is in progress. */

/** Where the CRM lives, for links in emails. Ends with "/". */
export function crmUrl(): string {
  const url = env('CRM_URL') ?? 'https://crm.peydrocapitalalliance.com/';
  return url.endsWith('/') ? url : `${url}/`;
}

/** Where the public website lives. */
export function websiteUrl(): string {
  return env('WEBSITE_URL') ?? 'https://www.peydrocapitalalliance.com';
}

/** "https://www.pca.com/algo/" -> ["https://www.pca.com", "https://pca.com"]: an address with and without "www". */
export function originsOf(address: string): string[] {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    console.error('this address is not valid, check the secrets:', address);
    return [];
  }
  const bare = url.host.replace(/^www\./, '');
  /* "www" only makes sense in front of a plain domain (pca.com), not of a subdomain (crm.pca.com) */
  const plainDomain = bare !== url.host || bare.split('.').length === 2;
  const hosts = plainDomain ? [`www.${bare}`, bare] : [url.host];
  return hosts.map((h) => `${url.protocol}//${h}`);
}

/** Website and CRM addresses allowed to call the functions from a browser (no "/" at the end). */
export function allowedOrigins(): string[] {
  return [...new Set([websiteUrl(), crmUrl(), ...envList('ALLOWED_ORIGINS')].flatMap(originsOf))];
}

/** Runs a job after the answer has been sent, so the visitor never waits for emails. */
export function inBackground(job: Promise<unknown>): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  const safe = job.catch((error) => console.error('background job failed', error));
  if (runtime?.waitUntil) runtime.waitUntil(safe);
}
