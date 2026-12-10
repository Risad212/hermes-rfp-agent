const $ = (selector) => document.querySelector(selector);
const state = { conversationId: null, view: "chat", enabled: false, polling: null, toastTimer: null };

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "/api/login") {
    showLogin();
    throw new Error("Your session expired. Please sign in again.");
  }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.remove("show"), 3200);
}

function showLogin() {
  $("#app").classList.add("hidden");
  $("#login-screen").classList.remove("hidden");
  if (state.polling) clearInterval(state.polling);
}

function showApp() {
  $("#login-screen").classList.add("hidden");
  $("#app").classList.remove("hidden");
}

const VIEWS = ["dashboard", "agencies", "runs", "suppression", "chat", "tasks", "research"];
const VIEW_TITLES = {
  dashboard: ["Overview", "Your research activity"],
  agencies: ["My agency leads", "Your saved, evidence-backed agencies"],
  runs: ["Research activity", "See recent agent runs and reports"],
  suppression: ["Excluded agencies", "Agencies Hermes should skip"],
  chat: ["Research assistant", "Find and verify agency leads with one message."],
  tasks: ["Task history", "Your research requests and their status"],
  research: ["RFP records", "Saved structured RFP evidence"],
};
window.viewLoaders = window.viewLoaders || {};

function setView(view) {
  state.view = view;
  VIEWS.forEach((name) => { const node = document.getElementById(`${name}-view`); if (node) node.classList.toggle("hidden", name !== view); });
  document.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  $("#view-title").textContent = VIEW_TITLES[view][0];
  $("#view-subtitle").textContent = VIEW_TITLES[view][1];
  if (view === "tasks") loadTasks();
  if (view === "research") loadResearch();
  if (window.viewLoaders[view]) window.viewLoaders[view]();
}

function renderAgentStatus(enabled) {
  state.enabled = Boolean(enabled);
  const pill = $("#agent-status");
  pill.classList.toggle("on", state.enabled);
  pill.classList.toggle("off", !state.enabled);
  $("#agent-status-text").textContent = state.enabled ? "Agent ON" : "Agent OFF";
  $("#toggle-agent").textContent = state.enabled ? "Pause agent" : "Turn agent ON";
}

async function loadOverview() {
  const data = await api("/api/overview");
  renderAgentStatus(data.enabled);
}

async function loadConversations() {
  const data = await api("/api/conversations");
  const list = $("#conversation-list");
  list.replaceChildren();
  (data.conversations || []).forEach((conversation) => {
    const button = document.createElement("button");
    button.className = `conversation-item${conversation.id === state.conversationId ? " active" : ""}`;
    button.textContent = conversation.title || "New research";
    button.title = conversation.title || "New research";
    button.addEventListener("click", () => openConversation(conversation.id));
    list.append(button);
  });
}

