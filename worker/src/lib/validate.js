// Sanitises the agent's structured output and ENFORCES evidence rules in code:
//  - claims without a source URL are downgraded or dropped
//  - RFP "Confirmed" classes require buyer-side evidence
//  - guessed emails / free-mail addresses are rejected
// The model can propose; it cannot make an unsupported claim reach the database.
import {
  BUYER_SIDE_SOURCE_TYPES, CAPABILITIES, COLLAB_CLASSES, RFP_CLASSES, RFP_QUALIFIED, SIZE_LABELS, positionRank,
} from "./constants.js";
import { normalizeCountry, normalizeDomain, normalizeEmail, normalizeLinkedIn, normalizeName } from "./normalize.js";

export const LIMITS = { agencies: 25, projects: 10, decisionMakers: 5, emails: 5, rfps: 10, collaboration: 10, sources: 30 };

const str = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

export function cleanUrl(v) {
  const s = str(v, 600);
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch { return ""; }
}

function sizeFromCount(n) {
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n === 1) return "Solo";
  if (n <= 10) return "2-10";
  if (n <= 50) return "11-50";
  if (n <= 200) return "51-200";
  if (n <= 500) return "201-500";
  return "500+";
}

function cleanCapabilities(input, warnings) {
  const out = {};
  const entries = Array.isArray(input) ? input : [];
  for (const raw of entries.slice(0, 40)) {
    const key = str(raw?.capability, 40).toLowerCase();
    if (!CAPABILITIES.includes(key)) continue;
    const source = cleanUrl(raw.source_url);
    let status = ["Verified", "Mentioned", "Not Found"].includes(raw.status) ? raw.status : "Not Found";
    if (status !== "Not Found" && !source) {
      warnings.push(`Capability "${key}" had no source URL and was set to Not Found.`);
      status = "Not Found";
    }
    if (status === "Verified" && !str(raw.note, 500)) {
      warnings.push(`Capability "${key}" had no evidence note; downgraded to Mentioned.`);
      status = "Mentioned";
    }
    const prev = out[key];
    const rank = { Verified: 2, Mentioned: 1, "Not Found": 0 };
    if (!prev || rank[status] > rank[prev.status]) out[key] = { status, source_url: source || null, note: str(raw.note, 500) || null };
  }
  return out;
}

function cleanRfp(raw, warnings) {
  const rfp_name = str(raw?.rfp_name, 300);
  if (!rfp_name) return null;
  let classification = RFP_CLASSES.includes(raw.classification) ? raw.classification : "Unverified";
  const awardUrl = cleanUrl(raw.award_source_url);
  const rfpUrl = cleanUrl(raw.rfp_source_url);
  const sourceType = str(raw.award_source_type, 40);
  let downgrade = null;
  if (RFP_QUALIFIED.includes(classification)) {
    if (!awardUrl) downgrade = "No award/contract source URL";
    else if (!BUYER_SIDE_SOURCE_TYPES.includes(sourceType)) downgrade = `Award source type "${sourceType || "unspecified"}" is not buyer-side evidence`;
    if (downgrade) { warnings.push(`RFP "${rfp_name}" downgraded to Unverified: ${downgrade}.`); classification = "Unverified"; }
  } else if (classification !== "Unverified" && !(awardUrl || rfpUrl)) {
    downgrade = "No source URL";
    classification = "Unverified";
  }
  return {
    buyer: str(raw.buyer, 200) || null, rfp_name, rfp_source_url: rfpUrl || null,
    award_source_url: awardUrl || null, award_source_type: sourceType || null,
    winning_agency: str(raw.winning_agency, 200) || null, award_date: str(raw.award_date, 40) || null,
    // Contract value only when a documented award source exists.
    contract_value: awardUrl ? str(raw.contract_value, 80) || null : null,
    technologies: str(raw.technologies, 300) || null, classification,
    evidence_note: str(raw.evidence_note, 600) || null, downgrade_reason: downgrade,
  };
}

