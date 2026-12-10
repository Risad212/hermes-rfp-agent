import { dispatchWorkflow } from "./lib/github.js";
import { handleLeadsApi, handleLeadsInternal } from "./routes/leads.js";

const MAX_MESSAGE_CHARS = 8000;
const MAX_RESULT_CHARS = 30000;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function text(value, status = 200, headers = {}) {
  return new Response(value, { status, headers });
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const max = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i % Math.max(1, a.length)) || 0) ^
      (b.charCodeAt(i % Math.max(1, b.length)) || 0);
  }
  return diff === 0;
}

async function readJson(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 40000) throw new Error("Request body is too large");
  return request.json();
}

function validId(value) {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}

async function createConversation(db, title) {
  const id = crypto.randomUUID();
  const safeTitle = (typeof title === "string" && title.trim() ? title.trim() : "New research").slice(0, 100);
  await db.prepare("INSERT INTO conversations (id, title) VALUES (?, ?)").bind(id, safeTitle).run();
  return id;
}

async function ensureConversation(db, id) {
  if (!validId(id)) return false;
  const row = await db.prepare("SELECT id FROM conversations WHERE id = ?").bind(id).first();
  return Boolean(row);
}

async function enqueueChatTask(request, env) {
  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid request body" }, 400); }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return json({ error: "Write a research request first." }, 400);
  if (message.length > MAX_MESSAGE_CHARS) return json({ error: `Message is too long. Limit: ${MAX_MESSAGE_CHARS} characters.` }, 413);

  let conversationId = body.conversationId;
  if (conversationId && !(await ensureConversation(env.DB, conversationId))) {
    return json({ error: "Conversation not found. Refresh the dashboard and try again." }, 404);
  }
  if (!conversationId) conversationId = await createConversation(env.DB, message.slice(0, 72));

  const userMessageId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, 'user', ?)")
    .bind(userMessageId, conversationId, message).run();
  await env.DB.prepare("UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(conversationId).run();
  await env.DB.prepare("INSERT INTO tasks (id, request, status) VALUES (?, ?, 'queued')")
    .bind(taskId, message).run();
  await env.DB.prepare("INSERT INTO task_chat_links (task_id, conversation_id, user_message_id) VALUES (?, ?, ?)")
    .bind(taskId, conversationId, userMessageId).run();

  const dispatch = await dispatchWorkflow(env);
  return json({
    ok: true,
    taskId,
    conversationId,
    status: "queued",
    dispatch,
    notice: dispatch.dispatched
      ? "Task queued and GitHub runner triggered."
      : "Task saved. The scheduled runner will check the queue; you can also run the Hermes research runner manually in GitHub Actions.",
  }, 202);
}

async function internalClaim(request, env) {
  const state = await env.DB.prepare("SELECT enabled FROM agent_state WHERE id = 1").first();
  if (!state || Number(state.enabled) !== 1) return json({ task: null, reason: "Agent is OFF" });

  // Requeue jobs abandoned by a runner that timed out or was cancelled.
  await env.DB.prepare(`
    UPDATE tasks SET status = 'queued', updated_at = CURRENT_TIMESTAMP
    WHERE status = 'running' AND updated_at < datetime('now', '-60 minutes')
  `).run();

  // Claim only chat-created tasks; preserve unrelated legacy tasks in the earlier queue.
  // The workflow concurrency group and conditional update are two additional guards.
  const candidate = await env.DB.prepare(`
    SELECT t.id, t.request FROM tasks t
    INNER JOIN task_chat_links l ON l.task_id = t.id
    WHERE t.status = 'queued'
    ORDER BY t.created_at ASC LIMIT 1
  `).first();
  if (!candidate) return json({ task: null, reason: "Queue is empty" });

  const updated = await env.DB.prepare(`
    UPDATE tasks SET status = 'running', updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'queued'
  `).bind(candidate.id).run();
  if (!updated.meta || updated.meta.changes !== 1) return json({ task: null, reason: "Task was claimed by another runner" });

  const link = await env.DB.prepare("SELECT conversation_id FROM task_chat_links WHERE task_id = ?")
    .bind(candidate.id).first();
  let messages = [];
  if (link?.conversation_id) {
    const rows = await env.DB.prepare(`
      SELECT role, content, created_at FROM messages
      WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 12
    `).bind(link.conversation_id).all();
    messages = (rows.results || []).reverse();
  }

  return json({
    task: {
      id: candidate.id,
      request: candidate.request,
      conversationId: link?.conversation_id || null,
      messages,
    },
  });
}

