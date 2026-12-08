import { EMAIL_VERIFIED, RFP_QUALIFIED } from "./constants.js";
import { toCsv } from "./csv.js";

const SORTABLE = {
  name: "name COLLATE NOCASE", fit: "fit_score", updated: "updated_at", researched: "last_researched_at",
  country: "country", state: "state", rfp: "rfp_status", email: "email_status", status: "research_status", created: "created_at",
};
const marks = (list) => list.map(() => "?").join(",");

export async function dashboardStats(db) {
  const a = await db.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN created_at >= datetime('now','-7 days') THEN 1 ELSE 0 END) AS new_leads,
    SUM(CASE WHEN research_status = 'Verified' THEN 1 ELSE 0 END) AS verified_leads,
    SUM(CASE WHEN fit = 'High Fit' THEN 1 ELSE 0 END) AS high_fit,
    SUM(CASE WHEN fit = 'Medium Fit' THEN 1 ELSE 0 END) AS medium_fit,
    SUM(CASE WHEN rfp_status IN (${marks(RFP_QUALIFIED)}) THEN 1 ELSE 0 END) AS rfp_qualified,
    SUM(CASE WHEN collaboration_status = 'Confirmed External Collaboration' THEN 1 ELSE 0 END) AS collab_confirmed,
    SUM(CASE WHEN email_status IN (${marks(EMAIL_VERIFIED)}) THEN 1 ELSE 0 END) AS verified_emails
    FROM agencies WHERE research_status != 'Rejected'`).bind(...RFP_QUALIFIED, ...EMAIL_VERIFIED).first();
  const c = await db.prepare(`SELECT SUM(CASE WHEN outcome = 'duplicate' THEN 1 ELSE 0 END) AS duplicates,
    SUM(CASE WHEN outcome = 'suppressed' THEN 1 ELSE 0 END) AS suppressed FROM run_candidates`).first();
  const s = await db.prepare("SELECT COUNT(*) AS n FROM suppressed_entities").first();
  const last = await db.prepare("SELECT id, trigger, status, requested_at, started_at, finished_at, error, stats_json FROM research_runs ORDER BY requested_at DESC LIMIT 1").first();
  const total = Number(a.total || 0);
  const verifiedEmails = Number(a.verified_emails || 0);
  return {
    totalAgencies: total, newLeads: Number(a.new_leads || 0), verifiedLeads: Number(a.verified_leads || 0),
    highFit: Number(a.high_fit || 0), mediumFit: Number(a.medium_fit || 0), rfpQualified: Number(a.rfp_qualified || 0),
    confirmedCollaboration: Number(a.collab_confirmed || 0), verifiedEmails, unverifiedContacts: total - verifiedEmails,
    duplicatesRejected: Number(c?.duplicates || 0), suppressedRejected: Number(c?.suppressed || 0), suppressionListSize: Number(s?.n || 0),
    lastRun: last ? { ...last, stats: last.stats_json ? JSON.parse(last.stats_json) : null, stats_json: undefined } : null,
  };
}

export function buildAgencyQuery(params) {
  const where = ["research_status != 'Rejected'"];
  const binds = [];
  const eq = (col, v) => { if (v) { where.push(`${col} = ?`); binds.push(v); } };
  const q = (params.get("q") || "").trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    where.push(`(name LIKE ? OR domain LIKE ? OR description LIKE ? OR primary_contact_name LIKE ? OR primary_email LIKE ?)`);
    binds.push(like, like, like, like, like);
  }
  eq("country", params.get("country"));
  const loc = (params.get("location") || "").trim().slice(0, 60);
  if (loc) { where.push("(state LIKE ? OR city LIKE ?)"); binds.push(`%${loc}%`, `%${loc}%`); }
  eq("size_label", params.get("size"));
  eq("wordpress_status", params.get("wordpress"));
  eq("elementor_status", params.get("elementor"));
  eq("woocommerce_status", params.get("woocommerce"));
  eq("rfp_status", params.get("rfp"));
  eq("collaboration_status", params.get("collaboration"));
  eq("email_status", params.get("email"));
  eq("fit", params.get("fit"));
  eq("research_status", params.get("status"));
  const from = params.get("from"), to = params.get("to");
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || "")) { where.push("date(last_researched_at) >= ?"); binds.push(from); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || "")) { where.push("date(last_researched_at) <= ?"); binds.push(to); }
  const sortCol = SORTABLE[params.get("sort")] || SORTABLE.fit;
  const dir = params.get("dir") === "asc" ? "ASC" : "DESC";
  return { where: where.join(" AND "), binds, order: `${sortCol} ${dir}, id` };
}

const LIST_COLUMNS = `id, name, website, domain, country, state, city, size_label, primary_contact_name, primary_contact_position,
  wordpress_status, wordpress_source_url, elementor_status, elementor_source_url, woocommerce_status, collaboration_status, rfp_status,
  primary_email, email_status, fit, fit_score, research_status, last_researched_at, updated_at`;

export async function listAgencies(db, params) {
  const { where, binds, order } = buildAgencyQuery(params);
  const limit = Math.min(100, Math.max(1, Number(params.get("limit")) || 25));
  const page = Math.max(1, Number(params.get("page")) || 1);
  const total = await db.prepare(`SELECT COUNT(*) AS n FROM agencies WHERE ${where}`).bind(...binds).first();
  const rows = await db.prepare(`SELECT ${LIST_COLUMNS} FROM agencies WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...binds, limit, (page - 1) * limit).all();
  return { agencies: rows.results || [], total: Number(total?.n || 0), page, limit };
}

