/* Annual Report Tracking - sample application
 * Plain JavaScript, no build step. Data is seeded from data/seed.js (produced by
 * migration/migrate.py) and kept in the browser's localStorage.
 */
(function () {
  "use strict";

  const STORE_KEY = "annual-report-tracking.v1";
  const STATUSES = ["Upcoming", "Due Soon", "Overdue", "Filed", "Not Applicable"];
  const STATUS_CLASS = { "Upcoming": "Upcoming", "Due Soon": "DueSoon", "Overdue": "Overdue", "Filed": "Filed", "Not Applicable": "NA" };

  // ------------------------------------------------------------------ state
  let db = load();
  const ui = {
    view: "dashboard",
    tracker: { q: "", state: "", entity: "", status: "", method: "", filer: "", sortKey: "days", sortDir: 1 },
    audit: { q: "", action: "" },
    adminTab: "entities",
  };

  function freshDb() {
    const s = JSON.parse(JSON.stringify(window.SEED));
    s.notifications = [];
    s.settings = { reminderDays: [30, 10], dueSoonDays: 30, asOf: "", role: "Admin", adminRecipient: "Compliance Admin" };
    return s;
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    return freshDb();
  }
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }

  // ---------------------------------------------------------------- helpers
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = (p) => p + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function todayISO() {
    if (db.settings.asOf) return db.settings.asOf;
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  const toUTC = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const daysUntil = (iso) => (iso ? Math.round((toUTC(iso) - toUTC(todayISO())) / 86400000) : null);
  function addMonths(iso, n) {
    const [y, m, d] = iso.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, last));
    return t.toISOString().slice(0, 10);
  }
  function fmtDate(iso) {
    if (!iso) return "";
    const [y, m, d] = iso.split("-");
    return `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m - 1]} ${+d}, ${y}`;
  }
  const fmtMoney = (n) => (n === null || n === undefined || n === "" ? "" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const isUrl = (s) => { try { const u = new URL(s); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; } };

  const role = () => db.settings.role;
  const canEdit = () => role() === "Admin" || role() === "Editor";
  const isAdmin = () => role() === "Admin";
  const userName = () => ({ Admin: "Admin User", Editor: "Editor User", Viewer: "Viewer User" }[role()]);

  const find = (table, id) => db[table].find((x) => x.id === id);
  const nameOf = (table, id) => (find(table, id) || {}).name || "";
  const stateName = (id) => nameOf("states", id);
  const active = (table) => db[table].filter((x) => x.active).sort((a, b) => a.name.localeCompare(b.name));

  // ------------------------------------------------------------ domain logic
  function periodStatus(p) {
    if (!p) return "Not Applicable";
    if (p.na) return "Not Applicable";
    if (p.dateFiled) return "Filed";
    const d = daysUntil(p.dueDate);
    if (d === null) return "Upcoming";
    if (d < 0) return "Overdue";
    if (d <= db.settings.dueSoonDays) return "Due Soon";
    return "Upcoming";
  }
  const periodsOf = (reqId) => db.periods.filter((p) => p.reqId === reqId).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
  function currentPeriod(reqId) {
    const ps = periodsOf(reqId);
    return ps.find((p) => !p.dateFiled && !p.na) || ps.find((p) => !p.dateFiled) || ps[ps.length - 1] || null;
  }
  const lastFiled = (reqId) => periodsOf(reqId).filter((p) => p.dateFiled).pop() || null;
  function responsible(req) {
    return req.method === "External" ? nameOf("agencies", req.agencyId) : nameOf("employees", req.employeeId);
  }

  function trackerRows() {
    return db.requirements.filter((r) => r.active).map((req) => {
      const p = currentPeriod(req.id);
      const lf = lastFiled(req.id);
      const status = periodStatus(p);
      return {
        req, p, status,
        state: stateName(req.stateId),
        entity: nameOf("entities", req.entityId),
        type: nameOf("reportTypes", req.reportTypeId),
        filer: responsible(req),
        due: p ? p.dueDate : null,
        days: status === "Not Applicable" || status === "Filed" ? null : daysUntil(p && p.dueDate),
        dateFiled: (p && p.dateFiled) || (lf && lf.dateFiled) || null,
        cost: (p && p.cost) ?? (lf && lf.cost) ?? null,
      };
    });
  }

  // ------------------------------------------------------------------ audit
  function audit(action, recordType, recordId, field, oldV, newV, summary) {
    db.audit.push({
      id: uid("au"), ts: new Date().toISOString().slice(0, 19), user: userName(),
      action, recordType, recordId, field: field || "", oldV: oldV ?? "", newV: newV ?? "", summary: summary || "",
    });
  }
  const REQ_FIELDS = {
    stateId: ["State", (v) => stateName(v), "Record Modified"],
    entityId: ["Entity", (v) => nameOf("entities", v), "Record Modified"],
    reportTypeId: ["Report Type", (v) => nameOf("reportTypes", v), "Record Modified"],
    regId: ["Entity/Registration ID", (v) => v, "Record Modified"],
    method: ["Internal/External", (v) => v, "Responsible Party Changed"],
    employeeId: ["Report Filed By", (v) => nameOf("employees", v), "Responsible Party Changed"],
    agencyId: ["External Agency", (v) => nameOf("agencies", v), "Responsible Party Changed"],
    freq: ["Frequency (months)", (v) => v, "Record Modified"],
    webLink: ["Web Link", (v) => v, "Record Modified"],
    comments: ["Comments", (v) => v, "Record Modified"],
  };
  const PERIOD_FIELDS = {
    dueDate: ["Due Date", fmtDate, "Due Date Updated"],
    dateFiled: ["Date Filed", fmtDate, "Filing Date Updated"],
    cost: ["Cost", fmtMoney, "Record Modified"],
    filedById: ["Filed By", (v) => nameOf("employees", v), "Responsible Party Changed"],
    na: ["Not Applicable", (v) => (v ? "Yes" : "No"), "Filing Status Changed"],
    notes: ["Period Notes", (v) => v, "Record Modified"],
  };
  function diffAudit(map, recordType, recordId, before, after) {
    Object.entries(map).forEach(([k, [label, fmt, action]]) => {
      const a = before[k] ?? "", b = after[k] ?? "";
      if (String(a) !== String(b)) audit(action, recordType, recordId, label, fmt(a), fmt(b));
    });
  }
  function updatePeriod(p, changes) {
    const before = { ...p }, statusBefore = periodStatus(p);
    Object.assign(p, changes);
    diffAudit(PERIOD_FIELDS, "Filing Period", p.id, before, p);
    const statusAfter = periodStatus(p);
    if (statusBefore !== statusAfter) audit("Filing Status Changed", "Filing Period", p.id, "Filing Status", statusBefore, statusAfter);
  }

  // ------------------------------------------------------- reminder engine
  function reminderKey(days) {
    if (days < 0) return "Overdue";
    const t = [...db.settings.reminderDays].sort((a, b) => a - b).find((x) => days <= x);
    return t !== undefined ? `${t}-day` : null;
  }
  function runReminderJob(manual) {
    let sent = 0;
    trackerRows().forEach((row) => {
      if (!row.p || row.status === "Filed" || row.status === "Not Applicable" || row.days === null) return;
      const key = reminderKey(row.days);
      if (!key) return;
      if (db.notifications.some((n) => n.periodId === row.p.id && n.key === key)) return;
      const to = [row.filer || "(unassigned)", db.settings.adminRecipient].filter(Boolean);
      const subject = key === "Overdue"
        ? `OVERDUE: ${row.state} ${row.type} - ${row.entity} (due ${fmtDate(row.due)})`
        : `Reminder (${key}): ${row.state} ${row.type} - ${row.entity} due ${fmtDate(row.due)}`;
      const body = [
        `State: ${row.state}`, `Entity: ${row.entity}${row.req.regId ? " (ID " + row.req.regId + ")" : ""}`,
        `Report type: ${row.type}`, `Due date: ${fmtDate(row.due)} (${row.days} days)`,
        `Responsible: ${row.filer} [${row.req.method}]`, row.req.webLink ? `Filing portal: ${row.req.webLink}` : "",
      ].filter(Boolean).join("\n");
      db.notifications.push({ id: uid("nt"), periodId: row.p.id, reqId: row.req.id, key, to, subject, body, sentAt: new Date().toISOString().slice(0, 19), asOf: todayISO() });
      sent++;
    });
    save();
    if (manual) toast(sent ? `Reminder job sent ${sent} notification(s)` : "Reminder job ran - nothing new to send");
    return sent;
  }

  // ---------------------------------------------------------------- render
  const VIEW_TITLES = { dashboard: "Dashboard", tracker: "Tracker", alerts: "Alerts & Notifications", audit: "Audit History", admin: "Administration" };
  function render() {
    $$("#nav button").forEach((b) => b.classList.toggle("active", b.dataset.view === ui.view));
    $("#roleSelect").value = role();
    $("#userName").textContent = userName();
    $("#avatar").textContent = userName().split(" ").map((w) => w[0]).join("");
    $("#crumb").textContent = VIEW_TITLES[ui.view];
    const asof = $("#asofLabel");
    asof.textContent = db.settings.asOf ? `Simulated date · ${fmtDate(db.settings.asOf)}` : `Today · ${fmtDate(todayISO())}`;
    asof.classList.toggle("sim", !!db.settings.asOf);
    const rows = trackerRows();
    const attention = rows.filter((r) => r.status === "Overdue" || (r.days !== null && r.days >= 0 && r.days <= 10)).length;
    $("#badgeAlerts").textContent = attention || "";
    $("#badgeTracker").textContent = rows.length || "";
    const flagged = db.requirements.filter((r) => r.active && r.flags && r.flags.length).length;
    $("#badgeAdmin").textContent = isAdmin() && flagged ? flagged : "";
    const views = { dashboard: renderDashboard, tracker: renderTracker, alerts: renderAlerts, audit: renderAudit, admin: renderAdmin };
    views[ui.view]();
  }

  function chip(status) { return `<span class="chip ${STATUS_CLASS[status]}">${esc(status)}</span>`; }
  function daysCell(days) {
    if (days === null || days === undefined) return `<span class="muted">N/A</span>`;
    const cls = days < 0 ? "neg" : days <= db.settings.dueSoonDays ? "soon" : "";
    return `<span class="days ${cls}">${days}</span>`;
  }

  // ---------- Dashboard
  function renderDashboard() {
    const rows = trackerRows();
    const by = (s) => rows.filter((r) => r.status === s).length;
    const in10 = rows.filter((r) => r.days !== null && r.days >= 0 && r.days <= 10).length;
    const upcoming90 = rows.filter((r) => r.days !== null && r.days >= 0 && r.days <= 90).sort((a, b) => a.days - b.days);
    const overdue = rows.filter((r) => r.status === "Overdue").sort((a, b) => a.days - b.days);
    const flagged = db.requirements.filter((r) => r.active && r.flags && r.flags.length);

    // filings by month (next 12 months)
    const months = [];
    const start = todayISO().slice(0, 7) + "-01";
    for (let i = 0; i < 12; i++) months.push(addMonths(start, i).slice(0, 7));
    const perMonth = months.map((m) => rows.filter((r) => r.due && r.due.startsWith(m) && r.status !== "Filed" && r.status !== "Not Applicable").length);
    const maxM = Math.max(1, ...perMonth);

    const tile = (cls, status, label, foot, icon) => `<div class="tile ${cls}" data-filter="${status}"><div class="tile-top"><span class="tile-ico">${icon}</span><span class="l">${label}</span></div><div class="n">${by(status)}</div><div class="tile-foot">${foot}</div></div>`;
    $("#app").innerHTML = `
      <div class="page-head">
        <div><h1>Dashboard</h1><div class="sub">${rows.length} active filing requirements across ${new Set(rows.map((r) => r.state)).size} states and ${new Set(rows.map((r) => r.entity)).size} entities</div></div>
        <div class="btn-row">
          <button class="btn" data-go="tracker">Open tracker</button>
          ${canEdit() ? `<button class="btn primary" data-act="new">+ New requirement</button>` : ""}
        </div>
      </div>
      <div class="tiles">
        ${tile("bad", "Overdue", "Overdue", "Past due date, not filed", `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>`)}
        ${tile("warn", "Due Soon", "Due soon", `Within ${db.settings.dueSoonDays} days · ${in10} within 10`, `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>`)}
        ${tile("info", "Upcoming", "Upcoming", `More than ${db.settings.dueSoonDays} days away`, `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`)}
        ${tile("ok", "Filed", "Filed", "Current period complete", `<svg viewBox="0 0 24 24"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m22 4-10 10.01-3-3"/></svg>`)}
        ${tile("na", "Not Applicable", "Not applicable", "Filed with tax return / N/A", `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>`)}
      </div>
      <div class="grid-2">
        <div class="panel">
          <div class="panel-head"><h2>Due in the next 90 days</h2><span class="muted">${upcoming90.length} filings</span></div>
          ${upcoming90.length ? `<div class="panel-scroll"><table><thead><tr><th>Due</th><th>Days</th><th>State</th><th>Entity</th><th>Report</th><th>Responsible</th></tr></thead><tbody>
            ${upcoming90.map((r) => `<tr data-req="${r.req.id}"><td class="date">${fmtDate(r.due)}</td><td>${daysCell(r.days)}</td><td class="cell-strong">${esc(r.state)}</td><td>${esc(r.entity)}</td><td>${esc(r.type)}</td><td>${esc(r.filer)}</td></tr>`).join("")}
          </tbody></table></div>` : `<div class="empty">Nothing due in the next 90 days.</div>`}
        </div>
        <div class="stack">
          <div class="panel">
            <div class="panel-head"><h2>Open filings by due month</h2><span class="muted">Next 12 months</span></div>
            <div class="bars">
              ${perMonth.map((n, i) => `<div class="bar-col" title="${n} due in ${months[i]}">
                <span class="v">${n || ""}</span>
                <div class="b ${n ? "" : "zero"}" style="height:${Math.max(3, (n / maxM) * 120)}px"></div>
                <span class="m">${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+months[i].slice(5) - 1]}</span></div>`).join("")}
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h2>Overdue</h2><span class="muted">${overdue.length}</span></div>
            ${overdue.length ? overdue.map((r) => `<div class="alert-item" data-req="${r.req.id}" style="cursor:pointer"><div class="alert-icon bad">!</div><div><b>${esc(r.state)} · ${esc(r.type)}</b><div class="muted">${esc(r.entity)} · due ${fmtDate(r.due)} (${-r.days} days ago) · ${esc(r.filer)}</div></div></div>`).join("") : `<div class="muted">No overdue filings.</div>`}
          </div>
          <div class="panel">
            <div class="panel-head"><h2>Data needing review</h2><span class="muted">From Excel migration</span></div>
            ${flagged.length ? flagged.map((r) => `<div class="alert-item" data-req="${r.id}" style="cursor:pointer"><div class="alert-icon warn">?</div><div><b>${esc(stateName(r.stateId))} · ${esc(nameOf("reportTypes", r.reportTypeId))}</b><div class="muted">${r.flags.map(esc).join(" · ")}</div></div></div>`).join("") : `<div class="muted">All migration flags resolved.</div>`}
          </div>
        </div>
      </div>`;
    $$("[data-filter]").forEach((el) => el.onclick = () => { Object.assign(ui.tracker, { status: el.dataset.filter, q: "", state: "", entity: "", method: "", filer: "" }); go("tracker"); });
    bindCommon();
  }

  // ---------- Tracker (consolidated view, BR-002)
  const COLS = [
    ["state", "State"], ["entity", "Entity"], ["type", "Report Type"], ["regId", "Reg. ID"], ["method", "Int/Ext"],
    ["filer", "Filed By / Agency"], ["dateFiled", "Date Filed"], ["due", "Due Date"], ["days", "Days to Due"],
    ["status", "Status"], ["cost", "Cost"], ["link", "Web Link"], ["comments", "Comments"],
  ];
  function filteredRows() {
    const f = ui.tracker;
    const q = f.q.trim().toLowerCase();
    let rows = trackerRows().filter((r) =>
      (!f.state || r.state === f.state) && (!f.entity || r.entity === f.entity) && (!f.status || r.status === f.status) &&
      (!f.method || r.req.method === f.method) && (!f.filer || r.filer === f.filer) &&
      (!q || [r.state, r.entity, r.type, r.req.regId, r.filer, r.req.comments].join(" ").toLowerCase().includes(q)));
    const k = f.sortKey, dir = f.sortDir;
    const val = (r) => k === "regId" ? r.req.regId : k === "method" ? r.req.method : r[k];
    rows.sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va === null || va === undefined || va === "") return 1;
      if (vb === null || vb === undefined || vb === "") return -1;
      return (typeof va === "number" ? va - vb : String(va).localeCompare(String(vb))) * dir;
    });
    return rows;
  }
  function renderTracker() {
    const f = ui.tracker;
    const rows = filteredRows();
    const all = trackerRows();
    const opts = (vals, cur) => [...new Set(vals)].filter(Boolean).sort().map((v) => `<option ${v === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
    $("#app").innerHTML = `
      <div class="page-head">
        <div><h1>Annual Report Tracker</h1><div class="sub">One row per filing requirement, showing its current period. Click a row for details, history and audit.</div></div>
        <div class="btn-row">
          <button class="btn" data-act="export">Export CSV</button>
          ${canEdit() ? `<button class="btn primary" data-act="new">+ New requirement</button>` : ""}
        </div>
      </div>
      <div class="filters">
        <input type="search" id="fq" placeholder="Search state, entity, ID, filer, comments…" value="${esc(f.q)}">
        <select id="fstate"><option value="">All states</option>${opts(all.map((r) => r.state), f.state)}</select>
        <select id="fentity"><option value="">All entities</option>${opts(all.map((r) => r.entity), f.entity)}</select>
        <select id="fstatus"><option value="">All statuses</option>${STATUSES.map((s) => `<option ${s === f.status ? "selected" : ""}>${s}</option>`).join("")}</select>
        <select id="fmethod"><option value="">Internal & External</option>${["Internal", "External"].map((s) => `<option ${s === f.method ? "selected" : ""}>${s}</option>`).join("")}</select>
        <select id="ffiler"><option value="">All responsible</option>${opts(all.map((r) => r.filer), f.filer)}</select>
        <button class="btn small" id="fclear">Clear</button>
        <span class="count">${rows.length} of ${all.length} records</span>
      </div>
      <div class="table-wrap"><table class="grid">
        <thead><tr>${COLS.map(([k, l]) => {
          const sortable = !["link", "comments"].includes(k);
          const arrow = f.sortKey === k ? (f.sortDir > 0 ? " ▲" : " ▼") : "";
          return `<th class="${sortable ? "sortable" : ""}" data-sort="${sortable ? k : ""}">${l}${arrow}</th>`;
        }).join("")}</tr></thead>
        <tbody>${rows.length ? rows.map((r) => `
          <tr data-req="${r.req.id}" class="row-${STATUS_CLASS[r.status]}">
            <td class="cell-strong">${esc(r.state)}</td>
            <td>${esc(r.entity)}${r.req.flags && r.req.flags.length ? ` <span class="flag" title="${esc(r.req.flags.join("\n"))}">⚠</span>` : ""}</td>
            <td class="wrap">${esc(r.type)}</td>
            <td>${esc(r.req.regId)}</td>
            <td><span class="tag ${r.req.method === "External" ? "ext" : ""}">${esc(r.req.method)}</span></td>
            <td>${esc(r.filer)}</td>
            <td class="date">${fmtDate(r.dateFiled)}</td>
            <td class="date">${fmtDate(r.due)}</td>
            <td class="num">${daysCell(r.days)}</td>
            <td>${chip(r.status)}</td>
            <td class="num">${fmtMoney(r.cost)}</td>
            <td>${r.req.webLink ? `<a href="${esc(r.req.webLink)}" target="_blank" rel="noopener" data-stop>Portal ↗</a>` : ""}</td>
            <td><div class="trunc" title="${esc(r.req.comments)}">${esc(r.req.comments)}</div></td>
          </tr>`).join("") : `<tr><td colspan="${COLS.length}" class="empty">No records match these filters.</td></tr>`}
        </tbody></table></div>`;

    const bindF = (id, key, ev = "change") => $(id).addEventListener(ev, (e) => { f[key] = e.target.value; renderTracker(); if (key === "q") { const i = $("#fq"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
    bindF("#fq", "q", "input"); bindF("#fstate", "state"); bindF("#fentity", "entity"); bindF("#fstatus", "status"); bindF("#fmethod", "method"); bindF("#ffiler", "filer");
    $("#fclear").onclick = () => { Object.assign(f, { q: "", state: "", entity: "", status: "", method: "", filer: "" }); renderTracker(); };
    $$("th[data-sort]").forEach((th) => th.dataset.sort && (th.onclick = () => { const k = th.dataset.sort; f.sortDir = f.sortKey === k ? -f.sortDir : 1; f.sortKey = k; renderTracker(); }));
    bindCommon();
  }

  function exportCsv() {
    const rows = filteredRows();
    const head = ["State", "Entity", "Report Type", "Entity/Registration ID", "Internal/External", "External Agency", "Report Filed By", "Date Filed", "Due Date", "Days to Due", "Status", "Cost", "Web Link", "Comments"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [head.map(q).join(",")].concat(rows.map((r) => [
      r.state, r.entity, r.type, r.req.regId, r.req.method, nameOf("agencies", r.req.agencyId), nameOf("employees", r.req.employeeId),
      r.dateFiled || "", r.due || "", r.days ?? "N/A", r.status, r.cost ?? "", r.req.webLink, r.req.comments,
    ].map(q).join(",")));
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `annual-report-tracking-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ---------- Alerts (BR-006)
  function renderAlerts() {
    const rows = trackerRows().filter((r) => r.days !== null && r.status !== "Filed" && r.status !== "Not Applicable");
    const groups = [
      ["Overdue", "bad", rows.filter((r) => r.days < 0)],
      ["Due within 10 days", "warn", rows.filter((r) => r.days >= 0 && r.days <= 10)],
      ["Due within 30 days", "info", rows.filter((r) => r.days > 10 && r.days <= 30)],
    ];
    const notes = [...db.notifications].reverse();
    $("#app").innerHTML = `
      <div class="page-head">
        <div><h1>Alerts & Notifications</h1><div class="sub">Reminders go out at ${db.settings.reminderDays.slice().sort((a, b) => b - a).join(" and ")} days before the due date, and again once a filing is overdue. Each alert is sent once per filing period.</div></div>
        <div class="btn-row">${isAdmin() ? `<button class="btn primary" id="runJob">Run daily reminder job now</button>` : ""}</div>
      </div>
      <div class="banner">In production this job runs automatically every day and sends email (or Teams) messages. In this sample the "emails" are recorded below so you can see what would be sent. To test, change the <b>As-of date</b> under Admin → Settings.</div>
      <div class="grid-2">
        <div class="panel">
          <h2>Records needing attention</h2>
          ${groups.map(([title, cls, list]) => `<h3>${title} (${list.length})</h3>${list.length ? list.sort((a, b) => a.days - b.days).map((r) => `
            <div class="alert-item" data-req="${r.req.id}" style="cursor:pointer"><div class="alert-icon ${cls}">${r.days < 0 ? "!" : r.days}</div>
            <div><b>${esc(r.state)} · ${esc(r.type)}</b><div class="muted">${esc(r.entity)} · due ${fmtDate(r.due)} · ${esc(r.filer)} (${esc(r.req.method)})</div></div></div>`).join("") : `<div class="muted">None</div>`}`).join("")}
        </div>
        <div class="panel">
          <h2>Notification log (${notes.length})</h2>
          ${notes.length ? notes.slice(0, 100).map((n) => `
            <div class="alert-item"><div class="alert-icon ${n.key === "Overdue" ? "bad" : n.key.startsWith("10") ? "warn" : "info"}">✉</div>
            <div style="flex:1"><b>${esc(n.subject)}</b><div class="muted">To: ${esc(n.to.join(", "))} · sent ${esc(n.sentAt.replace("T", " "))} · as-of ${fmtDate(n.asOf)}</div>
            <div class="email-preview">${esc(n.body)}</div></div></div>`).join("") : `<div class="muted">No notifications sent yet.</div>`}
        </div>
      </div>`;
    const b = $("#runJob");
    if (b) b.onclick = () => { runReminderJob(true); renderAlerts(); };
    bindCommon();
  }

  // ---------- Audit (BR-010)
  function describeRecord(type, id) {
    if (type === "Requirement") { const r = find("requirements", id); return r ? `${stateName(r.stateId)} · ${nameOf("reportTypes", r.reportTypeId)} · ${nameOf("entities", r.entityId)}` : id; }
    if (type === "Filing Period") { const p = find("periods", id); return p ? `${describeRecord("Requirement", p.reqId)} · period ${p.label}` : id; }
    return type;
  }
  function renderAudit() {
    const f = ui.audit;
    const actions = [...new Set(db.audit.map((a) => a.action))].sort();
    const q = f.q.toLowerCase();
    const list = [...db.audit].reverse().filter((a) => (!f.action || a.action === f.action) &&
      (!q || [a.user, a.action, a.field, a.oldV, a.newV, a.summary, describeRecord(a.recordType, a.recordId)].join(" ").toLowerCase().includes(q)));
    $("#app").innerHTML = `
      <div class="page-head"><div><h1>Audit History</h1><div class="sub">Every change to a filing record: what changed, the old and new values, who made it and when.</div></div></div>
      <div class="filters">
        <input type="search" id="aq" placeholder="Search…" value="${esc(f.q)}">
        <select id="aaction"><option value="">All change types</option>${actions.map((a) => `<option ${a === f.action ? "selected" : ""}>${esc(a)}</option>`).join("")}</select>
        <span class="count">${list.length} entries</span>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Date & time</th><th>User</th><th>Change type</th><th>Record</th><th>Field</th><th>Old value</th><th>New value</th><th>Note</th></tr></thead>
        <tbody>${list.slice(0, 500).map((a) => `<tr ${a.recordType === "Requirement" ? `data-req="${a.recordId}"` : a.recordType === "Filing Period" && find("periods", a.recordId) ? `data-req="${find("periods", a.recordId).reqId}"` : ""}>
          <td style="white-space:nowrap">${esc(a.ts.replace("T", " "))}</td><td>${esc(a.user)}</td><td>${esc(a.action)}</td>
          <td>${esc(describeRecord(a.recordType, a.recordId))}</td><td>${esc(a.field)}</td>
          <td><div class="trunc">${esc(a.oldV)}</div></td><td><div class="trunc">${esc(a.newV)}</div></td><td>${esc(a.summary)}</td></tr>`).join("")}
        </tbody></table></div>`;
    $("#aq").addEventListener("input", (e) => { f.q = e.target.value; renderAudit(); const i = $("#aq"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); });
    $("#aaction").onchange = (e) => { f.action = e.target.value; renderAudit(); };
    bindCommon();
  }

  // ---------- Admin (BR-009)
  const REF_TABLES = {
    entities: ["Entities", "entities"],
    reportTypes: ["Report Types", "reportTypes"],
    employees: ["SOFIE Employees (Filed By)", "employees"],
    agencies: ["External Agencies", "agencies"],
    states: ["States", "states"],
  };
  function renderAdmin() {
    if (!isAdmin()) {
      $("#app").innerHTML = `<div class="panel empty">Only administrators can maintain reference data and settings. Switch the role to <b>Admin</b> in the top-right corner.</div>`;
      return;
    }
    const tab = ui.adminTab;
    let body = "";
    if (REF_TABLES[tab]) {
      const [title, table] = REF_TABLES[tab];
      const items = [...db[table]].sort((a, b) => a.name.localeCompare(b.name));
      const usage = (id) => db.requirements.filter((r) => r.active && [r.stateId, r.entityId, r.reportTypeId, r.employeeId, r.agencyId].includes(id)).length;
      body = `<h2>${title}</h2>
        <div class="inline-add"><input id="newRef" placeholder="Add a new ${title.toLowerCase().replace(/s$/, "").replace(/ies$/, "y")}…">
          ${tab === "reportTypes" ? `<select id="newFreq"><option value="12">Annual</option><option value="24">Biennial</option><option value="48">Every 4 years</option></select>` : ""}
          ${tab === "states" ? `<input id="newCode" placeholder="Code" style="flex:0 0 80px">` : ""}
          <button class="btn primary" id="addRef">Add</button></div>
        <div class="table-wrap"><table><thead><tr>${tab === "states" ? "<th>Code</th>" : ""}<th>Name</th>${tab === "reportTypes" ? "<th>Default frequency</th>" : ""}<th>Used by</th><th>Status</th><th></th></tr></thead><tbody>
          ${items.map((x) => `<tr class="${x.active ? "" : "inactive"}" style="cursor:default">${tab === "states" ? `<td>${esc(x.code)}</td>` : ""}<td>${esc(x.name)}</td>
            ${tab === "reportTypes" ? `<td>${x.freq === 24 ? "Biennial" : x.freq === 48 ? "Every 4 years" : "Annual"}</td>` : ""}
            <td>${usage(x.id) || ""}</td><td>${x.active ? "Active" : "Inactive"}</td>
            <td style="text-align:right"><button class="btn small" data-rename="${x.id}">Rename</button> <button class="btn small" data-toggle="${x.id}">${x.active ? "Deactivate" : "Activate"}</button></td></tr>`).join("")}
        </tbody></table></div>
        <p class="muted">Inactive values stay on existing records but no longer appear in dropdowns. Values are never deleted, so history stays intact.</p>`;
    } else if (tab === "settings") {
      const s = db.settings;
      body = `<h2>Settings</h2>
        <div class="form" style="max-width:640px">
          <label>Reminder days before due date <span class="hint">Comma-separated. BR-006 says 30, 10; BR-003 says 90, 60, 30 (decision D1).</span><input id="setRem" value="${esc(s.reminderDays.join(", "))}"></label>
          <label>"Due Soon" window (days)<input id="setSoon" type="number" min="1" value="${s.dueSoonDays}"></label>
          <label>Admin notification recipient<input id="setAdminTo" value="${esc(s.adminRecipient)}"></label>
          <label>As-of date (demo only) <span class="hint">Pretend today is this date so you can test statuses and alerts. Leave blank to use the real date.</span><input id="setAsOf" type="date" value="${esc(s.asOf)}"></label>
          <div class="full btn-row"><button class="btn primary" id="saveSettings">Save settings</button></div>
        </div>
        <h3>Sample data</h3>
        <p class="muted">Data is stored in this browser only. Reset reloads the original data migrated from the Excel workbook and clears all changes, notifications and audit entries made in the app.</p>
        <button class="btn danger" id="resetData">Reset sample data</button>`;
    } else if (tab === "review") {
      const flagged = db.requirements.filter((r) => r.flags && r.flags.length);
      body = `<h2>Migration review</h2><p class="muted">Rows in the Excel workbook that were changed or assumed during import. Check each one, correct the record if needed, then mark it reviewed.</p>
        <div class="table-wrap"><table><thead><tr><th>Sheet row</th><th>Record</th><th>Issues</th><th></th></tr></thead><tbody>
        ${flagged.length ? flagged.map((r) => `<tr data-req="${r.id}"><td>${r.sourceRow || ""}</td><td>${esc(describeRecord("Requirement", r.id))}</td><td>${r.flags.map(esc).join("<br>")}</td>
          <td><button class="btn small" data-reviewed="${r.id}" data-stop>Mark reviewed</button></td></tr>`).join("") : `<tr><td colspan="4" class="empty">Nothing left to review.</td></tr>`}
        </tbody></table></div>`;
    }
    $("#app").innerHTML = `
      <div class="page-head"><div><h1>Administration</h1><div class="sub">Reference data used in dropdowns, and application settings</div></div></div>
      <div class="admin-layout">
        <div class="panel side-list">
          ${Object.entries(REF_TABLES).map(([k, [t]]) => `<button data-tab="${k}" class="${tab === k ? "active" : ""}">${t}</button>`).join("")}
          <hr style="border:0;border-top:1px solid var(--line);width:100%">
          <button data-tab="review" class="${tab === "review" ? "active" : ""}">Migration review</button>
          <button data-tab="settings" class="${tab === "settings" ? "active" : ""}">Settings</button>
        </div>
        <div class="panel">${body}</div>
      </div>`;
    $$("[data-tab]").forEach((b) => b.onclick = () => { ui.adminTab = b.dataset.tab; renderAdmin(); });

    if (REF_TABLES[tab]) {
      const table = REF_TABLES[tab][1];
      $("#addRef").onclick = () => {
        const name = $("#newRef").value.trim();
        if (!name) return;
        if (db[table].some((x) => x.name.toLowerCase() === name.toLowerCase())) return toast("That value already exists");
        const item = { id: uid(table.slice(0, 2)), name, active: true };
        if (tab === "reportTypes") item.freq = +$("#newFreq").value;
        if (tab === "states") item.code = ($("#newCode").value || name.slice(0, 2)).toUpperCase();
        db[table].push(item);
        audit("Reference Data Changed", REF_TABLES[tab][0], item.id, "Name", "", name, "Added");
        save(); renderAdmin();
      };
      $$("[data-rename]").forEach((b) => b.onclick = () => {
        const item = find(table, b.dataset.rename);
        const name = prompt("New name", item.name);
        if (!name || name.trim() === item.name) return;
        audit("Reference Data Changed", REF_TABLES[tab][0], item.id, "Name", item.name, name.trim(), "Renamed");
        item.name = name.trim(); save(); renderAdmin();
      });
      $$("[data-toggle]").forEach((b) => b.onclick = () => {
        const item = find(table, b.dataset.toggle);
        item.active = !item.active;
        audit("Reference Data Changed", REF_TABLES[tab][0], item.id, "Status", item.active ? "Inactive" : "Active", item.active ? "Active" : "Inactive", item.name);
        save(); renderAdmin();
      });
    }
    if (tab === "settings") {
      $("#saveSettings").onclick = () => {
        const rem = $("#setRem").value.split(",").map((x) => parseInt(x, 10)).filter((n) => n > 0);
        if (!rem.length) return toast("Enter at least one reminder day");
        db.settings.reminderDays = [...new Set(rem)].sort((a, b) => b - a);
        db.settings.dueSoonDays = Math.max(1, parseInt($("#setSoon").value, 10) || 30);
        db.settings.adminRecipient = $("#setAdminTo").value.trim();
        db.settings.asOf = $("#setAsOf").value;
        save(); runReminderJob(false); toast("Settings saved"); render();
      };
      $("#resetData").onclick = () => {
        if (!confirm("Reset all data back to the original Excel import? Changes made in the app will be lost.")) return;
        db = freshDb(); save(); runReminderJob(false); toast("Sample data reset"); render();
      };
    }
    if (tab === "review") {
      $$("[data-reviewed]").forEach((b) => b.onclick = (e) => {
        e.stopPropagation();
        const r = find("requirements", b.dataset.reviewed);
        audit("Record Modified", "Requirement", r.id, "Migration flags", r.flags.join("; "), "", "Marked reviewed");
        r.flags = []; save(); renderAdmin();
      });
    }
    bindCommon();
  }

  // ---------------------------------------------------------- detail drawer
  let drawerTab = "details";
  function openDrawer(reqId, tab) {
    const req = find("requirements", reqId);
    if (!req) return;
    if (tab) drawerTab = tab;
    const p = currentPeriod(req.id);
    const status = periodStatus(p);
    const days = status === "Filed" || status === "Not Applicable" ? null : daysUntil(p && p.dueDate);
    const lf = lastFiled(req.id);
    const periods = periodsOf(req.id).slice().reverse();
    const periodIds = new Set(periods.map((x) => x.id));
    const aud = db.audit.filter((a) => (a.recordType === "Requirement" && a.recordId === req.id) || (a.recordType === "Filing Period" && periodIds.has(a.recordId))).reverse();

    let body = "";
    if (drawerTab === "details") {
      body = `
        <h3>A. Report information</h3>
        <dl class="kv">
          <dt>State</dt><dd>${esc(stateName(req.stateId))}</dd>
          <dt>Entity</dt><dd>${esc(nameOf("entities", req.entityId))}</dd>
          <dt>Report Type</dt><dd>${esc(nameOf("reportTypes", req.reportTypeId))}</dd>
          <dt>Entity/Registration ID</dt><dd>${esc(req.regId) || '<span class="muted">-</span>'}</dd>
          <dt>Internal or External</dt><dd><span class="tag ${req.method === "External" ? "ext" : ""}">${esc(req.method)}</span></dd>
          ${req.method === "External" ? `<dt>External Agency</dt><dd>${esc(nameOf("agencies", req.agencyId))}</dd>` : `<dt>Report Filed By</dt><dd>${esc(nameOf("employees", req.employeeId))}</dd>`}
          <dt>Filing frequency</dt><dd>${req.freq === 12 ? "Annual" : req.freq === 24 ? "Biennial" : `Every ${req.freq} months`}</dd>
        </dl>
        <h3>B. Filing information (current period ${esc(p ? p.label : "")})</h3>
        <dl class="kv">
          <dt>Date Filed</dt><dd>${p && p.dateFiled ? fmtDate(p.dateFiled) : lf ? `<span class="muted">Last filed ${fmtDate(lf.dateFiled)}</span>` : "-"}</dd>
          <dt>Due Date</dt><dd>${fmtDate(p && p.dueDate) || "-"}</dd>
          <dt>Days to Expire/Due</dt><dd>${daysCell(days)} <span class="muted">(calculated as Due Date − today)</span></dd>
          <dt>Filing Status</dt><dd>${chip(status)}</dd>
          <dt>Cost</dt><dd>${fmtMoney(p && p.cost) || (lf && lf.cost ? `<span class="muted">Last paid ${fmtMoney(lf.cost)}</span>` : "-")}</dd>
        </dl>
        <h3>C. Filing access & supporting information</h3>
        <dl class="kv">
          <dt>Web Link</dt><dd>${req.webLink ? `<a href="${esc(req.webLink)}" target="_blank" rel="noopener">${esc(req.webLink)}</a>` : "-"}</dd>
          <dt>Comments</dt><dd class="comments">${esc(req.comments) || "-"}</dd>
        </dl>
        ${req.flags && req.flags.length ? `<div class="flags"><b>Migration notes. Please review:</b><ul>${req.flags.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}`;
    } else if (drawerTab === "history") {
      body = `<p class="muted">Each filing period is kept permanently (BR-007). Filing a report closes its period and opens the next one.</p>
        <table><thead><tr><th>Period</th><th>Due Date</th><th>Date Filed</th><th>Filed By</th><th>Cost</th><th>Status</th><th></th></tr></thead><tbody>
        ${periods.map((x) => `<tr style="cursor:default"><td>${esc(x.label)}</td><td>${fmtDate(x.dueDate)}</td><td>${fmtDate(x.dateFiled)}</td><td>${esc(nameOf("employees", x.filedById))}</td><td>${fmtMoney(x.cost)}</td><td>${chip(periodStatus(x))}</td>
          <td>${canEdit() ? `<button class="btn small" data-editperiod="${x.id}">Edit</button>` : ""}</td></tr>`).join("")}
        </tbody></table>`;
    } else {
      body = aud.length ? `<table><thead><tr><th>When</th><th>User</th><th>Change</th><th>Field</th><th>Old → New</th></tr></thead><tbody>
        ${aud.map((a) => `<tr style="cursor:default"><td style="white-space:nowrap">${esc(a.ts.replace("T", " "))}</td><td>${esc(a.user)}</td><td>${esc(a.action)}</td><td>${esc(a.field)}</td>
          <td>${a.oldV || a.newV ? `${esc(a.oldV) || "<i>blank</i>"} → ${esc(a.newV) || "<i>blank</i>"}` : esc(a.summary)}</td></tr>`).join("")}</tbody></table>` : `<div class="muted">No changes recorded.</div>`;
    }

    const d = $("#drawer");
    d.innerHTML = `
      <div class="drawer-head">
        <div><div class="muted">${esc(stateName(req.stateId))} · ${esc(nameOf("entities", req.entityId))}</div>
          <h2 style="margin:2px 0 6px">${esc(nameOf("reportTypes", req.reportTypeId))}</h2>${chip(status)}</div>
        <button class="btn" id="closeDrawer" aria-label="Close">✕</button>
      </div>
      <div class="drawer-body">
        ${canEdit() ? `<div class="btn-row" style="margin-top:14px">
          ${p && !p.dateFiled && !p.na ? `<button class="btn primary" id="dMarkFiled">✓ Mark as filed</button>` : ""}
          <button class="btn" id="dEdit">Edit requirement</button>
          ${p && !p.dateFiled ? `<button class="btn" id="dNA">${p.na ? "Mark applicable" : "Mark not applicable"}</button>` : ""}
          <button class="btn danger" id="dArchive">Archive</button>
        </div>` : `<div class="banner" style="margin-top:14px">Read-only access (Viewer role).</div>`}
        <div class="tabs">
          <button data-dtab="details" class="${drawerTab === "details" ? "active" : ""}">Details</button>
          <button data-dtab="history" class="${drawerTab === "history" ? "active" : ""}">Filing history (${periods.length})</button>
          <button data-dtab="audit" class="${drawerTab === "audit" ? "active" : ""}">Audit (${aud.length})</button>
        </div>
        ${body}
      </div>`;
    d.classList.remove("hidden");
    d.dataset.req = req.id;
    $("#closeDrawer").onclick = closeDrawer;
    $$("[data-dtab]", d).forEach((b) => b.onclick = () => openDrawer(req.id, b.dataset.dtab));
    $$("[data-editperiod]", d).forEach((b) => b.onclick = () => periodForm(b.dataset.editperiod));
    if (canEdit()) {
      const mf = $("#dMarkFiled"); if (mf) mf.onclick = () => markFiledForm(req.id);
      $("#dEdit").onclick = () => requirementForm(req.id);
      const na = $("#dNA"); if (na) na.onclick = () => { updatePeriod(p, { na: !p.na }); save(); refresh(); toast(p.na ? "Marked Not Applicable" : "Marked applicable"); };
      $("#dArchive").onclick = () => {
        if (!confirm("Archive this requirement? It will be hidden from the tracker, but its history and audit trail are kept.")) return;
        req.active = false; audit("Record Modified", "Requirement", req.id, "Active", "Yes", "No", "Archived");
        save(); closeDrawer(); render(); toast("Requirement archived");
      };
    }
  }
  function closeDrawer() { $("#drawer").classList.add("hidden"); delete $("#drawer").dataset.req; }
  function refresh() {
    render();
    const id = $("#drawer").dataset.req;
    if (id && !$("#drawer").classList.contains("hidden")) openDrawer(id);
  }

  // ------------------------------------------------------------------ modals
  function openModal(title, bodyHtml, onSave, saveLabel = "Save") {
    const m = $("#modal");
    m.innerHTML = `<div class="modal-card"><div class="modal-head">${esc(title)}</div><div class="modal-body">${bodyHtml}</div>
      <div class="modal-foot"><button class="btn" id="mCancel">Cancel</button><button class="btn primary" id="mSave">${esc(saveLabel)}</button></div></div>`;
    m.classList.remove("hidden");
    $("#mCancel").onclick = closeModal;
    $("#mSave").onclick = () => { if (onSave() !== false) closeModal(); };
    m.onclick = (e) => { if (e.target === m) closeModal(); };
    const first = $("input,select,textarea", m); if (first) first.focus();
  }
  function closeModal() { $("#modal").classList.add("hidden"); $("#modal").innerHTML = ""; }
  const options = (table, cur, placeholder = "Select…") =>
    `<option value="">${placeholder}</option>` + db[table].filter((x) => x.active || x.id === cur).sort((a, b) => a.name.localeCompare(b.name))
      .map((x) => `<option value="${x.id}" ${x.id === cur ? "selected" : ""}>${esc(x.name)}${x.active ? "" : " (inactive)"}</option>`).join("");
  function setErr(id, msg) {
    const el = $("#" + id), er = $(`[data-err="${id}"]`);
    if (el) el.classList.toggle("invalid", !!msg);
    if (er) er.textContent = msg || "";
    return !msg;
  }

  // ---------- create / edit requirement (BR-003, BR-004)
  function requirementForm(reqId) {
    const req = reqId ? find("requirements", reqId) : { method: "Internal", freq: 12, regId: "", webLink: "", comments: "" };
    const isNew = !reqId;
    openModal(isNew ? "New filing requirement" : "Edit filing requirement", `
      <div class="form">
        <fieldset><legend>Report information</legend>
          <label>State <span class="req">*</span><select id="fState">${options("states", req.stateId)}</select><span class="err" data-err="fState"></span></label>
          <label>Entity <span class="req">*</span><select id="fEntity">${options("entities", req.entityId)}</select><span class="err" data-err="fEntity"></span></label>
          <label>Report Type <span class="req">*</span><select id="fType">${options("reportTypes", req.reportTypeId)}</select><span class="err" data-err="fType"></span></label>
          <label>Entity/Registration ID <span class="hint">Optional</span><input id="fReg" value="${esc(req.regId)}"></label>
          <label class="full">Internal or External <span class="req">*</span>
            <div class="radio-row">
              <label><input type="radio" name="fMethod" value="Internal" ${req.method === "Internal" ? "checked" : ""}> Internal (filed by SOFIE)</label>
              <label><input type="radio" name="fMethod" value="External" ${req.method === "External" ? "checked" : ""}> External (agency/provider)</label>
            </div></label>
          <label id="wrapEmp">Report Filed By <span class="req">*</span><select id="fEmp">${options("employees", req.employeeId)}</select><span class="err" data-err="fEmp"></span></label>
          <label id="wrapAg">External Agency Name <span class="req">*</span><select id="fAg">${options("agencies", req.agencyId)}</select><span class="err" data-err="fAg"></span></label>
          <label>Filing frequency<select id="fFreq">${[[12, "Annual"], [24, "Biennial"], [48, "Every 4 years"]].map(([v, l]) => `<option value="${v}" ${+req.freq === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        </fieldset>
        ${isNew ? `<fieldset><legend>First filing period</legend>
          <label>Due Date <span class="req">*</span><input type="date" id="fDue"><span class="err" data-err="fDue"></span></label>
          <label>Days to Expire/Due <span class="hint">Calculated, read-only</span><input id="fDays" readonly></label>
          <label>Cost <span class="hint">Optional</span><input id="fCost" type="number" min="0" step="0.01" placeholder="0.00"><span class="err" data-err="fCost"></span></label>
        </fieldset>` : ""}
        <fieldset><legend>Filing access & supporting information</legend>
          <label class="full">Filing Portal / Web Link<input id="fLink" placeholder="https://" value="${esc(req.webLink)}"><span class="err" data-err="fLink"></span></label>
          <label class="full">Comments<textarea id="fComments" rows="4">${esc(req.comments)}</textarea></label>
        </fieldset>
      </div>`, () => {
      const method = $("input[name=fMethod]:checked").value;
      const v = {
        stateId: $("#fState").value, entityId: $("#fEntity").value, reportTypeId: $("#fType").value,
        regId: $("#fReg").value.trim(), method,
        employeeId: method === "Internal" ? $("#fEmp").value : null,
        agencyId: method === "External" ? $("#fAg").value : null,
        freq: +$("#fFreq").value, webLink: $("#fLink").value.trim(), comments: $("#fComments").value.trim(),
      };
      let ok = true;
      ok = setErr("fState", v.stateId ? "" : "State is required") && ok;
      ok = setErr("fEntity", v.entityId ? "" : "Entity is required") && ok;
      ok = setErr("fType", v.reportTypeId ? "" : "Report Type is required") && ok;
      ok = setErr("fEmp", method === "Internal" && !v.employeeId ? "Required for internal filings" : "") && ok;
      ok = setErr("fAg", method === "External" && !v.agencyId ? "Required for external filings" : "") && ok;
      ok = setErr("fLink", v.webLink && !isUrl(v.webLink) ? "Enter a valid URL starting with http:// or https://" : "") && ok;
      let due, cost;
      if (isNew) {
        due = $("#fDue").value;
        cost = $("#fCost").value;
        ok = setErr("fDue", due ? "" : "Due Date is required") && ok;
        ok = setErr("fCost", cost !== "" && (isNaN(+cost) || +cost < 0) ? "Enter a valid amount" : "") && ok;
      }
      if (ok && v.stateId && v.entityId && v.reportTypeId) {
        const dup = db.requirements.find((r) => r.active && r.id !== reqId && r.stateId === v.stateId && r.entityId === v.entityId && r.reportTypeId === v.reportTypeId);
        if (dup) { setErr("fType", "A requirement for this State + Entity + Report Type already exists"); ok = false; }
      }
      if (!ok) return false;

      if (isNew) {
        const r = { id: uid("rq"), active: true, flags: [], ...v };
        db.requirements.push(r);
        audit("Record Created", "Requirement", r.id, "", "", "", "Created in app");
        const p = { id: uid("pd"), reqId: r.id, label: due.slice(0, 4), dueDate: due, dateFiled: null, cost: cost === "" ? null : +cost, filedById: null, na: false, notes: "" };
        db.periods.push(p);
        audit("Record Created", "Filing Period", p.id, "Due Date", "", fmtDate(due), "First period");
        save(); runReminderJob(false); render(); openDrawer(r.id, "details"); toast("Requirement created");
      } else {
        const before = { ...req };
        Object.assign(req, v);
        diffAudit(REQ_FIELDS, "Requirement", req.id, before, req);
        save(); refresh(); toast("Changes saved");
      }
    });
    const syncMethod = () => {
      const m = $("input[name=fMethod]:checked").value;
      $("#wrapEmp").style.display = m === "Internal" ? "" : "none";
      $("#wrapAg").style.display = m === "External" ? "" : "none";
    };
    $$("input[name=fMethod]").forEach((r) => r.onchange = syncMethod);
    syncMethod();
    if (isNew) $("#fDue").oninput = (e) => { const d = daysUntil(e.target.value); $("#fDays").value = d === null ? "" : d; };
    $("#fType").onchange = (e) => { const t = find("reportTypes", e.target.value); if (t && t.freq && isNew) $("#fFreq").value = t.freq; };
  }

  // ---------- Mark as filed: closes period and opens the next (BR-007)
  function markFiledForm(reqId) {
    const req = find("requirements", reqId);
    const p = currentPeriod(reqId);
    const nextDue = p.dueDate ? addMonths(p.dueDate, req.freq) : "";
    openModal(`Mark as filed: ${stateName(req.stateId)} ${nameOf("reportTypes", req.reportTypeId)}`, `
      <div class="form">
        <label>Date Filed <span class="req">*</span><input type="date" id="mfDate" max="${todayISO()}" value="${todayISO()}"><span class="err" data-err="mfDate"></span></label>
        <label>Cost<input type="number" id="mfCost" min="0" step="0.01" placeholder="0.00"><span class="err" data-err="mfCost"></span></label>
        <label>Filed By<select id="mfBy">${options("employees", req.method === "Internal" ? req.employeeId : null, req.method === "External" ? "(External agency)" : "Select…")}</select></label>
        <label>Period due date<input value="${fmtDate(p.dueDate)}" readonly></label>
        <label class="full"><span><input type="checkbox" id="mfNext" checked> Create the next filing period</span></label>
        <label>Next due date <span class="hint">Suggested from the frequency (${req.freq} months). You can edit it.</span><input type="date" id="mfNextDue" value="${nextDue}"><span class="err" data-err="mfNextDue"></span></label>
        <label class="full">Notes / confirmation #<input id="mfNotes"></label>
      </div>`, () => {
      const date = $("#mfDate").value, cost = $("#mfCost").value, nd = $("#mfNextDue").value, mkNext = $("#mfNext").checked;
      let ok = true;
      ok = setErr("mfDate", !date ? "Date Filed is required" : date > todayISO() ? "Date Filed cannot be a future date" : "") && ok;
      ok = setErr("mfCost", cost !== "" && (isNaN(+cost) || +cost < 0) ? "Enter a valid amount" : "") && ok;
      ok = setErr("mfNextDue", mkNext && !nd ? "Next due date is required" : mkNext && p.dueDate && nd <= p.dueDate ? "Must be after the current due date" : "") && ok;
      if (!ok) return false;
      updatePeriod(p, { dateFiled: date, cost: cost === "" ? null : +cost, filedById: $("#mfBy").value || null, notes: $("#mfNotes").value.trim() || p.notes });
      if (mkNext) {
        const np = { id: uid("pd"), reqId, label: nd.slice(0, 4), dueDate: nd, dateFiled: null, cost: null, filedById: null, na: false, notes: "" };
        db.periods.push(np);
        audit("Record Created", "Filing Period", np.id, "Due Date", "", fmtDate(nd), "Next period opened after filing");
      }
      save(); runReminderJob(false); refresh(); toast("Filing recorded" + (mkNext ? " and next period created" : ""));
    }, "Record filing");
  }

  // ---------- edit a filing period
  function periodForm(periodId) {
    const p = find("periods", periodId);
    openModal(`Edit filing period ${p.label}`, `
      <div class="form">
        <label>Due Date<input type="date" id="pfDue" value="${esc(p.dueDate || "")}"></label>
        <label>Date Filed<input type="date" id="pfFiled" max="${todayISO()}" value="${esc(p.dateFiled || "")}"><span class="err" data-err="pfFiled"></span></label>
        <label>Cost<input type="number" id="pfCost" min="0" step="0.01" value="${p.cost ?? ""}"><span class="err" data-err="pfCost"></span></label>
        <label>Filed By<select id="pfBy">${options("employees", p.filedById, "-")}</select></label>
        <label><span><input type="checkbox" id="pfNA" ${p.na ? "checked" : ""}> Not applicable for this period</span></label>
        <label class="full">Notes<input id="pfNotes" value="${esc(p.notes)}"></label>
      </div>`, () => {
      const filed = $("#pfFiled").value, cost = $("#pfCost").value;
      let ok = true;
      ok = setErr("pfFiled", filed && filed > todayISO() ? "Date Filed cannot be a future date" : "") && ok;
      ok = setErr("pfCost", cost !== "" && (isNaN(+cost) || +cost < 0) ? "Enter a valid amount" : "") && ok;
      if (!ok) return false;
      const due = $("#pfDue").value || null;
      updatePeriod(p, { dueDate: due, dateFiled: filed || null, cost: cost === "" ? null : +cost, filedById: $("#pfBy").value || null, na: $("#pfNA").checked, notes: $("#pfNotes").value.trim() });
      if (due) p.label = due.slice(0, 4);
      save(); runReminderJob(false); refresh(); toast("Period updated");
    });
  }

  // ------------------------------------------------------------------- misc
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 2600);
  }
  function go(view) { ui.view = view; closeDrawer(); render(); window.scrollTo(0, 0); }
  function bindCommon() {
    $$("[data-req]", $("#app")).forEach((el) => el.addEventListener("click", (e) => {
      if (e.target.closest("[data-stop]")) return;
      openDrawer(el.dataset.req, "details");
    }));
    $$("[data-go]", $("#app")).forEach((el) => el.onclick = () => go(el.dataset.go));
    $$("[data-act=new]", $("#app")).forEach((el) => el.onclick = () => requirementForm(null));
    $$("[data-act=export]", $("#app")).forEach((el) => el.onclick = exportCsv);
  }

  $$("#nav button").forEach((b) => b.onclick = () => { document.body.classList.remove("nav-open"); go(b.dataset.view); });
  if (localStorage.getItem(STORE_KEY + ".collapsed") === "1") document.body.classList.add("nav-collapsed");
  $("#collapseBtn").onclick = () => {
    const c = document.body.classList.toggle("nav-collapsed");
    localStorage.setItem(STORE_KEY + ".collapsed", c ? "1" : "0");
  };
  $("#menuBtn").onclick = () => document.body.classList.add("nav-open");
  $("#scrim").onclick = () => document.body.classList.remove("nav-open");
  $("#globalSearch").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    Object.assign(ui.tracker, { q: e.target.value.trim(), state: "", entity: "", status: "", method: "", filer: "" });
    e.target.value = "";
    go("tracker");
  });
  $("#roleSelect").onchange = (e) => { db.settings.role = e.target.value; save(); closeDrawer(); render(); toast(`Now viewing as ${e.target.value}`); };
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("#modal").classList.contains("hidden")) closeModal(); else closeDrawer();
  });

  // The "daily job" runs on load, as the scheduled job would.
  runReminderJob(false);
  save();
  render();
})();
