import test from "node:test";
import assert from "node:assert/strict";
import { createD1 } from "./helpers/d1.js";
import { agencyPayload, dohFetch } from "./helpers/fixtures.js";
import { claimRun, createRun, finishRun, recoverStaleRuns } from "../src/lib/runs.js";
import { ingestPayload } from "../src/lib/ingest.js";
import { buildReport, computeRunStats } from "../src/lib/report.js";
import { exportAgenciesCsv, dashboardStats, listAgencies } from "../src/lib/queries.js";
import { csvCell } from "../src/lib/csv.js";

const fetchImpl = dohFetch({});
const opts = { env: { TARGET_COUNTRIES: "United States" }, fetchImpl };
const enable = (db) => db.raw.exec("UPDATE agent_state SET enabled = 1");

// ---- scheduling / locking ----
test("only one run may be active; manual run while another is active => conflict", async () => {
  const db = createD1();
  const a = await createRun(db, { trigger: "manual" });
  assert.ok(a.run);
  const b = await createRun(db, { trigger: "manual" });
  assert.equal(b.conflict, true);
  await finishRun(db, a.run.id, { status: "completed", stats: {} });
  assert.ok((await createRun(db, { trigger: "manual" })).run, "lock released after finish");
});

test("scheduled run is idempotent per day and honours the ON/OFF switch", async () => {
  const db = createD1();
  const off = await claimRun(db, { mode: "scheduled" });
  assert.equal(off.run, null);
  assert.match(off.reason, /OFF/);
  enable(db);
  const first = await claimRun(db, { mode: "scheduled" });
  assert.ok(first.run);
  assert.equal((await claimRun(db, { mode: "scheduled" })).run, null, "second claimer is refused while running");
  await finishRun(db, first.run.id, { status: "completed", stats: {} });
  const again = await claimRun(db, { mode: "scheduled" });
  assert.equal(again.run, null, "already ran today");
  assert.match(again.reason, /already exists/);
});

test("a failed scheduled run may be retried the same day", async () => {
  const db = createD1(); enable(db);
  const r = await claimRun(db, { mode: "scheduled" });
  await finishRun(db, r.run.id, { status: "failed", error: "boom", stats: {} });
  assert.ok((await claimRun(db, { mode: "scheduled" })).run);
});

test("poll mode only picks up queued manual runs, even when agent is OFF; claim is single-shot", async () => {
  const db = createD1();
  assert.equal((await claimRun(db, { mode: "poll" })).run, null);
  const q = await createRun(db, { trigger: "manual" });
  const c1 = await claimRun(db, { mode: "poll" });
  assert.equal(c1.run.id, q.run.id);
  assert.equal((await claimRun(db, { mode: "poll" })).run, null);
});

test("stale runs are failed and the lock released", async () => {
  const db = createD1();
  const q = await createRun(db, { trigger: "manual" });
  db.raw.exec("UPDATE research_runs SET updated_at = datetime('now','-3 hours')");
  assert.equal(await recoverStaleRuns(db), 1);
  const row = await db.prepare("SELECT status, active_flag, error FROM research_runs WHERE id = ?").bind(q.run.id).first();
  assert.equal(row.status, "failed"); assert.equal(row.active_flag, 0);
  assert.ok((await createRun(db, { trigger: "manual" })).run);
});

test("finishRun is idempotent", async () => {
  const db = createD1();
  const q = await createRun(db, { trigger: "manual" });
  assert.equal(await finishRun(db, q.run.id, { status: "completed", stats: {} }), true);
  assert.equal(await finishRun(db, q.run.id, { status: "failed", stats: {} }), false);
});

// ---- ingest ----
async function newRun(db) { const q = await createRun(db, { trigger: "manual", status: "running" }); return q.run; }

test("ingest saves a qualified lead with children, scores it and logs verification history", async () => {
  const db = createD1(); const run = await newRun(db);
  const res = await ingestPayload(db, run, { agencies: [agencyPayload()] }, opts);
  assert.equal(res.saved.length, 1);
  assert.equal(res.saved[0].fit, "High Fit");
  const a = await db.prepare("SELECT * FROM agencies").first();
  assert.equal(a.country, "United States");
  assert.equal(a.domain, "examplestudio.com");
  assert.equal(a.email_status, "Officially Published");
  assert.equal(a.rfp_status, "No RFP Evidence");
  assert.equal(a.collaboration_status, "Public Contractor Opportunity");
  assert.equal(a.research_status, "Verified");
  assert.equal(a.primary_contact_position, "Founder & CEO");
  assert.equal(a.elementor_status, "Verified");
  for (const [t, n] of [["agency_capabilities", 4], ["agency_projects", 2], ["decision_makers", 1], ["contact_emails", 1], ["collaboration_evidence", 1]]) {
    assert.equal((await db.prepare(`SELECT COUNT(*) n FROM ${t}`).first()).n, n, t);
  }
  assert.ok((await db.prepare("SELECT COUNT(*) n FROM email_verification_history").first()).n >= 3);
  assert.ok((await db.prepare("SELECT COUNT(*) n FROM research_sources").first()).n >= 2);
});

