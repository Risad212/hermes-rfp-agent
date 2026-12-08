import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { createD1 } from "./helpers/d1.js";
import { agencyPayload, dohFetch } from "./helpers/fixtures.js";

function setup() {
  const db = createD1();
  const env = { DB: db, ADMIN_PASSWORD: "correct horse battery", SESSION_SECRET: "s".repeat(40), INTERNAL_TOKEN: "i".repeat(40), TARGET_COUNTRIES: "United States" };
  const origFetch = globalThis.fetch;
  globalThis.fetch = dohFetch({}); // DNS-over-HTTPS only; no GitHub token configured so nothing else is called
  const call = async (path, { method = "GET", body, cookie, token } = {}) => {
    const headers = { "content-type": "application/json" };
    if (cookie) headers.cookie = cookie;
    if (token) headers.authorization = `Bearer ${token}`;
    return worker.fetch(new Request(`https://x.test${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  };
  const login = async () => (await call("/api/login", { method: "POST", body: { password: env.ADMIN_PASSWORD } })).headers.get("set-cookie").split(";")[0];
  return { db, env, call, login, restore: () => { globalThis.fetch = origFetch; } };
}

test("lead routes require a session; internal run routes require the runner token", async () => {
  const t = setup();
  try {
    for (const p of ["/api/dashboard", "/api/agencies", "/api/runs", "/api/suppressions", "/api/export/agencies.csv"]) assert.equal((await t.call(p)).status, 401, p);
    assert.equal((await t.call("/internal/runs/claim", { method: "POST", body: {} })).status, 401);
    assert.equal((await t.call("/internal/runs/claim", { method: "POST", body: {}, token: "wrong" })).status, 401);
  } finally { t.restore(); }
});

test("full lifecycle: Run Now -> runner claim -> ingest -> finish -> dashboard/list/detail/CSV/report", async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const now = await t.call("/api/runs", { method: "POST", cookie });
    assert.equal(now.status, 202);
    const { runId } = await now.json();
    assert.equal((await t.call("/api/runs", { method: "POST", cookie })).status, 409, "second Run Now blocked by the lock");

    const claim = await (await t.call("/internal/runs/claim", { method: "POST", token: t.env.INTERNAL_TOKEN, body: { mode: "poll" } })).json();
    assert.equal(claim.run.id, runId);
    assert.equal(claim.context.maxNewLeads, 5);
    assert.ok(claim.context.suppressedNames.includes("Noble Studios"), "agent is told what to avoid");

    const ing = await (await t.call(`/internal/runs/${runId}/ingest`, { method: "POST", token: t.env.INTERNAL_TOKEN,
      body: { agencies: [agencyPayload(), agencyPayload({ name: "Mighty Citizen", host: "mc.com" })] } })).json();
    assert.equal(ing.saved.length, 1);
    assert.equal(ing.suppressed, 1);

    const fin = await (await t.call(`/internal/runs/${runId}/finish`, { method: "POST", token: t.env.INTERNAL_TOKEN, body: { status: "completed", limitations: ["Search quota reached"] } })).json();
    assert.equal(fin.stats.saved, 1);
    assert.equal((await t.call(`/internal/runs/${runId}/ingest`, { method: "POST", token: t.env.INTERNAL_TOKEN, body: { agencies: [] } })).status, 409, "no ingest after finish");

    const dash = await (await t.call("/api/dashboard", { cookie })).json();
    assert.equal(dash.totalAgencies, 1); assert.equal(dash.highFit, 1); assert.equal(dash.suppressedRejected, 1); assert.equal(dash.lastRun.status, "completed");

    const list = await (await t.call("/api/agencies?fit=High%20Fit&sort=name&dir=asc", { cookie })).json();
    assert.equal(list.total, 1);
    const id = list.agencies[0].id;
    const detail = await (await t.call(`/api/agencies/${id}`, { cookie })).json();
    assert.equal(detail.projects.length, 2); assert.equal(detail.decisionMakers[0].full_name, "Pat Founder");
    assert.ok(detail.verificationHistory.length >= 3); assert.ok(detail.sources.length >= 2);

    const csv = await t.call("/api/export/agencies.csv?fit=High%20Fit", { cookie });
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    assert.match(csv.headers.get("content-disposition"), /attachment/);
    assert.match(await csv.text(), /Example Web Studio/);

    const run = await (await t.call(`/api/runs/${runId}`, { cookie })).json();
    assert.match(run.run.report_md, /Search quota reached/);
    assert.ok(run.candidates.some((c) => c.outcome === "suppressed"));

    // after completion a new run can start again
    assert.equal((await t.call("/api/runs", { method: "POST", cookie })).status, 202);
  } finally { t.restore(); }
});

test("rejecting an agency suppresses it permanently; seed suppressions cannot be deleted; imports accepted", async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const { runId } = await (await t.call("/api/runs", { method: "POST", cookie })).json();
    await t.call("/internal/runs/claim", { method: "POST", token: t.env.INTERNAL_TOKEN, body: {} });
    await t.call(`/internal/runs/${runId}/ingest`, { method: "POST", token: t.env.INTERNAL_TOKEN, body: { agencies: [agencyPayload()] } });
    await t.call(`/internal/runs/${runId}/finish`, { method: "POST", token: t.env.INTERNAL_TOKEN, body: { status: "completed" } });
    const id = (await (await t.call("/api/agencies", { cookie })).json()).agencies[0].id;

    assert.equal((await t.call(`/api/agencies/${id}`, { method: "PATCH", cookie, body: { research_status: "bogus" } })).status, 400);
    assert.equal((await t.call(`/api/agencies/${id}`, { method: "PATCH", cookie, body: { research_status: "Rejected", notes: "bad fit" } })).status, 200);
    assert.equal((await (await t.call("/api/agencies", { cookie })).json()).total, 0, "rejected leads leave the working list");

    const sups = (await (await t.call("/api/suppressions", { cookie })).json()).suppressions;
    assert.ok(sups.some((s) => s.kind === "domain" && s.value === "examplestudio.com" && s.source === "rejected"));
    const seed = sups.find((s) => s.source === "seed");
    assert.equal((await t.call(`/api/suppressions/${seed.id}`, { method: "DELETE", cookie })).status, 403);

    const imp = await (await t.call("/api/suppressions", { method: "POST", cookie, body: { source: "import", entries: [{ name: "Imported Co" }, { domain: "https://www.imp.io/x" }, { email: "A@B.com" }] } })).json();
    assert.equal(imp.added, 3);
    const mine = (await (await t.call("/api/suppressions", { cookie })).json()).suppressions.find((s) => s.value === "imp.io");
    assert.equal((await t.call(`/api/suppressions/${mine.id}`, { method: "DELETE", cookie })).status, 200);
  } finally { t.restore(); }
});

test("existing chat routes still work and no email/outreach routes exist", async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    assert.equal((await t.call("/api/overview", { cookie })).status, 200);
    const chat = await t.call("/api/chat", { method: "POST", cookie, body: { message: "hello" } });
    assert.equal(chat.status, 202);
    for (const p of ["/api/email", "/api/outreach", "/api/send", "/api/drafts", "/api/mailbox"]) assert.equal((await t.call(p, { cookie })).status, 404, p);
  } finally { t.restore(); }
});
