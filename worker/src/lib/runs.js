// Run lifecycle with a database-enforced single-active-run lock and idempotent scheduled runs.
import { RUN_STALE_MINUTES } from "./constants.js";
import { audit } from "./audit.js";

const todayKey = (now = new Date()) => `scheduled:${now.toISOString().slice(0, 10)}`;
const isUniqueError = (e) => /UNIQUE|constraint/i.test(String(e?.message || e));

/** Fail runs abandoned by a crashed/cancelled runner so the lock is released. */
export async function recoverStaleRuns(db) {
  const r = await db.prepare(`UPDATE research_runs SET status = 'failed', active_flag = 0, finished_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP, error = 'Run timed out or runner never reported back'
    WHERE active_flag = 1 AND updated_at < datetime('now', ?)`).bind(`-${RUN_STALE_MINUTES} minutes`).run();
  return r.meta?.changes || 0;
}

export async function activeRun(db) {
  return db.prepare("SELECT id, trigger, status, requested_at, started_at FROM research_runs WHERE active_flag = 1").first();
}

/** Queue a run. Returns {run} | {conflict:true, active} | {skipped:true, reason}. */
export async function createRun(db, { trigger, status = "queued", now = new Date() }) {
  await recoverStaleRuns(db);
  const key = trigger === "scheduled" ? todayKey(now) : null;
  if (key) {
    const done = await db.prepare("SELECT id, status FROM research_runs WHERE idempotency_key = ? AND status != 'failed'").bind(key).first();
    if (done) return { skipped: true, reason: `Scheduled run for today already exists (${done.status})` };
  }
  const runId = crypto.randomUUID();
  try {
    await db.prepare(`INSERT INTO research_runs (id, trigger, status, active_flag, idempotency_key, started_at)
      VALUES (?, ?, ?, 1, ?, CASE WHEN ? = 'running' THEN CURRENT_TIMESTAMP ELSE NULL END)`).bind(runId, trigger, status, key, status).run();
  } catch (error) {
    if (!isUniqueError(error)) throw error;
    return { conflict: true, active: await activeRun(db) };
  }
  await audit(db, trigger === "manual" ? "owner" : "scheduler", "run.created", "run", runId, { trigger, status });
  return { run: { id: runId, trigger, status } };
}

/**
 * Runner entry point. `mode` = "scheduled" (daily timer; may create today's run) or "poll" (only picks up queued runs).
 * Scheduled runs honour the agent ON/OFF switch; manual runs are explicit user actions and do not.
 */
export async function claimRun(db, { mode, now = new Date() }) {
  await recoverStaleRuns(db);
  const queued = await db.prepare("SELECT id, trigger FROM research_runs WHERE status = 'queued' AND active_flag = 1 ORDER BY requested_at LIMIT 1").first();
  if (queued) {
    const u = await db.prepare(`UPDATE research_runs SET status = 'running', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'queued'`).bind(queued.id).run();
    if (u.meta?.changes === 1) { await audit(db, "runner", "run.claimed", "run", queued.id); return { run: { id: queued.id, trigger: queued.trigger } }; }
    return { run: null, reason: "Run was claimed by another runner" };
  }
  if (await activeRun(db)) return { run: null, reason: "A run is already in progress" };
  if (mode !== "scheduled") return { run: null, reason: "No queued run" };
  const state = await db.prepare("SELECT enabled FROM agent_state WHERE id = 1").first();
  if (!state || Number(state.enabled) !== 1) return { run: null, reason: "Agent is OFF; scheduled research skipped" };
  const created = await createRun(db, { trigger: "scheduled", status: "running", now });
  if (created.run) return { run: { id: created.run.id, trigger: "scheduled" } };
  return { run: null, reason: created.reason || (created.conflict ? "A run is already in progress" : "Skipped") };
}

export async function touchRun(db, runId) {
  await db.prepare("UPDATE research_runs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND active_flag = 1").bind(runId).run();
}

export async function getRun(db, runId) {
  return db.prepare("SELECT * FROM research_runs WHERE id = ?").bind(runId).first();
}

/** Close a run and release the lock. Idempotent: finishing a finished run is a no-op. */
export async function finishRun(db, runId, { status, error = null, stats, report, notes }) {
  const r = await db.prepare(`UPDATE research_runs SET status = ?, active_flag = 0, finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP,
      error = ?, stats_json = ?, report_md = ?, notes_json = ? WHERE id = ? AND active_flag = 1`)
    .bind(status, error, JSON.stringify(stats || {}), report || null, JSON.stringify(notes || {}), runId).run();
  if (r.meta?.changes === 1) await audit(db, "runner", `run.${status}`, "run", runId, stats);
  return r.meta?.changes === 1;
}