test("re-ingesting the same payload is idempotent (duplicate, nothing new saved)", async () => {
  const db = createD1(); const run = await newRun(db);
  await ingestPayload(db, run, { agencies: [agencyPayload()] }, opts);
  const again = await ingestPayload(db, run, { agencies: [agencyPayload()] }, opts);
  assert.equal(again.saved.length, 0);
  assert.equal(again.duplicates, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM agencies").first()).n, 1);
});

test("suppressed seed agencies are never saved, even under a new domain", async () => {
  const db = createD1(); const run = await newRun(db);
  const res = await ingestPayload(db, run, { agencies: [agencyPayload({ name: "Noble Studios", host: "noble-new.com" }), agencyPayload({ name: "Wolf & Whale", host: "ww.com" })] }, opts);
  assert.equal(res.suppressed, 2);
  assert.equal(res.saved.length, 0);
});

test("duplicate inside one payload is caught; legacy research_records respected", async () => {
  const db = createD1(); const run = await newRun(db);
  await db.prepare("INSERT INTO research_records (id, agency_name, record_json) VALUES ('x','Old Studio','{}')").run();
  const res = await ingestPayload(db, run, { agencies: [
    agencyPayload({ name: "Dup Co", host: "dupco.com" }), agencyPayload({ name: "Dup Co Inc", host: "dupco2.com" }),
    agencyPayload({ name: "Old Studio LLC", host: "oldstudio.com" })] }, opts);
  assert.equal(res.saved.length, 1);
  assert.equal(res.duplicates, 2);
});

test("daily cap: at most 5 leads per run, best scores kept, remainder reported as capped", async () => {
  const db = createD1(); const run = await newRun(db);
  const agencies = [];
  for (let i = 0; i < 7; i++) {
    const p = agencyPayload({ name: `Cap Agency ${i}`, host: `capagency${i}.com`, employee_count: 10 + i, emails: [], decision_makers: [], collaboration: [] });
    if (i < 2) p.capabilities = [{ capability: "wordpress", status: "Verified", source_url: `https://capagency${i}.com/wp`, note: "n" }]; // weakest
    agencies.push(p);
  }
  const res = await ingestPayload(db, run, { agencies }, opts);
  assert.equal(res.saved.length, 5);
  assert.equal(res.capped, 2);
  const saved = (await db.prepare("SELECT name FROM agencies").all()).results.map((r) => r.name);
  assert.ok(!saved.includes("Cap Agency 0") && !saved.includes("Cap Agency 1"), "weakest are the ones capped");
  const more = await ingestPayload(db, run, { agencies: [agencyPayload({ name: "Late One", host: "late.com" })] }, opts);
  assert.equal(more.saved.length, 0);
  assert.equal(more.capped, 1);
});

test("no verified WordPress => disqualified, not saved, remembered in suppression list", async () => {
  const db = createD1(); const run = await newRun(db);
  const res = await ingestPayload(db, run, { agencies: [agencyPayload({ name: "Wix Only", host: "wixonly.com", capabilities: [{ capability: "other", status: "Mentioned", source_url: "https://wixonly.com/x" }] })] }, opts);
  assert.equal(res.disqualified, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM agencies").first()).n, 0);
  assert.equal((await db.prepare("SELECT source FROM suppressed_entities WHERE value = 'wixonly.com'").first()).source, "auto-disqualified");
  const again = await ingestPayload(db, run, { agencies: [agencyPayload({ name: "Wix Only", host: "wixonly.com" })] }, opts);
  assert.equal(again.suppressed, 1);
});

test("outside target market and missing evidence are rejected with reasons", async () => {
  const db = createD1(); const run = await newRun(db);
  const res = await ingestPayload(db, run, { agencies: [agencyPayload({ name: "UK Co", host: "ukco.co.uk", country: "United Kingdom" }), { name: "No Site" }] }, opts);
  assert.equal(res.rejected, 2);
  const reasons = (await db.prepare("SELECT reason FROM run_candidates").all()).results.map((r) => r.reason).join("|");
  assert.match(reasons, /Outside target market/); assert.match(reasons, /website/);
});

test("RFP: only buyer-side evidence makes an agency RFP-qualified", async () => {
  const db = createD1(); const run = await newRun(db);
  await ingestPayload(db, run, { agencies: [
    agencyPayload({ name: "Winner Co", host: "winner.com", rfps: [{ rfp_name: "State site", buyer: "State of X", classification: "Confirmed Winner", award_source_url: "https://x.gov/award", award_source_type: "buyer_notice", award_date: "2025-01-01" }] }),
    agencyPayload({ name: "Claimer Co", host: "claimer.com", rfps: [{ rfp_name: "State site", classification: "Confirmed Winner", award_source_url: "https://claimer.com/case", award_source_type: "agency_case_study" }] }),
  ] }, opts);
  const rows = Object.fromEntries((await db.prepare("SELECT name, rfp_status FROM agencies").all()).results.map((r) => [r.name, r.rfp_status]));
  assert.equal(rows["Winner Co"], "Confirmed Winner");
  assert.equal(rows["Claimer Co"], "Unverified");
  const stats = await dashboardStats(db);
  assert.equal(stats.rfpQualified, 1);
});

test("dashboard, filters, sort and CSV export (with formula-injection guard)", async () => {
  const db = createD1(); const run = await newRun(db);
  await ingestPayload(db, run, { agencies: [
    agencyPayload({ name: "=HYPERLINK(\"x\")", host: "inj.com" }),
    agencyPayload({ name: "Austin Co", host: "austinco.com", elementor: undefined, capabilities: [{ capability: "wordpress", status: "Verified", source_url: "https://austinco.com/w", note: "n" }] }),
  ] }, opts);
  const q = (s) => new URLSearchParams(s);
  assert.equal((await listAgencies(db, q("elementor=Verified"))).total, 1);
  assert.equal((await listAgencies(db, q("location=austin"))).total, 2);
  assert.equal((await listAgencies(db, q("q=austinco"))).total, 1);
  assert.equal((await listAgencies(db, q("fit=High Fit"))).total, 1);
  assert.equal((await listAgencies(db, q("email=Officially Published&country=United States"))).total, 2);
  const sorted = await listAgencies(db, q("sort=name&dir=asc"));
  assert.equal(sorted.agencies[0].name.startsWith("="), true);
  assert.equal((await listAgencies(db, q("sort=name;DROP TABLE agencies&dir=asc"))).total, 2, "sort whitelist");
  const csv = await exportAgenciesCsv(db, q("fit=High Fit"));
  assert.match(csv, /^﻿Company,Location,Website/);
  assert.ok(csv.includes("\"'=HYPERLINK(\"\"x\"\")\"") || csv.includes("'=HYPERLINK"), csv);
  assert.equal(csvCell("a,b"), '"a,b"');
  const d = await dashboardStats(db);
  assert.equal(d.totalAgencies, 2); assert.equal(d.highFit, 1); assert.equal(d.verifiedEmails, 2);
});

test("report lists evidence links and stats, and never invents sources", async () => {
  const db = createD1(); const run = await newRun(db);
  await ingestPayload(db, run, { agencies: [agencyPayload(), agencyPayload({ name: "Noble Studios", host: "n.com" })] }, opts);
  const stats = await computeRunStats(db, run.id);
  assert.equal(stats.discovered, 2); assert.equal(stats.saved, 1); assert.equal(stats.suppressed, 1);
  const md = await buildReport(db, { id: run.id, trigger: "manual" }, stats, { limitations: ["Search rate-limited"] });
  assert.match(md, /https:\/\/examplestudio\.com\/services\/wordpress/);
  assert.match(md, /Search rate-limited/);
  assert.match(md, /Research limitations/);
  assert.doesNotMatch(md, /draft|outreach/i);
});

test("a failure mid-persist rolls back the whole agency (atomic batch) and is reported, not hidden", async () => {
  const db = createD1(); const run = await newRun(db);
  db.raw.exec("CREATE TRIGGER boom BEFORE INSERT ON agency_projects BEGIN SELECT RAISE(ABORT, 'injected failure'); END;");
  const origError = console.error; console.error = () => {};
  const res = await ingestPayload(db, run, { agencies: [agencyPayload()] }, opts);
  console.error = origError;
  assert.equal(res.saved.length, 0);
  assert.equal(res.rejected, 1);
  for (const t of ["agencies", "agency_capabilities", "decision_makers", "contact_emails", "research_sources"]) {
    assert.equal((await db.prepare(`SELECT COUNT(*) n FROM ${t}`).first()).n, 0, `${t} must be empty after rollback`);
  }
});
