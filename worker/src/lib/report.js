// Builds the daily research report (Markdown) from what was actually stored. Nothing is invented:
// every lead lists its stored source URLs; gaps are reported as gaps.
import { EMAIL_VERIFIED, MAX_NEW_PER_RUN, RFP_QUALIFIED } from "./constants.js";

export async function computeRunStats(db, runId) {
  const rows = await db.prepare("SELECT outcome, COUNT(*) AS n FROM run_candidates WHERE run_id = ? GROUP BY outcome").bind(runId).all();
  const by = Object.fromEntries((rows.results || []).map((r) => [r.outcome, Number(r.n)]));
  const agencies = (await db.prepare("SELECT * FROM agencies WHERE source_run_id = ? ORDER BY fit_score DESC").bind(runId).all()).results || [];
  const verifiedEmails = agencies.filter((a) => EMAIL_VERIFIED.includes(a.email_status)).length;
  return {
    discovered: Object.values(by).reduce((a, b) => a + b, 0),
    saved: agencies.length,
    duplicates: by.duplicate || 0, suppressed: by.suppressed || 0, rejected: by.rejected || 0,
    disqualified: by.disqualified || 0, capped: by.capped || 0,
    highFit: agencies.filter((a) => a.fit === "High Fit").length,
    mediumFit: agencies.filter((a) => a.fit === "Medium Fit").length,
    rfpQualified: agencies.filter((a) => RFP_QUALIFIED.includes(a.rfp_status)).length,
    confirmedCollaboration: agencies.filter((a) => a.collaboration_status === "Confirmed External Collaboration").length,
    verifiedEmails, unverifiedContacts: agencies.length - verifiedEmails,
  };
}

export async function buildReport(db, run, stats, notes = {}) {
  const agencies = (await db.prepare("SELECT * FROM agencies WHERE source_run_id = ? ORDER BY fit_score DESC").bind(run.id).all()).results || [];
  const rejected = (await db.prepare("SELECT name, domain, outcome, reason FROM run_candidates WHERE run_id = ? AND outcome != 'saved' ORDER BY created_at").bind(run.id).all()).results || [];
  const lines = [];
  const date = new Date().toISOString().slice(0, 10);
  lines.push(`# Agency Research Report - ${date}`, "", `Run \`${run.id}\` (${run.trigger}). Research only - no company or contact was approached.`, "");
  lines.push("## Summary", "",
    `- Agencies discovered (candidates processed): **${stats.discovered}**`,
    `- New qualified leads saved: **${stats.saved}** (cap ${MAX_NEW_PER_RUN}/day)`,
    `- Duplicate leads rejected: **${stats.duplicates}**; suppressed: **${stats.suppressed}**`,
    `- Rejected for missing evidence / out of market: **${stats.rejected}**; disqualified: **${stats.disqualified}**; over cap: **${stats.capped}**`,
    `- High-fit prospects: **${stats.highFit}**; medium-fit: **${stats.mediumFit}**`,
    `- RFP-qualified agencies (buyer-side evidence): **${stats.rfpQualified}**`,
    `- Confirmed external-collaboration signals: **${stats.confirmedCollaboration}**`,
    `- Verified business emails (officially published / provider verified): **${stats.verifiedEmails}**`, "");
  lines.push("## New qualified leads", "");
  if (!agencies.length) lines.push("_No new qualified agencies met the evidence threshold in this run. Fewer leads are preferred over unsupported ones._", "");
  for (const a of agencies) {
    const sources = (await db.prepare("SELECT url FROM research_sources WHERE agency_id = ? ORDER BY retrieved_at LIMIT 12").bind(a.id).all()).results || [];
    lines.push(`### ${a.name} - ${a.fit} (${a.fit_score}/100)`, "",
      `- Website: ${a.website}`, `- Location: ${[a.city, a.state, a.country].filter(Boolean).join(", ") || "not stated"}`,
      `- WordPress: ${a.wordpress_status}${a.wordpress_source_url ? ` ([source](${a.wordpress_source_url}))` : ""}; Elementor: ${a.elementor_status}${a.elementor_source_url ? ` ([source](${a.elementor_source_url}))` : ""}; WooCommerce: ${a.woocommerce_status}`,
      `- Decision maker: ${a.primary_contact_name ? `${a.primary_contact_name}, ${a.primary_contact_position || "position not stated"}` : "not identified"}`,
      `- Email: ${a.primary_email ? `${a.primary_email} (${a.email_status})` : "none published/found"}`,
      `- Collaboration evidence: ${a.collaboration_status}; RFP: ${a.rfp_status}`,
      `- Why: ${a.fit_explanation}`,
      `- Evidence links: ${sources.map((s) => s.url).join(" | ") || "none"}`, "");
  }
  if (rejected.length) {
    lines.push("## Rejected, duplicate and suppressed candidates", "");
    for (const r of rejected) lines.push(`- ${r.name || "(unnamed)"} ${r.domain ? `(${r.domain})` : ""} - ${r.outcome}: ${r.reason || "n/a"}`);
    lines.push("");
  }
  const unverified = agencies.filter((a) => !EMAIL_VERIFIED.includes(a.email_status) || !a.primary_contact_name);
  lines.push("## Unverified details", "");
  if (!unverified.length) lines.push("_All saved leads have a decision maker and a verified business email._");
  for (const a of unverified) lines.push(`- ${a.name}: ${!a.primary_contact_name ? "no decision maker identified; " : ""}email status = ${a.email_status}`);
  lines.push("", "## Research limitations", "");
  const lim = [...(notes.limitations || []), "Email checks are syntax, official-source and DNS MX only; no mailbox was contacted, so Catch-all/Provider Verified are not determined.", "LinkedIn is not scraped; only publicly reachable profile URLs supplied with evidence are stored."];
  for (const l of lim) lines.push(`- ${String(l).slice(0, 400)}`);
  lines.push("", "## Next research opportunities", "");
  const next = notes.next_opportunities?.length ? notes.next_opportunities : ["Continue USA discovery; revisit leads marked Needs Review to find a decision maker and published email."];
  for (const n of next) lines.push(`- ${String(n).slice(0, 400)}`);
  return lines.join("\n") + "\n";
}
