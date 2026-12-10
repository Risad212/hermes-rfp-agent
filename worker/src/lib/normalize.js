// Pure normalisation helpers used by duplicate detection, suppression and ingest.

const LEGAL_SUFFIXES = new Set([
  "llc", "inc", "ltd", "limited", "corp", "corporation", "co", "company",
  "llp", "lp", "pllc", "gmbh", "pty", "plc", "incorporated",
]);
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac"]);

export function normalizeName(name) {
  let s = String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  s = s.replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  const parts = s.split(" ").filter(Boolean);
  if (parts.length > 1 && parts[0] === "the") parts.shift();
  while (parts.length > 1 && LEGAL_SUFFIXES.has(parts[parts.length - 1])) parts.pop();
  return parts.join(" ");
}

export function compactName(name) {
  return normalizeName(name).replace(/ /g, "");
}

export function hostOf(input) {
  let value = String(input || "").trim();
  if (!value) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  try { return new URL(value).hostname.toLowerCase().replace(/\.$/, ""); } catch { return ""; }
}

/** Registrable domain (heuristic eTLD+1) from a URL, host or email domain. */
export function normalizeDomain(input) {
  const host = hostOf(input).replace(/^www\./, "");
  if (!host || !host.includes(".") || /^\d+(\.\d+){3}$/.test(host)) return "";
  const labels = host.split(".");
  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];
  if (tld.length === 2 && SECOND_LEVEL.has(sld) && labels.length >= 3) return labels.slice(-3).join(".");
  return labels.slice(-2).join(".");
}

export function sameDomain(a, b) {
  const da = normalizeDomain(a);
  return Boolean(da) && da === normalizeDomain(b);
}

/** Returns `linkedin.com/company/slug` or `linkedin.com/in/slug`; "" when not a profile URL. */
export function normalizeLinkedIn(input) {
  let value = String(input || "").trim();
  if (!value) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  try {
    const url = new URL(value);
    if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return "";
    const m = url.pathname.toLowerCase().match(/^\/(company|in|school)\/([^/]+)/);
    if (!m) return "";
    return `linkedin.com/${m[1]}/${decodeURIComponent(m[2])}`;
  } catch { return ""; }
}

export function normalizeEmail(input) {
  return String(input || "").trim().toLowerCase();
}

const COUNTRY_ALIASES = {
  us: "United States", usa: "United States", "u.s.": "United States", "u.s.a.": "United States",
  "united states of america": "United States", "united states": "United States",
};
export function normalizeCountry(input) {
  const raw = String(input || "").trim();
  return COUNTRY_ALIASES[raw.toLowerCase()] || raw;
}

export const SUPPRESSION_SEED_NAMES = [
  "Noble Studios", "Rivers Agency", "Heroic Agency", "Digital Pulp", "Agileana",
  "Vandalia Digital", "Daruma Tech", "Ascedia", "Kalamuna", "Boshā", "MBD",
  "Harlo Interactive", "Agency Squid", "Cylogy", "Computools", "Wolf&Whale",
  "JSL Marketing & Web Design", "M16 Marketing", "Isadora Agency", "Mighty Citizen",
  "Instazoid Digital Solutions", "Web Aika LLC", "Invicta Web Design",
  "Countable Web Productions", "The WebSmith Group", "Startify Solutions",
  "NU HAUS Digital", "Mocha Designs", "Wicked Websites",
];