export const CSV_COLUMNS = [
  { label: "Company", key: "name" },
  { label: "Location", value: (r) => [r.city, r.state, r.country].filter(Boolean).join(", ") },
  { label: "Website", key: "website" },
  { label: "Decision Maker", key: "primary_contact_name" },
  { label: "Position", key: "primary_contact_position" },
  { label: "WordPress Evidence", value: (r) => `${r.wordpress_status}${r.wordpress_source_url ? ` (${r.wordpress_source_url})` : ""}` },
  { label: "Elementor Evidence", value: (r) => `${r.elementor_status}${r.elementor_source_url ? ` (${r.elementor_source_url})` : ""}` },
  { label: "WooCommerce Evidence", key: "woocommerce_status" },
  { label: "Collaboration Evidence", key: "collaboration_status" },
  { label: "RFP Status", key: "rfp_status" },
  { label: "Email", key: "primary_email" },
  { label: "Email Verification", key: "email_status" },
  { label: "Partnership Fit", key: "fit" },
  { label: "Fit Score", key: "fit_score" },
  { label: "Agency Size", key: "size_label" },
  { label: "Research Status", key: "research_status" },
  { label: "Last Updated", key: "updated_at" },
];

export async function exportAgenciesCsv(db, params) {
  const { where, binds, order } = buildAgencyQuery(params);
  const rows = await db.prepare(`SELECT ${LIST_COLUMNS} FROM agencies WHERE ${where} ORDER BY ${order} LIMIT 5000`).bind(...binds).all();
  return toCsv(CSV_COLUMNS, rows.results || []);
}

export async function agencyDetail(db, id) {
  const agency = await db.prepare("SELECT * FROM agencies WHERE id = ?").bind(id).first();
  if (!agency) return null;
  const all = async (sql) => (await db.prepare(sql).bind(id).all()).results || [];
  const emails = await all("SELECT * FROM contact_emails WHERE agency_id = ? ORDER BY created_at");
  const history = [];
  for (const e of emails) {
    const rows = (await db.prepare("SELECT status, provider, detail, checked_at FROM email_verification_history WHERE email_id = ? ORDER BY checked_at, rowid").bind(e.id).all()).results || [];
    history.push(...rows.map((h) => ({ ...h, email: e.email })));
  }
  return {
    agency: { ...agency, services: JSON.parse(agency.services_json || "[]"), services_json: undefined },
    capabilities: await all("SELECT capability, status, source_url, note, checked_at FROM agency_capabilities WHERE agency_id = ? ORDER BY capability"),
    projects: (await all("SELECT * FROM agency_projects WHERE agency_id = ? ORDER BY created_at")).map((p) => ({ ...p, technologies: JSON.parse(p.technologies_json || "[]") })),
    decisionMakers: await all("SELECT * FROM decision_makers WHERE agency_id = ? ORDER BY priority_rank, created_at"),
    emails, verificationHistory: history,
    rfpRecords: await all("SELECT * FROM rfp_records WHERE agency_id = ? ORDER BY created_at"),
    collaboration: await all("SELECT * FROM collaboration_evidence WHERE agency_id = ? ORDER BY created_at"),
    sources: await all("SELECT url, title, retrieved_at FROM research_sources WHERE agency_id = ? ORDER BY retrieved_at"),
  };
}
