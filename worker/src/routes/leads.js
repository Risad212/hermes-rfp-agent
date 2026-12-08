// Lead-research API. `handleLeadsApi` requires an authenticated browser session (checked by the caller).
// `handleLeadsInternal` requires the runner bearer token (checked by the caller).
import { RESEARCH_STATUSES, MAX_NEW_PER_RUN } from "../lib/constants.js";
import { audit } from "../lib/audit.js";
import { dispatchWorkflow } from "../lib/github.js";
import { ingestPayload } from "../lib/ingest.js";
import { normalizeDomain, normalizeEmail, normalizeLinkedIn, normalizeName } from "../lib/normalize.js";
import { agencyDetail, dashboardStats, exportAgenciesCsv, listAgencies } from "../lib/queries.js";
import { buildReport, computeRunStats } from "../lib/report.js";
import { claimRun, createRun, finishRun, getRun, touchRun } from "../lib/runs.js";

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
});
const ID = /^[0-9a-f-]{36}$/i;

async function body(request, max = 400000) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > max) throw new Error("Request body is too large");
  return request.json();
}

function suppressionRows(entries, source, reason) {
  const rows = [];
  for (const e of (Array.isArray(entries) ? entries : []).slice(0, 500)) {
    const label = String(e.name || e.domain || e.email || e.linkedin_url || "").slice(0, 200);
    if (e.name && normalizeName(e.name)) rows.push({ kind: "name", value: normalizeName(e.name), label });
    if (e.domain && normalizeDomain(e.domain)) rows.push({ kind: "domain", value: normalizeDomain(e.domain), label });
    if (e.email && normalizeEmail(e.email).includes("@")) rows.push({ kind: "email", value: normalizeEmail(e.email), label });
    if (e.linkedin_url && normalizeLinkedIn(e.linkedin_url)) rows.push({ kind: "linkedin", value: normalizeLinkedIn(e.linkedin_url), label });
  }
  return rows.map((r) => ({ ...r, source, reason: String(reason || "").slice(0, 300) || null }));
}