async function internalComplete(request, env) {
  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid JSON" }, 400); }
  const taskId = body.task_id;
  const status = body.status;
  if (!validId(taskId) || !["completed", "failed"].includes(status)) {
    return json({ error: "task_id or status is invalid" }, 400);
  }
  const task = await env.DB.prepare("SELECT id, status FROM tasks WHERE id = ?").bind(taskId).first();
  if (!task) return json({ error: "Task not found" }, 404);
  if (["completed", "failed"].includes(task.status)) return json({ ok: true, duplicate: true });

  let result = typeof body.result === "string" ? body.result : "";
  if (result.length > MAX_RESULT_CHARS) result = result.slice(0, MAX_RESULT_CHARS) + "\n\n[Output truncated by control worker.]";
  let error = typeof body.error === "string" ? body.error.slice(0, 2000) : "";
  const link = await env.DB.prepare("SELECT conversation_id FROM task_chat_links WHERE task_id = ?")
    .bind(taskId).first();

  const finalContent = status === "completed"
    ? (result.trim() || "The research runner finished without returning text.")
    : `Research task failed.\n\n${error || "No error details were provided."}`;

  await env.DB.prepare("UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP, result_json = ? WHERE id = ?")
    .bind(status, JSON.stringify(status === "completed" ? { result } : { error }), taskId).run();

  if (link?.conversation_id) {
    await env.DB.prepare("INSERT INTO messages (id, conversation_id, role, content, task_id) VALUES (?, ?, 'assistant', ?, ?)")
      .bind(crypto.randomUUID(), link.conversation_id, finalContent, taskId).run();
    await env.DB.prepare("UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(link.conversation_id).run();
  }
  await env.DB.prepare("UPDATE agent_state SET updated_at = CURRENT_TIMESTAMP, last_summary = ? WHERE id = 1")
    .bind(finalContent.slice(0, 500)).run();
  return json({ ok: true });
}

// TEMPORARY PASSWORDLESS MODE: all /api/* dashboard routes are public.
// Keep /internal/* protected by INTERNAL_TOKEN; restore authentication before sharing publicly.
async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === "/api/me" && method === "GET") return json({ ok: true, user: "owner" });

  const leadsResponse = await handleLeadsApi(request, env, url);
  if (leadsResponse) return leadsResponse;

  if (path === "/api/overview" && method === "GET") {
    const state = await env.DB.prepare("SELECT enabled, updated_at, last_summary FROM agent_state WHERE id = 1").first();
    const taskCounts = await env.DB.prepare("SELECT status, COUNT(*) AS count FROM tasks GROUP BY status").all();
    const records = await env.DB.prepare("SELECT COUNT(*) AS count FROM research_records").first();
    const recent = await env.DB.prepare("SELECT id, request, status, created_at, updated_at FROM tasks ORDER BY created_at DESC LIMIT 8").all();
    return json({
      enabled: Boolean(state?.enabled),
      updatedAt: state?.updated_at || null,
      lastSummary: state?.last_summary || null,
      taskCounts: taskCounts.results || [],
      researchRecordCount: Number(records?.count || 0),
      recentTasks: recent.results || [],
    });
  }

  if (path === "/api/control" && method === "POST") {
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request body" }, 400); }
    if (typeof body.enabled !== "boolean") return json({ error: "enabled must be true or false" }, 400);
    await env.DB.prepare("UPDATE agent_state SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1")
      .bind(body.enabled ? 1 : 0).run();
    if (body.enabled) await dispatchWorkflow(env);
    return json({ ok: true, enabled: body.enabled });
  }

  if (path === "/api/conversations" && method === "GET") {
    const rows = await env.DB.prepare("SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC LIMIT 100").all();
    return json({ conversations: rows.results || [] });
  }

  if (path === "/api/conversations" && method === "POST") {
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request body" }, 400); }
    const id = await createConversation(env.DB, body.title);
    return json({ ok: true, conversationId: id }, 201);
  }

  if (path === "/api/chat" && method === "POST") return enqueueChatTask(request, env);

  const messagesMatch = path.match(/^\/api\/conversations\/([0-9a-f-]{36})\/messages$/i);
  if (messagesMatch && method === "GET") {
    const conversationId = messagesMatch[1];
    const exists = await ensureConversation(env.DB, conversationId);
    if (!exists) return json({ error: "Conversation not found" }, 404);
    const rows = await env.DB.prepare(`
      SELECT id, role, content, task_id, created_at FROM messages
      WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 500
    `).bind(conversationId).all();
    return json({ messages: rows.results || [] });
  }

  if (path === "/api/tasks" && method === "GET") {
    const rows = await env.DB.prepare("SELECT id, request, status, created_at, updated_at FROM tasks ORDER BY created_at DESC LIMIT 50").all();
    return json({ tasks: rows.results || [] });
  }

  if (path === "/api/research" && method === "GET") {
    const rows = await env.DB.prepare("SELECT id, agency_name, project_title, buyer, evidence_status, created_at FROM research_records ORDER BY created_at DESC LIMIT 50").all();
    return json({ records: rows.results || [] });
  }

  return json({ error: "API route not found" }, 404);
}

async function handleInternal(request, env) {
  const expected = env.INTERNAL_TOKEN;
  const supplied = request.headers.get("authorization") || "";
  if (!expected || !constantTimeEqual(supplied, `Bearer ${expected}`)) {
    return json({ error: "Unauthorized" }, 401);
  }
  const url = new URL(request.url);
  const path = url.pathname;
  const leadsResponse = await handleLeadsInternal(request, env, url);
  if (leadsResponse) return leadsResponse;
  if (path === "/internal/claim" && request.method === "POST") return internalClaim(request, env);
  if (path === "/internal/complete" && request.method === "POST") return internalComplete(request, env);
  return json({ error: "Internal route not found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/health") return json({ ok: true, service: "hermes-rfp-control", version: "3.0.0" });
      if (url.pathname.startsWith("/api/")) return await handleApi(request, env);
      if (url.pathname.startsWith("/internal/")) return await handleInternal(request, env);
      return await env.ASSETS.fetch(request);
    } catch (error) {
      console.error("Worker request failed", error);
      return json({ error: "Internal server error. Check Cloudflare Worker logs." }, 500);
    }
  },
};
