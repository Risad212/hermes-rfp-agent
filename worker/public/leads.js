// Agency lead dashboard. All dynamic text is inserted with textContent (never innerHTML).
(() => {
  const view = { sort: "fit", dir: "desc", page: 1, limit: 25, total: 0 };

  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child.nodeType ? child : document.createTextNode(String(child)));
    return node;
  }
  const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : null; } catch { return null; } };
  const link = (url, label) => { const s = safeUrl(url); return s ? h("a", { href: s, target: "_blank", rel: "noopener noreferrer", text: label || s }) : h("span", { text: label || url || "—" }); };
  const when = (s) => (s ? new Date(`${String(s).replace(" ", "T")}Z`).toLocaleString() : "—");
  const tag = (text, cls = "") => h("span", { class: `tag ${cls}`.trim(), text: text || "—" });
  const evidenceTag = (status) => tag(status, status === "Verified" ? "ok" : status === "Mentioned" ? "warn" : "");
  const fitTag = (fit) => tag(fit, fit === "High Fit" ? "fit-high" : fit === "Medium Fit" ? "fit-medium" : "fit-low");
  const emailTag = (s) => tag(s, ["Officially Published", "Provider Verified"].includes(s) ? "ok" : ["Invalid", "Risky"].includes(s) ? "bad" : "warn");

  // ---------- Dashboard ----------
  const STATS = [
    ["totalAgencies", "Agencies researched"], ["newLeads", "New leads (7 days)"], ["verifiedLeads", "Verified leads", "good"],
    ["highFit", "High-fit agencies", "good"], ["mediumFit", "Medium-fit agencies"], ["rfpQualified", "RFP-qualified (buyer-side evidence)"],
    ["confirmedCollaboration", "Confirmed external collaboration"], ["verifiedEmails", "Verified professional emails", "good"],
    ["unverifiedContacts", "Unverified contacts", "warn"], ["duplicatesRejected", "Duplicates rejected"],
    ["suppressedRejected", "Suppressed candidates blocked"], ["suppressionListSize", "Suppression list entries"],
  ];

  async function loadDashboard() {
    const d = await api("/api/dashboard");
    const grid = $("#stats-grid");
    grid.replaceChildren(...STATS.map(([key, label, cls]) => h("div", { class: `stat ${cls || ""}` }, h("b", { text: String(d[key] ?? 0) }), h("span", { text: label }))));
    const panel = $("#last-run");
    panel.replaceChildren(h("h2", { text: "Latest research run" }));
    const r = d.lastRun;
    if (!r) { panel.append(h("p", { class: "muted", text: "No research run yet. Turn the agent ON for the daily schedule, or press “Run research now”." })); return; }
    const s = r.stats || {};
    panel.append(h("div", { class: "kv" },
      h("div", {}, h("span", { text: "Status" }), tag(r.status, r.status === "completed" ? "completed" : r.status === "failed" ? "failed" : "running")),
      h("div", {}, h("span", { text: "Trigger" }), r.trigger),
      h("div", {}, h("span", { text: "Requested" }), when(r.requested_at)),
      h("div", {}, h("span", { text: "Finished" }), when(r.finished_at)),
      r.stats && h("div", {}, h("span", { text: "Discovered / saved" }), `${s.discovered ?? 0} / ${s.saved ?? 0}`),
      r.stats && h("div", {}, h("span", { text: "Duplicates / suppressed" }), `${s.duplicates ?? 0} / ${s.suppressed ?? 0}`),
      r.error && h("div", {}, h("span", { text: "Error" }), r.error)));
  }

  async function runNow() {
    const button = $("#run-now");
    button.disabled = true;
    try { const data = await api("/api/runs", { method: "POST", body: "{}" }); toast(data.notice); await loadDashboard(); }
    catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  }

  // ---------- Agencies ----------
  const COLUMNS = [
    ["name", "Company"], ["location", "Location", "state"], ["website", "Website"], ["contact", "Decision maker"], ["position", "Position"],
    ["wp", "WordPress"], ["el", "Elementor"], ["collab", "Collaboration"], ["rfp", "RFP status", "rfp"], ["email", "Email"],
    ["emailv", "Email verification", "email"], ["fit", "Partnership fit", "fit"], ["status", "Research status", "status"], ["updated", "Last updated", "updated"],
  ];

  function filterParams() {
    const params = new URLSearchParams();
    new FormData($("#filters")).forEach((v, k) => { if (String(v).trim()) params.set(k, String(v).trim()); });
    return params;
  }

  async function loadAgencies() {
    const params = filterParams();
    params.set("sort", view.sort); params.set("dir", view.dir); params.set("page", view.page); params.set("limit", view.limit);
    const data = await api(`/api/agencies?${params}`);
    view.total = data.total;
    const table = $("#agency-table");
    const head = h("tr", {}, COLUMNS.map(([key, label, sortKey]) => {
      const th = h("th", { scope: "col", "aria-sort": sortKey && view.sort === sortKey ? (view.dir === "asc" ? "ascending" : "descending") : "none" });
      if (!sortKey && key !== "name") { th.textContent = label; return th; }
      const sk = sortKey || "name";
      th.append(h("button", { type: "button", text: `${label}${view.sort === sk ? (view.dir === "asc" ? " ▲" : " ▼") : ""}`, onclick: () => {
        if (view.sort === sk) view.dir = view.dir === "asc" ? "desc" : "asc"; else { view.sort = sk; view.dir = "asc"; }
        view.page = 1; loadAgencies();
      } }));
      return th;
    }));
    const body = h("tbody");
    if (!data.agencies.length) body.append(h("tr", {}, h("td", { colspan: COLUMNS.length, text: "No agencies match these filters yet." })));
    for (const a of data.agencies) {
      const open = () => openAgency(a.id);
      body.append(h("tr", { tabindex: "0", onclick: open, onkeydown: (e) => { if (e.key === "Enter") open(); } },
        h("td", {}, h("strong", { text: a.name }), h("br"), h("small", { text: a.size_label ? `Size ${a.size_label}` : "" })),
        h("td", { text: [a.city, a.state, a.country].filter(Boolean).join(", ") || "—" }),
        h("td", { onclick: (e) => e.stopPropagation() }, link(a.website, a.domain)),
        h("td", { text: a.primary_contact_name || "—" }),
        h("td", { text: a.primary_contact_position || "—" }),
        h("td", { onclick: (e) => e.stopPropagation() }, evidenceTag(a.wordpress_status), a.wordpress_source_url && h("br"), a.wordpress_source_url && link(a.wordpress_source_url, "source")),
        h("td", { onclick: (e) => e.stopPropagation() }, evidenceTag(a.elementor_status), a.elementor_source_url && h("br"), a.elementor_source_url && link(a.elementor_source_url, "source")),
        h("td", { text: a.collaboration_status }),
        h("td", { text: a.rfp_status }),
        h("td", { text: a.primary_email || "—" }),
        h("td", {}, emailTag(a.email_status)),
        h("td", {}, fitTag(a.fit), h("br"), h("small", { text: `${a.fit_score}/100` })),
        h("td", { text: a.research_status }),
        h("td", { text: when(a.updated_at) })));
    }
    table.replaceChildren(h("thead", {}, head), body);
    const pages = Math.max(1, Math.ceil(view.total / view.limit));
    $("#pager").replaceChildren(
      h("span", { text: `${view.total} agenc${view.total === 1 ? "y" : "ies"} · page ${view.page} of ${pages}` }),
      h("div", {}, h("button", { class: "secondary-button", type: "button", text: "Previous", disabled: view.page <= 1, onclick: () => { view.page--; loadAgencies(); } }),
        h("button", { class: "secondary-button", type: "button", text: "Next", disabled: view.page >= pages, onclick: () => { view.page++; loadAgencies(); } })));
  }

  async function exportCsv() {
    try {
      const response = await fetch(`/api/export/agencies.csv?${filterParams()}&sort=${view.sort}&dir=${view.dir}`, { credentials: "same-origin" });
      if (!response.ok) throw new Error(`Export failed (${response.status})`);
      const url = URL.createObjectURL(await response.blob());
      const a = h("a", { href: url, download: `agency-leads-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch (error) { toast(error.message); }
  }

  // ---------- Lead details ----------
  function section(title, items, render) {
    const wrap = h("div", {}, h("h3", { text: title }));
    if (!items.length) wrap.append(h("p", { class: "muted", text: "None recorded." }));
    else wrap.append(h("ul", {}, items.map((i) => h("li", {}, render(i)))));
    return wrap;
  }

  async function openAgency(id) {
    const d = await api(`/api/agencies/${id}`);
    const a = d.agency;
    $("#drawer-title").textContent = a.name;
    const body = $("#drawer-body");
    const notes = h("textarea", { rows: "3", maxlength: "4000", "aria-label": "Qualification notes" });
    notes.value = a.notes || "";
    const status = h("select", { "aria-label": "Research status" }, ["Needs Review", "Verified", "Rejected"].map((s) => h("option", { value: s, text: s === "Rejected" ? "Rejected (adds to suppression list)" : s, selected: s === a.research_status })));
    body.replaceChildren(
      h("div", { class: "kv" },
        h("div", {}, h("span", { text: "Website" }), link(a.website)),
        h("div", {}, h("span", { text: "Location" }), [a.city, a.state, a.country].filter(Boolean).join(", ") || "—"),
        h("div", {}, h("span", { text: "Company LinkedIn" }), a.linkedin_url ? link(a.linkedin_url, "Public profile") : "—"),
        h("div", {}, h("span", { text: "Size" }), a.size_label || "Not reliably known"),
        h("div", {}, h("span", { text: "Partnership fit" }), fitTag(a.fit), ` ${a.fit_score}/100`),
        h("div", {}, h("span", { text: "RFP qualification" }), a.rfp_status),
        h("div", {}, h("span", { text: "Collaboration evidence" }), a.collaboration_status),
        h("div", {}, h("span", { text: "Contact verification" }), emailTag(a.email_status))),
      h("p", { text: a.description || "" }),
      h("h3", { text: "Qualification notes" }), h("p", { text: a.fit_explanation || "—" }),
      section("Technical capability (with sources)", d.capabilities, (c) => [h("strong", { text: c.capability.replace(/_/g, " ") }), " ", evidenceTag(c.status), c.note && h("div", { text: c.note }), c.source_url && link(c.source_url)]),
      section("Portfolio projects", d.projects, (p) => [h("strong", { text: p.project_name }), p.description && h("div", { text: p.description }),
        p.live_url && h("div", {}, "Live: ", link(p.live_url)), p.case_study_url && h("div", {}, "Case study: ", link(p.case_study_url)),
        p.technologies.length && h("div", { text: `Technologies${p.technologies_verified ? " (verified)" : " (unverified)"}: ${p.technologies.join(", ")}` }),
        p.relevance && h("small", { text: `Relevance: ${p.relevance}` })]),
      section("Decision makers", d.decisionMakers, (m) => [h("strong", { text: m.full_name }), ` — ${m.position || "position not stated"}`,
        m.linkedin_url && h("div", {}, "LinkedIn: ", link(m.linkedin_url, "public profile")), m.profile_url && h("div", {}, link(m.profile_url, "Official profile")),
        h("div", {}, "Employment evidence: ", link(m.evidence_url)), m.evidence_note && h("small", { text: m.evidence_note }), h("small", { text: `Checked ${when(m.employment_checked_at)}` })]),
      section("Contact details", d.emails, (e) => [h("strong", { text: e.email }), " ", emailTag(e.verification_status), e.contact_person && h("div", { text: e.contact_person }),
        h("div", {}, "Source: ", link(e.source_url)), h("small", { text: `Discovered ${when(e.discovered_at)} · verified ${when(e.verified_at)} · ${e.verification_provider || "n/a"}` })]),
      section("Verification history", d.verificationHistory, (v) => [h("strong", { text: v.status }), ` · ${v.email}`, h("div", { text: v.detail || "" }), h("small", { text: `${v.provider} · ${when(v.checked_at)}` })]),
      section("RFP records", d.rfpRecords, (r) => [h("strong", { text: r.rfp_name }), " ", tag(r.classification, ["Confirmed Winner", "Confirmed Contract Award"].includes(r.classification) ? "ok" : "warn"),
        r.buyer && h("div", { text: `Buyer: ${r.buyer}` }), r.award_date && h("div", { text: `Award date: ${r.award_date}` }), r.contract_value && h("div", { text: `Documented value: ${r.contract_value}` }),
        r.rfp_source_url && h("div", {}, "RFP: ", link(r.rfp_source_url)), r.award_source_url && h("div", {}, `Award evidence (${r.award_source_type || "unspecified"}): `, link(r.award_source_url)),
        r.downgrade_reason && h("small", { text: `Downgraded: ${r.downgrade_reason}` })]),
      section("Collaboration evidence", d.collaboration, (c) => [h("strong", { text: c.classification }), c.summary && h("div", { text: c.summary }), link(c.source_url)]),
      section("Research source links", d.sources, (s) => [link(s.url, s.title || s.url), h("br"), h("small", { text: `Retrieved ${when(s.retrieved_at)}` })]),
      h("h3", { text: "Your review" }), status, notes,
      h("button", { class: "primary-button", type: "button", text: "Save review", onclick: async () => {
        try { await api(`/api/agencies/${id}`, { method: "PATCH", body: JSON.stringify({ research_status: status.value, notes: notes.value }) });
          toast("Saved."); if (status.value === "Rejected") closeDrawer(); loadAgencies(); } catch (error) { toast(error.message); }
      } }));
    const drawer = $("#agency-drawer");
    drawer.classList.remove("hidden");
    $("#drawer-close").focus();
  }
  function closeDrawer() { $("#agency-drawer").classList.add("hidden"); }

  // ---------- Runs ----------
  async function loadRuns() {
    const data = await api("/api/runs");
    const list = $("#runs-list");
    list.replaceChildren();
    if (!data.runs.length) { list.append(h("div", { class: "empty-card", text: "No runs yet." })); return; }
    for (const r of data.runs) {
      const s = r.stats;
      list.append(h("article", { class: "data-card run-row", tabindex: "0", onclick: () => openRun(r.id), onkeydown: (e) => { if (e.key === "Enter") openRun(r.id); } },
        h("div", { class: "data-card-top" }, h("strong", { text: `${r.trigger === "manual" ? "Manual" : "Scheduled"} run · ${when(r.requested_at)}` }), tag(r.status, r.status)),
        h("p", { text: s ? `Discovered ${s.discovered} · saved ${s.saved} · duplicates ${s.duplicates} · suppressed ${s.suppressed} · rejected ${s.rejected} · high-fit ${s.highFit}` : (r.error || "In progress…") })));
    }
  }
  async function openRun(id) {
    const d = await api(`/api/runs/${id}`);
    const panel = $("#run-detail");
    panel.classList.remove("hidden");
    panel.replaceChildren(h("h2", { text: "Run report" }), h("pre", { class: "report", text: d.run.report_md || d.run.error || "This run has no report yet." }));
    panel.scrollIntoView({ behavior: "smooth" });
  }

  // ---------- Suppression ----------
  async function loadSuppressions() {
    const data = await api("/api/suppressions");
    const list = $("#suppression-list");
    list.replaceChildren();
    for (const s of data.suppressions) {
      list.append(h("article", { class: "data-card" }, h("div", { class: "data-card-top" },
        h("strong", { text: `${s.label || s.value} (${s.kind})` }),
        h("span", {}, tag(s.source), " ", s.source === "seed" ? h("small", { text: "permanent" }) : h("button", { class: "secondary-button", type: "button", text: "Remove", onclick: async () => {
          try { await api(`/api/suppressions/${s.id}`, { method: "DELETE" }); loadSuppressions(); } catch (error) { toast(error.message); } } }))),
        h("small", { text: s.reason || "" })));
    }
  }
  function parseSuppressionLines(text) {
    return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 500).map((l) => {
      if (/linkedin\.com/i.test(l)) return { linkedin_url: l };
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(l)) return { email: l };
      if (/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(l)) return { domain: l };
      return { name: l };
    });
  }

  // ---------- wiring ----------
  window.viewLoaders.dashboard = loadDashboard;
  window.viewLoaders.agencies = loadAgencies;
  window.viewLoaders.runs = loadRuns;
  window.viewLoaders.suppression = loadSuppressions;
  $("#run-now").addEventListener("click", runNow);
  $("#export-csv").addEventListener("click", exportCsv);
  $("#refresh-runs").addEventListener("click", loadRuns);
  $("#filters").addEventListener("submit", (e) => { e.preventDefault(); view.page = 1; loadAgencies().catch((err) => toast(err.message)); });
  $("#filters").addEventListener("reset", () => setTimeout(() => { view.page = 1; loadAgencies().catch(() => {}); }));
  $("#drawer-close").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
  $("#suppress-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const entries = parseSuppressionLines($("#suppress-text").value);
    if (!entries.length) return toast("Enter at least one line.");
    try {
      const r = await api("/api/suppressions", { method: "POST", body: JSON.stringify({ entries, source: entries.length > 3 ? "import" : "manual", reason: "Added from dashboard" }) });
      $("#suppress-text").value = ""; toast(`Added ${r.added} entr${r.added === 1 ? "y" : "ies"}.`); loadSuppressions();
    } catch (error) { toast(error.message); }
  });
  setInterval(() => { if (document.hidden) return; if (state.view === "dashboard") loadDashboard().catch(() => {}); if (state.view === "runs") loadRuns().catch(() => {}); }, 10000);
})();