async function addSuppressions(db, rows) {
  let added = 0;
  for (const r of rows) {
    const res = await db.prepare("INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES (?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), r.kind, r.value, r.label, r.reason, r.source).run();
    added += res.meta?.changes || 0;
  }
  return added;
}

export async function handleLeadsApi(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const db = env.DB;
  const params = url.searchParams;

  if (path === "/api/dashboard" && method === "GET") return json(await dashboardStats(db));

  if (path === "/api/agencies" && method === "GET") return json(await listAgencies(db, params));

  if (path === "/api/export/agencies.csv" && method === "GET") {
    const csv = await exportAgenciesCsv(db, params);
    await audit(db, "owner", "export.csv", "agencies", null, { filters: Object.fromEntries(params) });
    return new Response(csv, { headers: {
      "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
      "content-disposition": `attachment; filename="agency-leads-${new Date().toISOString().slice(0, 10)}.csv"`,
    } });
  }

  const agencyMatch = path.match(/^\/api\/agencies\/([0-9a-f-]{36})$/i);
  if (agencyMatch) {
    const id = agencyMatch[1];
    if (method === "GET") {
      const detail = await agencyDetail(db, id);
      return detail ? json(detail) : json({ error: "Agency not found" }, 404);
    }
    if (method === "PATCH") {
      let b; try { b = await body(request, 20000); } catch { return json({ error: "Invalid request body" }, 400); }
      const agency = await db.prepare("SELECT id, name, domain FROM agencies WHERE id = ?").bind(id).first();
      if (!agency) return json({ error: "Agency not found" }, 404);
      const sets = [], binds = [];
      if (b.research_status !== undefined) {
        if (!RESEARCH_STATUSES.includes(b.research_status)) return json({ error: "Invalid research_status" }, 400);
        sets.push("research_status = ?"); binds.push(b.research_status);
      }
      if (b.notes !== undefined) { sets.push("notes = ?"); binds.push(String(b.notes).slice(0, 4000)); }
      if (!sets.length) return json({ error: "Nothing to update" }, 400);
      await db.prepare(`UPDATE agencies SET ${sets.join(", ")}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(...binds, id).run();
      if (b.research_status === "Rejected") {
        await addSuppressions(db, suppressionRows([{ name: agency.name, domain: agency.domain }], "rejected", "Rejected by owner"));
      }
      await audit(db, "owner", "agency.updated", "agency", id, { research_status: b.research_status });
      return json({ ok: true });
    }
  }

  if (path === "/api/runs" && method === "GET") {
    const rows = await db.prepare("SELECT id, trigger, status, requested_at, started_at, finished_at, error, stats_json FROM research_runs ORDER BY requested_at DESC LIMIT 30").all();
    return json({ runs: (rows.results || []).map((r) => ({ ...r, stats: r.stats_json ? JSON.parse(r.stats_json) : null, stats_json: undefined })) });
  }
  if (path === "/api/runs" && method === "POST") {
    const created = await createRun(db, { trigger: "manual" });
    if (created.conflict) return json({ error: "A research run is already queued or running.", active: created.active }, 409);
    const dispatch = await dispatchWorkflow(env, env.GH_RESEARCH_WORKFLOW_FILE || "daily-research.yml");
    return json({
      ok: true, runId: created.run.id, dispatch,
      notice: dispatch.dispatched ? "Research run queued and GitHub runner started."
        : "Research run queued. The hourly runner will pick it up, or start 'Daily agency research' manually in GitHub Actions.",
    }, 202);
  }
  const runMatch = path.match(/^\/api\/runs\/([0-9a-f-]{36})$/i);
  if (runMatch && method === "GET") {
    const run = await getRun(db, runMatch[1]);
    if (!run) return json({ error: "Run not found" }, 404);
    const cands = await db.prepare("SELECT name, domain, outcome, reason, matched_on FROM run_candidates WHERE run_id = ? ORDER BY created_at").bind(run.id).all();
    return json({ run: { ...run, stats: run.stats_json ? JSON.parse(run.stats_json) : null, stats_json: undefined }, candidates: cands.results || [] });
  }

  if (path === "/api/suppressions" && method === "GET") {
    const rows = await db.prepare("SELECT id, kind, value, label, reason, source, created_at FROM suppressed_entities ORDER BY created_at DESC, label LIMIT 1000").all();
    return json({ suppressions: rows.results || [] });
  }
  if (path === "/api/suppressions" && method === "POST") {
    let b; try { b = await body(request, 100000); } catch { return json({ error: "Invalid request body" }, 400); }
    const source = b.source === "import" ? "import" : "manual";
    const rows = suppressionRows(b.entries, source, b.reason);
    if (!rows.length) return json({ error: "No valid entries supplied" }, 400);
    const added = await addSuppressions(db, rows);
    await audit(db, "owner", "suppression.added", "suppression", null, { added, source });
    return json({ ok: true, added, ignoredDuplicates: rows.length - added }, 201);
  }
  const supMatch = path.match(/^\/api\/suppressions\/([^/]+)$/);
  if (supMatch && method === "DELETE") {
    const row = await db.prepare("SELECT id, source FROM suppressed_entities WHERE id = ?").bind(supMatch[1]).first();
    if (!row) return json({ error: "Not found" }, 404);
    if (row.source === "seed") return json({ error: "The permanent seed suppression list cannot be removed." }, 403);
    await db.prepare("DELETE FROM suppressed_entities WHERE id = ?").bind(row.id).run();
    await audit(db, "owner", "suppression.removed", "suppression", row.id);
    return json({ ok: true });
  }
  return null;
}

export async function handleLeadsInternal(request, env, url) {
  const path = url.pathname;
  const db = env.DB;
  if (request.method !== "POST") return null;

  if (path === "/internal/runs/claim") {
    let b = {}; try { b = await body(request, 2000); } catch { /* empty body ok */ }
    const mode = b.mode === "scheduled" ? "scheduled" : "poll";
    const claimed = await claimRun(db, { mode });
    if (!claimed.run) return json({ run: null, reason: claimed.reason });
    const names = (await db.prepare("SELECT label FROM suppressed_entities WHERE kind = 'name' AND label IS NOT NULL").all()).results || [];
    const domains = (await db.prepare("SELECT domain FROM agencies ORDER BY created_at DESC LIMIT 2000").all()).results || [];
    return json({
      run: claimed.run,
      context: {
        date: new Date().toISOString().slice(0, 10),
        maxNewLeads: MAX_NEW_PER_RUN,
        targetCountries: String(env.TARGET_COUNTRIES ?? "United States").split(",").map((s) => s.trim()).filter(Boolean),
        suppressedNames: names.map((n) => n.label),
        knownDomains: domains.map((d) => d.domain),
      },
    });
  }

  const m = path.match(/^\/internal\/runs\/([0-9a-f-]{36})\/(ingest|finish)$/i);
  if (!m) return null;
  const [, runId, action] = m;
  const run = await getRun(db, runId);
  if (!run) return json({ error: "Run not found" }, 404);
  let b; try { b = await body(request); } catch { return json({ error: "Invalid JSON" }, 400); }

  if (action === "ingest") {
    if (run.status !== "running") return json({ error: `Run is ${run.status}, not running` }, 409);
    const result = await ingestPayload(db, run, b, { env });
    await touchRun(db, runId);
    return json({ ok: true, discovered: result.discovered, saved: result.saved, duplicates: result.duplicates, suppressed: result.suppressed,
      rejected: result.rejected, disqualified: result.disqualified, capped: result.capped,
      outcomes: result.outcomes.map((o) => ({ name: o.name, outcome: o.outcome, reason: o.reason || null })) });
  }

  // finish
  if (run.status === "completed" || run.status === "failed") return json({ ok: true, duplicate: true });
  const status = b.status === "failed" ? "failed" : "completed";
  const notes = { limitations: Array.isArray(b.limitations) ? b.limitations.slice(0, 20) : [], next_opportunities: Array.isArray(b.next_opportunities) ? b.next_opportunities.slice(0, 20) : [] };
  const stats = await computeRunStats(db, runId);
  const report = await buildReport(db, run, stats, notes);
  const error = status === "failed" ? String(b.error || "Runner reported failure").slice(0, 2000) : null;
  await finishRun(db, runId, { status, error, stats, report, notes });
  if (status === "completed") {
    await db.prepare("UPDATE agent_state SET updated_at = CURRENT_TIMESTAMP, last_summary = ? WHERE id = 1")
      .bind(`Daily research: ${stats.saved} new lead(s), ${stats.duplicates + stats.suppressed} duplicate/suppressed.`).run();
  }
  return json({ ok: true, stats });
}
