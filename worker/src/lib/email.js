// Business-email verification WITHOUT contacting any mailbox:
//   syntax -> official-source check -> DNS MX lookup (DNS-over-HTTPS, free, no credentials).
// "Catch-all", "Risky" (mailbox-level) and "Provider Verified" can only come from a real provider;
// no provider is wired in, so those states are never produced automatically.
import { normalizeDomain, normalizeEmail, sameDomain } from "./normalize.js";

export const FREE_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "zoho.com", "yandex.com",
]);

const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function checkSyntax(email) {
  const value = normalizeEmail(email);
  return value.length <= 254 && EMAIL_RE.test(value) && !value.includes("..");
}

export async function lookupMx(domain, fetchImpl = fetch) {
  try {
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`;
    const response = await fetchImpl(url, { headers: { accept: "application/dns-json" } });
    if (!response.ok) return { ok: false, error: `DNS lookup returned ${response.status}` };
    const data = await response.json();
    if (data.Status === 3) return { ok: true, nxdomain: true, hasMx: false };
    if (data.Status !== 0) return { ok: false, error: `DNS status ${data.Status}` };
    const records = (data.Answer || []).filter((a) => a.type === 15);
    const real = records.filter((a) => !/^\d+\s+\.?$/.test(String(a.data).trim())); // drop null-MX ("0 .")
    return { ok: true, nxdomain: false, hasMx: real.length > 0, nullMx: records.length > 0 && real.length === 0 };
  } catch (error) {
    return { ok: false, error: "DNS lookup failed" };
  }
}

/**
 * Verify one discovered email. `sourceUrl` is where it was published.
 * Returns {status, provider, checks[], reject?} - `checks` becomes verification history.
 */
export async function verifyEmail(email, { sourceUrl, agencyDomain, fetchImpl = fetch, mx = true } = {}) {
  const value = normalizeEmail(email);
  const checks = [];
  if (!checkSyntax(value)) {
    return { status: "Invalid", provider: "syntax", checks: [{ status: "Invalid", provider: "syntax", detail: "Malformed address" }] };
  }
  const domain = normalizeDomain(value.split("@")[1]);
  if (FREE_MAIL_DOMAINS.has(value.split("@")[1])) {
    return { status: "Not Verified", provider: "syntax", reject: "Free-mail address is not a business email", checks: [] };
  }
  checks.push({ status: "Syntax Valid", provider: "syntax", detail: "Address format is valid" });

  const official = Boolean(sourceUrl) && Boolean(agencyDomain) && sameDomain(sourceUrl, agencyDomain) && domain === normalizeDomain(agencyDomain);
  if (official) {
    checks.push({ status: "Officially Published", provider: "official-source", detail: `Published on the agency's own site: ${sourceUrl}` });
  }

  let invalid = null;
  let risky = null;
  let mxOk = false;
  if (mx) {
    const result = await lookupMx(domain, fetchImpl);
    if (!result.ok) {
      checks.push({ status: "Not Verified", provider: "dns-over-https", detail: `MX check unavailable: ${result.error}` });
    } else if (result.nxdomain || result.nullMx) {
      invalid = { status: "Invalid", provider: "dns-over-https", detail: result.nxdomain ? "Domain does not exist" : "Domain publishes a null MX (accepts no mail)" };
      checks.push(invalid);
    } else if (!result.hasMx) {
      risky = { status: "Risky", provider: "dns-over-https", detail: "Domain has no MX records" };
      checks.push(risky);
    } else {
      mxOk = true;
      checks.push({ status: "Domain/MX Verified", provider: "dns-over-https", detail: "Domain has MX records (mailbox not tested)" });
    }
  }

  // Precedence of the stored status. Mailbox-level states are provider-only and never set here.
  let status = "Syntax Valid";
  let provider = "syntax";
  if (invalid) { status = "Invalid"; provider = invalid.provider; }
  else if (risky) { status = "Risky"; provider = risky.provider; }
  else if (official) { status = "Officially Published"; provider = mxOk ? "official-source+dns-over-https" : "official-source"; }
  else if (mxOk) { status = "Domain/MX Verified"; provider = "dns-over-https"; }
  return { status, provider, checks };
}