/** Returns {agency} or {error}. `now` only used for default dates. */
export function cleanAgency(raw, { targetCountries = [] } = {}) {
  const warnings = [];
  const name = str(raw?.name, 200);
  const website = cleanUrl(raw?.website);
  const domain = normalizeDomain(website);
  if (!name) return { error: "Missing agency name" };
  if (!website || !domain) return { error: "Missing or invalid official website", name };
  const country = normalizeCountry(str(raw.country, 80));
  if (!country) return { error: "Missing country", name, domain };
  if (targetCountries.length && !targetCountries.map(normalizeCountry).includes(country)) {
    return { error: `Outside target market (${country})`, name, domain };
  }

  const sources = [];
  const seen = new Set();
  for (const s of arr(raw.sources, LIMITS.sources)) {
    const url = cleanUrl(typeof s === "string" ? s : s?.url);
    if (url && !seen.has(url)) { seen.add(url); sources.push({ url, title: str(typeof s === "string" ? "" : s?.title, 200) || null }); }
  }
  const capabilities = cleanCapabilities(raw.capabilities, warnings);
  for (const c of Object.values(capabilities)) if (c.source_url && !seen.has(c.source_url)) { seen.add(c.source_url); sources.push({ url: c.source_url, title: null }); }
  if (!sources.length) return { error: "No source URLs supplied", name, domain };

  const employeeCount = Number.isFinite(Number(raw.employee_count)) && Number(raw.employee_count) > 0 ? Math.round(Number(raw.employee_count)) : null;
  const sizeLabel = SIZE_LABELS.includes(raw.size_label) ? raw.size_label : sizeFromCount(employeeCount);

  const projects = arr(raw.projects, LIMITS.projects).map((p) => {
    const project_name = str(p?.project_name, 200);
    if (!project_name) return null;
    const live = cleanUrl(p.live_url), cs = cleanUrl(p.case_study_url);
    if (!live && !cs) { warnings.push(`Project "${project_name}" has no live or case-study URL and was dropped.`); return null; }
    const techs = arr(p.technologies, 15).map((t) => str(t, 60)).filter(Boolean);
    return {
      project_name, live_url: live || null, case_study_url: cs || null, description: str(p.description, 600) || null,
      technologies: techs, technologies_verified: Boolean(p.technologies_verified) && Boolean(cs || str(p.involvement_evidence, 10)) ? 1 : 0,
      involvement_evidence: str(p.involvement_evidence, 500) || null, relevance: str(p.relevance, 400) || null,
      source_url: cleanUrl(p.source_url) || cs || live,
    };
  }).filter(Boolean);

  const decisionMakers = arr(raw.decision_makers, LIMITS.decisionMakers).map((d) => {
    const full_name = str(d?.full_name, 120);
    if (!full_name) return null;
    const evidence = cleanUrl(d.evidence_url);
    if (!evidence) { warnings.push(`Decision maker "${full_name}" had no employment evidence URL and was dropped.`); return null; }
    const position = str(d.position, 120) || null;
    return {
      full_name, normalized_name: normalizeName(full_name), position, priority_rank: positionRank(position),
      linkedin_url: normalizeLinkedIn(d.linkedin_url) ? cleanUrl(d.linkedin_url) : null,
      profile_url: cleanUrl(d.profile_url) || null, evidence_url: evidence, evidence_note: str(d.evidence_note, 300) || null,
      employment_checked_at: str(d.employment_checked_at, 40) || null,
    };
  }).filter(Boolean).sort((a, b) => a.priority_rank - b.priority_rank);

  const emails = [];
  for (const e of arr(raw.emails, LIMITS.emails)) {
    const email = normalizeEmail(e?.email);
    if (!email) continue;
    if (e.guessed === true || e.inferred === true) { warnings.push(`Email ${email} was marked guessed/inferred and was rejected.`); continue; }
    const source = cleanUrl(e.source_url);
    if (!source) { warnings.push(`Email ${email} had no source URL and was rejected.`); continue; }
    if (emails.some((x) => x.email === email)) continue;
    emails.push({ email, contact_person: str(e.contact_person, 120) || null, source_url: source, discovered_at: str(e.discovered_at, 40) || null });
  }

  const rfps = arr(raw.rfps, LIMITS.rfps).map((r) => cleanRfp(r, warnings)).filter(Boolean);

  const collaboration = arr(raw.collaboration, LIMITS.collaboration).map((c) => {
    const classification = COLLAB_CLASSES.includes(c?.classification) ? c.classification : null;
    const source = cleanUrl(c?.source_url);
    if (!classification || classification === "No Public Evidence") return null;
    if (!source) { warnings.push(`Collaboration claim "${classification}" had no source URL and was dropped.`); return null; }
    return { classification, summary: str(c.summary, 500) || null, source_url: source };
  }).filter(Boolean);

  return {
    warnings,
    agency: {
      name, website, domain, country,
      state: str(raw.state, 60) || null, city: str(raw.city, 80) || null,
      linkedin_url: normalizeLinkedIn(raw.linkedin_url) ? cleanUrl(raw.linkedin_url) : null,
      size_label: sizeLabel, employee_count: employeeCount,
      description: str(raw.description, 1000) || null,
      services: arr(raw.services, 20).map((s) => str(s, 80)).filter(Boolean),
      capabilities, projects, decisionMakers, emails, rfps, collaboration, sources,
    },
  };
}
