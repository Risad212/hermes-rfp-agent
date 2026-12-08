// Duplicate + suppression detection. Pure functions over an in-memory index, plus a D1 loader.
import { compactName, normalizeDomain, normalizeEmail, normalizeLinkedIn, normalizeName } from "./normalize.js";

export function emptyIndex() {
  return {
    names: new Map(),      // normalized name -> source
    compact: new Map(),    // compact name -> source
    domains: new Map(),
    linkedins: new Map(),  // company and person LinkedIn
    emails: new Map(),
    people: new Map(),     // normalized person name -> source (weak signal)
    suppressed: { name: new Map(), domain: new Map(), linkedin: new Map(), email: new Map() },
  };
}

const put = (map, key, source) => { if (key && !map.has(key)) map.set(key, source); };

export function addAgency(index, { name, domain, linkedin, decisionMakers = [], emails = [] }, source = "agency") {
  put(index.names, normalizeName(name), source);
  put(index.compact, compactName(name), source);
  put(index.domains, normalizeDomain(domain), source);
  put(index.linkedins, normalizeLinkedIn(linkedin), source);
  for (const dm of decisionMakers) {
    put(index.linkedins, normalizeLinkedIn(dm.linkedin_url || dm.linkedin), "decision maker");
    put(index.people, normalizeName(dm.full_name || dm.name), source);
  }
  for (const e of emails) put(index.emails, normalizeEmail(typeof e === "string" ? e : e.email), "email");
}

export function addSuppression(index, kind, value, label) {
  const map = index.suppressed[kind];
  if (map && value && !map.has(value)) map.set(value, label || value);
}

/**
 * Check one candidate. Returns {status: 'new'|'duplicate'|'suppressed', matches, warnings}.
 * Suppression wins over duplicate so rejected leads are reported as suppressed.
 */
export function checkCandidate(index, candidate) {
  const name = normalizeName(candidate.name);
  const compact = compactName(candidate.name);
  const domain = normalizeDomain(candidate.domain || candidate.website);
  const linkedin = normalizeLinkedIn(candidate.linkedin || candidate.linkedin_url);
  const dms = candidate.decisionMakers || [];
  const emails = (candidate.emails || []).map((e) => normalizeEmail(typeof e === "string" ? e : e.email));

  const suppressedMatches = [];
  const sName = index.suppressed.name;
  if (name && sName.has(name)) suppressedMatches.push({ field: "company name", value: sName.get(name) });
  else if (compact && [...sName.keys()].some((k) => k.replace(/ /g, "") === compact)) {
    suppressedMatches.push({ field: "company name", value: candidate.name });
  }
  if (domain && index.suppressed.domain.has(domain)) suppressedMatches.push({ field: "domain", value: domain });
  if (linkedin && index.suppressed.linkedin.has(linkedin)) suppressedMatches.push({ field: "linkedin", value: linkedin });
  for (const e of emails) if (index.suppressed.email.has(e)) suppressedMatches.push({ field: "email", value: e });
  // Suppressed email domains are enforced via the contact's own domain, not by agency name.
  if (suppressedMatches.length) return { status: "suppressed", matches: suppressedMatches, warnings: [] };

  const matches = [];
  if (name && index.names.has(name)) matches.push({ field: "company name", value: candidate.name, source: index.names.get(name) });
  else if (compact && index.compact.has(compact)) matches.push({ field: "company name", value: candidate.name, source: index.compact.get(compact) });
  if (domain && index.domains.has(domain)) matches.push({ field: "domain", value: domain, source: index.domains.get(domain) });
  if (linkedin && index.linkedins.has(linkedin)) matches.push({ field: "linkedin", value: linkedin, source: index.linkedins.get(linkedin) });
  for (const dm of dms) {
    const li = normalizeLinkedIn(dm.linkedin_url || dm.linkedin);
    if (li && index.linkedins.has(li)) matches.push({ field: "decision-maker linkedin", value: li, source: index.linkedins.get(li) });
  }
  for (const e of emails) if (e && index.emails.has(e)) matches.push({ field: "email", value: e, source: index.emails.get(e) });

  const warnings = [];
  if (!matches.length) {
    for (const dm of dms) {
      const key = normalizeName(dm.full_name || dm.name);
      if (key && index.people.has(key)) warnings.push(`Decision-maker name "${dm.full_name || dm.name}" already appears on another record.`);
    }
  }
  return { status: matches.length ? "duplicate" : "new", matches, warnings };
}

/** Load everything we must compare against: leads, contacts, suppression list and legacy research_records. */
export async function loadIndex(db) {
  const index = emptyIndex();
  const [agencies, dms, emails, suppressions, legacy] = await Promise.all([
    db.prepare("SELECT name, domain, linkedin_url FROM agencies").all(),
    db.prepare("SELECT full_name, linkedin_url FROM decision_makers").all(),
    db.prepare("SELECT email FROM contact_emails").all(),
    db.prepare("SELECT kind, value, label FROM suppressed_entities").all(),
    db.prepare("SELECT agency_name FROM research_records").all(),
  ]);
  for (const a of agencies.results || []) addAgency(index, { name: a.name, domain: a.domain, linkedin: a.linkedin_url });
  for (const d of dms.results || []) addAgency(index, { name: "", decisionMakers: [d] }, "contact");
  for (const e of emails.results || []) addAgency(index, { name: "", emails: [e.email] }, "contact");
  for (const r of legacy.results || []) addAgency(index, { name: r.agency_name }, "legacy research record");
  for (const s of suppressions.results || []) addSuppression(index, s.kind, s.value, s.label);
  return index;
}