function appendMessage(message) {
  const row = document.createElement("article");
  row.className = `message-row ${message.role === "assistant" ? "assistant" : "user"}`;
  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = message.role === "assistant" ? "H" : "Y";
  const body = document.createElement("div");
  body.className = "message-body";
  const meta = document.createElement("div");
  meta.className = "message-meta";
  const time = message.created_at ? new Date(`${message.created_at.replace(" ", "T")}Z`) : new Date();
  meta.textContent = `${message.role === "assistant" ? "Hermes" : "You"} · ${Number.isNaN(time.getTime()) ? "" : time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  const content = document.createElement("div");
  content.className = "message-content";
  content.textContent = message.content || "";
  body.append(meta, content);
  row.append(avatar, body);
  $("#messages").append(row);
}

function showWelcome() {
  const template = $("#welcome-template");
  const container = $("#messages");
  container.replaceChildren(template.content.firstElementChild.cloneNode(true));
  bindSuggestions();
}

async function loadMessages() {
  if (!state.conversationId) return;
  const data = await api(`/api/conversations/${state.conversationId}/messages`);
  const container = $("#messages");
  container.replaceChildren();
  if (!(data.messages || []).length) {
    showWelcome();
    return;
  }
  data.messages.forEach(appendMessage);
  const tasks = await api("/api/tasks");
  const currentTask = (tasks.tasks || []).find((task) => task.status === "queued" || task.status === "running");
  if (currentTask) {
    const pending = document.createElement("div");
    pending.className = "message-pending";
    const dot = document.createElement("span");
    dot.className = "mini-dot";
    pending.append(dot, document.createTextNode(currentTask.status === "running" ? "Hermes is researching…" : "Waiting for a cloud runner…"));
    const last = container.lastElementChild;
    if (last && last.classList.contains("user")) last.querySelector(".message-body").append(pending);
  }
  container.scrollTop = container.scrollHeight;
}

async function openConversation(id) {
  state.conversationId = id;
  setView("chat");
  await Promise.all([loadMessages(), loadConversations()]);
}

async function createConversation() {
  const data = await api("/api/conversations", { method: "POST", body: JSON.stringify({ title: "New research" }) });
  state.conversationId = data.conversationId;
  await Promise.all([loadConversations(), loadMessages()]);
  setView("chat");
  $("#message-input").focus();
}

async function sendMessage(message) {
  const sendButton = $("#send-button");
  sendButton.disabled = true;
  try {
    const data = await api("/api/chat", {
      method: "POST",
      body: JSON.stringify({ conversationId: state.conversationId, message }),
    });
    state.conversationId = data.conversationId;
    $("#message-input").value = "";
    await Promise.all([loadMessages(), loadConversations()]);
    toast(data.notice || "Research task queued.");
  } catch (error) {
    toast(error.message);
  } finally {
    sendButton.disabled = false;
  }
}

async function loadTasks() {
  const data = await api("/api/tasks");
  const container = $("#tasks-table");
  container.replaceChildren();
  if (!(data.tasks || []).length) {
    const empty = document.createElement("div"); empty.className = "empty-card"; empty.textContent = "No research tasks yet."; container.append(empty); return;
  }
  data.tasks.forEach((task) => {
    const card = document.createElement("article"); card.className = "data-card";
    const top = document.createElement("div"); top.className = "data-card-top";
    const title = document.createElement("strong"); title.textContent = task.request;
    const tag = document.createElement("span"); tag.className = `tag ${task.status}`; tag.textContent = task.status;
    top.append(title, tag);
    const date = document.createElement("small"); date.textContent = `Created: ${task.created_at || "—"}`;
    card.append(top, date); container.append(card);
  });
}

async function loadResearch() {
  const data = await api("/api/research");
  const container = $("#research-table");
  container.replaceChildren();
  if (!(data.records || []).length) {
    const empty = document.createElement("div"); empty.className = "empty-card"; empty.textContent = "No structured research records have been saved yet. Completed chat reports appear in their conversations."; container.append(empty); return;
  }
  data.records.forEach((record) => {
    const card = document.createElement("article"); card.className = "data-card";
    const top = document.createElement("div"); top.className = "data-card-top";
    const name = document.createElement("strong"); name.textContent = record.agency_name || "Unnamed agency";
    const tag = document.createElement("span"); tag.className = "tag"; tag.textContent = record.evidence_status || "Pending";
    top.append(name, tag);
    const description = document.createElement("p"); description.textContent = `${record.project_title || "Project not specified"} · ${record.buyer || "Buyer not specified"}`;
    card.append(top, description); container.append(card);
  });
}

function bindSuggestions() {
  document.querySelectorAll(".suggestion").forEach((button) => {
    button.addEventListener("click", () => { $("#message-input").value = button.dataset.prompt || ""; $("#message-input").focus(); });
  });
}

async function initialise() {
  try {
    await api("/api/me");
    showApp();
    await Promise.all([loadOverview(), loadConversations()]);
    const conversations = await api("/api/conversations");
    if (conversations.conversations?.length) await openConversation(conversations.conversations[0].id);
    else showWelcome();
    setView("chat");
    if (state.polling) clearInterval(state.polling);
    state.polling = setInterval(async () => {
      try { await loadOverview(); if (state.view === "chat" && state.conversationId) await loadMessages(); if (state.view === "tasks") await loadTasks(); } catch { /* login handler handles session expiry */ }
    }, 6000);
  } catch { showLogin(); bindSuggestions(); }
}

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("#login-error").textContent = "";
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await api("/api/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) });
    $("#password").value = "";
    await initialise();
  } catch (error) { $("#login-error").textContent = error.message; }
  finally { if (button) button.disabled = false; }
});

$("#composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#message-input").value.trim();
  if (message) await sendMessage(message);
});

$("#message-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("#composer").requestSubmit(); }
});

$("#new-chat").addEventListener("click", createConversation);
$("#toggle-agent").addEventListener("click", async () => {
  try {
    const data = await api("/api/control", { method: "POST", body: JSON.stringify({ enabled: !state.enabled }) });
    renderAgentStatus(data.enabled);
    toast(data.enabled ? "Agent enabled." : "Agent paused.");
  } catch (error) { toast(error.message); }
});
$("#logout-button").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST", body: "{}" }); } finally { showLogin(); }
});
document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
$("#refresh-tasks").addEventListener("click", loadTasks);
$("#refresh-research").addEventListener("click", loadResearch);

initialise();
