// Qualification + persistence. Takes the agent's structured payload and decides what is saved.
// Pipeline: sanitise -> duplicate/suppression check -> email verification -> scoring -> top-N by score -> atomic save.
import { MAX_NEW_PER_RUN } from "./constants.js";
import { addAgency, addSuppression, checkCandidate, loadIndex } from "./dedupe.js";
import { verifyEmail } from "./email.js";
import { normalizeDomain, normalizeLinkedIn, normalizeName } from "./normalize.js";
import { scorePartnershipFit, summariseCollaboration, summariseContact, summariseRfp } from "./scoring.js";
import { cleanAgency, LIMITS } from "./validate.js";
import { audit, sqlNow } from "./audit.js";

const parseTargets = (env) => String(env?.TARGET_COUNTRIES ?? "United States").split(",").map((s) => s.trim()).filter(Boolean);
const id = () => crypto.randomUUID();

async function logCandidate(db, runId, c) {
  await db.prepare(`INSERT INTO run_candidates (id, run_id, name, domain, outcome, reason, matched_on, agency_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(id(), runId, (c.name || "").slice(0, 200) || null, c.domain || null, c.outcome,
    (c.reason || "").slice(0, 500) || null, c.matched_on || null, c.agency_id || null).run();
}

async function evaluate(raw, ctx) {
  const cleaned = cleanAgency(raw, { targetCountries: ctx.targets });
  if (cleaned.error) return { outcome: "rejected", name: cleaned.name || String(raw?.name || "").slice(0, 200), domain: cleaned.domain, reason: cleaned.error };
  const a = cleaned.agency;

  const dup = checkCandidate(ctx.index, { name: a.name, domain: a.domain, linkedin: a.linkedin_url, decisionMakers: a.decisionMakers, emails: a.emails });
  if (dup.status !== "new") {
    const m = dup.matches.map((x) => x.field).join(", ");
    return { outcome: dup.status, name: a.name, domain: a.domain, matched_on: m, reason: dup.matches.map((x) => `${x.field}: ${x.value}`).join("; ") };
  }
  // Claim the slot in the in-memory index immediately so duplicates inside one payload are caught.
  addAgency(ctx.index, { name: a.name, domain: a.domain, linkedin: a.linkedin_url, decisionMakers: a.decisionMakers, emails: a.emails }, "this run");

  const now = ctx.now;
  const emails = [];
  for (const e of a.emails) {
    const result = await verifyEmail(e.email, { sourceUrl: e.source_url, agencyDomain: a.domain, fetchImpl: ctx.fetchImpl, mx: ctx.mx });
    if (result.reject) { cleaned.warnings.push(`${e.email}: ${result.reject}`); continue; }
    emails.push({ ...e, domain: normalizeDomain(e.email.split("@")[1]), verification_status: result.status, verification_provider: result.provider, checks: result.checks, verified_at: now });
  }

  const collaborationStatus = summariseCollaboration(a.collaboration);
  const fit = scorePartnershipFit({ capabilities: a.capabilities, projects: a.projects, sizeLabel: a.size_label, collaborationStatus });
  const rfp = summariseRfp(a.rfps);
  const emailStatus = summariseContact(emails);
  return { outcome: fit.fit === "Disqualified" ? "disqualified" : "accepted", name: a.name, domain: a.domain, reason: fit.disqualifyReason, agency: a, emails, fit, rfp, collaborationStatus, emailStatus, warnings: cleaned.warnings };
}

function persistStatements(db, runId, ev, now) {
  const a = ev.agency;
  const agencyId = id();
  const cap = (k) => a.capabilities[k] || { status: "Not Found", source_url: null };
  const primary = a.decisionMakers[0] || null;
  const bestEmail = ev.emails.find((e) => e.verification_status === ev.emailStatus) || null;
  const hasVerifiedDm = primary && primary.evidence_url;
  const research_status = cap("wordpress").status === "Verified" && hasVerifiedDm ? "Verified" : "Needs Review";
  const s = [];
  s.push(db.prepare(`INSERT INTO agencies (id, name, normalized_name, domain, website, country, state, city, linkedin_url, linkedin_normalized,
      size_label, employee_count, description, services_json,
      wordpress_status, wordpress_source_url, elementor_status, elementor_source_url, woocommerce_status, woocommerce_source_url,
      collaboration_status, rfp_status, email_status, primary_contact_name, primary_contact_position, primary_email,
      fit, fit_score, fit_explanation, research_status, source_run_id, created_at, updated_at, last_researched_at)
    VALUES (?,?,?,?,?,?,?,?,?,?, ?,?,?,?, ?,?,?,?,?,?, ?,?,?,?,?,?, ?,?,?,?,?,?,?,?)`).bind(
    agencyId, a.name, normalizeName(a.name), a.domain, a.website, a.country, a.state, a.city, a.linkedin_url, normalizeLinkedIn(a.linkedin_url) || null,
    a.size_label, a.employee_count, a.description, JSON.stringify(a.services),
    cap("wordpress").status, cap("wordpress").source_url, cap("elementor").status, cap("elementor").source_url, cap("woocommerce").status, cap("woocommerce").source_url,
    ev.collaborationStatus, ev.rfp.status, ev.emailStatus, primary?.full_name || null, primary?.position || null, bestEmail?.email || null,
    ev.fit.fit, ev.fit.score, ev.fit.explanation, research_status, runId, now, now, now));
  for (const [k, c] of Object.entries(a.capabilities)) {
    s.push(db.prepare("INSERT INTO agency_capabilities (agency_id, capability, status, source_url, note, checked_at) VALUES (?,?,?,?,?,?)")
      .bind(agencyId, k, c.status, c.source_url, c.note, now));
  }
  for (const p of a.projects) {
    s.push(db.prepare(`INSERT INTO agency_projects (id, agency_id, project_name, live_url, case_study_url, description, technologies_json,
      technologies_verified, involvement_evidence, relevance, source_url) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id(), agencyId, p.project_name, p.live_url, p.case_study_url, p.description, JSON.stringify(p.technologies), p.technologies_verified, p.involvement_evidence, p.relevance, p.source_url));
  }
  const dmIds = new Map();
  for (const d of a.decisionMakers) {
    const dmId = id();
    dmIds.set(d.normalized_name, dmId);
    s.push(db.prepare(`INSERT INTO decision_makers (id, agency_id, full_name, normalized_name, position, priority_rank, linkedin_url, linkedin_normalized,
      profile_url, evidence_url, evidence_note, employment_checked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(dmId, agencyId, d.full_name, d.normalized_name, d.position, d.priority_rank, d.linkedin_url, normalizeLinkedIn(d.linkedin_url) || null, d.profile_url, d.evidence_url, d.evidence_note, d.employment_checked_at || now));
  }
  for (const e of ev.emails) {
    const emailId = id();
    s.push(db.prepare(`INSERT INTO contact_emails (id, agency_id, decision_maker_id, email, contact_person, domain, source_url, discovered_at,
      verified_at, verification_provider, verification_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(emailId, agencyId, dmIds.get(normalizeName(e.contact_person)) || null, e.email, e.contact_person, e.domain, e.source_url, e.discovered_at || now, e.verified_at, e.verification_provider, e.verification_status));
    for (const c of e.checks) {
      s.push(db.prepare("INSERT INTO email_verification_history (id, email_id, status, provider, detail, checked_at) VALUES (?,?,?,?,?,?)")
        .bind(id(), emailId, c.status, c.provider, c.detail, now));
    }
  }
  for (const r of a.rfps) {
    s.push(db.prepare(`INSERT INTO rfp_records (id, agency_id, buyer, rfp_name, rfp_source_url, award_source_url, award_source_type, winning_agency,
      award_date, contract_value, technologies, classification, evidence_note, downgrade_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id(), agencyId, r.buyer, r.rfp_name, r.rfp_source_url, r.award_source_url, r.award_source_type, r.winning_agency, r.award_date, r.contract_value, r.technologies, r.classification, r.evidence_note, r.downgrade_reason));
  }
  for (const c of a.collaboration) {
    s.push(db.prepare("INSERT INTO collaboration_evidence (id, agency_id, classification, summary, source_url) VALUES (?,?,?,?,?)")
      .bind(id(), agencyId, c.classification, c.summary, c.source_url));
  }
  for (const src of a.sources) {
    s.push(db.prepare("INSERT OR IGNORE INTO research_sources (id, agency_id, run_id, url, title, retrieved_at) VALUES (?,?,?,?,?,?)")
      .bind(id(), agencyId, runId, src.url, src.title, now));
  }
  return { agencyId, statements: s };
}

/**
 * @returns {{discovered:number, saved:Array, duplicates:number, suppressed:number, rejected:number, disqualified:number, capped:number, outcomes:Array}}
 */
export async function ingestPayload(db, run, payload, { env = {}, fetchImpl = fetch, now = sqlNow(), mx = true } = {}) {
  const raws = Array.isArray(payload?.agencies) ? payload.agencies.slice(0, LIMITS.agencies) : [];
  const ctx = { index: await loadIndex(db), targets: parseTargets(env), fetchImpl, now, mx };
  const result = { discovered: raws.length, saved: [], duplicates: 0, suppressed: 0, rejected: 0, disqualified: 0, capped: 0, outcomes: [] };

  const accepted = [];
  for (const raw of raws) {
    const ev = await evaluate(raw, ctx);
    if (ev.outcome === "accepted") { accepted.push(ev); continue; }
    result.outcomes.push(ev);
    await logCandidate(db, run.id, ev);
    if (ev.outcome === "disqualified") {
      // Remember it so it is not re-researched; removable from the suppression list.
      await db.prepare("INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES (?,?,?,?,?,'auto-disqualified')")
        .bind(id(), "domain", ev.domain, ev.name, ev.reason || "Disqualified").run();
      addSuppression(ctx.index, "domain", ev.domain, ev.name);
    }
    result[{ duplicate: "duplicates", suppressed: "suppressed", rejected: "rejected", disqualified: "disqualified" }[ev.outcome]]++;
  }

  const already = await db.prepare("SELECT COUNT(*) AS n FROM agencies WHERE source_run_id = ?").bind(run.id).first();
  const remaining = Math.max(0, MAX_NEW_PER_RUN - Number(already?.n || 0));
  accepted.sort((x, y) => y.fit.score - x.fit.score);
  for (const [i, ev] of accepted.entries()) {
    if (i >= remaining) {
      const c = { ...ev, outcome: "capped", reason: `Daily cap of ${MAX_NEW_PER_RUN} new leads reached` };
      result.outcomes.push(c); result.capped++;
      await logCandidate(db, run.id, c);
      continue;
    }
    const { agencyId, statements } = persistStatements(db, run.id, ev, ctx.now);
    try {
      await db.batch(statements);
    } catch (error) {
      const unique = /UNIQUE/i.test(String(error?.message || error));
      const c = unique
        ? { ...ev, outcome: "duplicate", reason: "Concurrent insert conflict (already saved)", matched_on: "domain" }
        : { ...ev, outcome: "rejected", reason: "Database error while saving; nothing was stored for this agency" };
      if (!unique) console.error("ingest persist failed", error);
      result.outcomes.push(c); unique ? result.duplicates++ : result.rejected++;
      await logCandidate(db, run.id, c);
      continue;
    }
    const saved = { id: agencyId, name: ev.name, domain: ev.domain, fit: ev.fit.fit, score: ev.fit.score, warnings: ev.warnings };
    result.saved.push(saved);
    result.outcomes.push({ ...ev, outcome: "saved", agency_id: agencyId });
    await logCandidate(db, run.id, { ...ev, outcome: "saved", agency_id: agencyId, reason: ev.fit.fit });
    await audit(db, "system", "agency.created", "agency", agencyId, { run_id: run.id, fit: ev.fit.fit, score: ev.fit.score });
  }
  return result;
}
