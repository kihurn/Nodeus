"use strict";
// Device names, LLDP strings and event text come from the network: everything goes in as text, never HTML.
const $ = (id) => document.getElementById(id);

function h(tag, attrs, ...kids) {
  const [name, ...classes] = tag.split(".");
  const svg = SVG_TAGS.has(name);
  const el = svg ? document.createElementNS("http://www.w3.org/2000/svg", name) : document.createElement(name);
  if (classes.length) el.setAttribute("class", classes.join(" "));
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const SVG_TAGS = new Set(["svg", "g", "path", "circle", "rect", "text", "line", "title"]);

const ICONS = {
  overview: "M2.5 2.5h4.5v4.500H2.500zM9 2.5h4.5v4.500H9zM2.5 9h4.500v4.500H2.500zM9 9h4.500v4.500H9z",
  devices: "M2 4h12v3.500H2zM2 8.500h12V12H2zM4.500 5.750h.010M4.500 10.250h.010",
  topology: "M6.500 2h3v3h-3zM2 11h3v3H2zM11 11h3v3h-3zM8 5v3M3.500 11V8h9v3",
  campus: "M2.500 13.500h11M4 13.500V3h5v10.500M9 7h3v6.500M5.750 5.500h1.500M5.750 8h1.500M5.750 10.500h1.500",
  alerts: "M8 2a4 4 0 0 1 4 4c0 3 1.500 4.500 1.500 4.500h-11S4 9 4 6a4 4 0 0 1 4-4zM6.500 13a1.500 1.500 0 0 0 3 0",
  drift: "M2 5h9M8.500 2.500 11 5 8.500 7.500M14 11H5M7.500 8.500 5 11l2.500 2.500",
  backups: "M3 3h8l2 2v8H3zM5 3v3h5V3M5 13V9h6v4",
  logs: "M3 4h10M3 8h10M3 12h6",
  trace: "M7 2.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zM10.500 10.500 14 14",
  login: "M9 2.500h4v11H9M2.500 8H10M7.500 5.500 10 8l-2.500 2.500",
};
const icon = (name) => h("svg", { viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": "1.4",
  "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, h("path", { d: ICONS[name] }));

let S = null;            // last /api/state
let page = null;         // {update()} of the mounted page
let clockSkew = 0;       // server seconds minus browser seconds

const now = () => Date.now() / 1000 + clockSkew;
function ago(t) {
  if (!t) return "–";
  const s = Math.max(0, now() - t);
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}
const clock = (t) => new Date(t * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
// LibreNMS event times are already campus local time ("2026-12-13 00:02:00").
function eventTime(s) {
  const m = /^\d{4}-(\d\d)-(\d\d) (\d\d:\d\d)/.exec(s || "");
  return m ? `${m[2]} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m[1] - 1]} ${m[3]}` : s;
}
const SEVERITY = { 1: "ok", 4: "warn", 5: "bad" };
const place = (d) => [d.building, d.floor].filter(Boolean).join(" · ") || "Unassigned";
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const node = (id) => S.nodes.find((n) => n.id === id);
const deviceLink = (name) => {
  const d = S.devices.find((x) => x.name === name);
  return d ? h("a.mono", { href: `#devices/${d.id}` }, name) : h("span.mono", {}, name);
};

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} :
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

function table(heads, rows, empty) {
  if (!rows.length) return h("p.empty", {}, empty);
  return h("div.scroll", {}, h("table", {},
    h("thead", {}, h("tr", {}, heads.map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {}, rows)));
}
const card = (title, aside, ...body) => h("section.card", {}, h("h2", {}, title, aside ? h("small", {}, aside) : null), body);
const dot = (kind) => h(`span.dot.${kind || "off"}`, { "aria-hidden": "true" });

// ---------- shared pieces ----------
function issues() {
  if (!S) return [];
  const rows = [];
  for (const d of S.devices.filter((x) => x.status === "down")) {
    const behind = S.devices.filter((x) => x.down_behind === d.id).length;
    if (d.down_behind !== null) continue;
    rows.push({ d, tag: "bad", issue: behind ? `Down, ${behind} more behind it` : "Down", since: d.since, rank: 0 });
  }
  const driftBy = new Map();
  for (const r of S.drift || []) {
    const e = driftBy.get(r.device) || { kinds: new Set(), since: r.first_seen };
    e.kinds.add(r.kind);
    e.since = Math.min(e.since, r.first_seen);
    driftBy.set(r.device, e);
  }
  for (const [name, e] of driftBy) {
    const d = S.devices.find((x) => x.name === name) || { name };
    rows.push({ d, tag: "warn", issue: [...e.kinds].join(", "), since: e.since, rank: 1 });
  }
  return rows.sort((a, b) => a.rank - b.rank || byName(a.d, b.d));
}

function eventList(events) {
  if (!events.length) return h("p.empty", {}, "No events yet.");
  return h("div.events", {}, events.map((e) => h("div.ev", {},
    h("span.mono.muted", {}, eventTime(e.datetime)), dot(SEVERITY[e.severity]),
    h("span", {}, e.device ? h("b", {}, e.device + " ") : null, e.message))));
}

// ---------- topology ----------
const collapsed = new Set();
let picked = null;

// The overview cannot fit the whole campus: the busiest tree's root and its direct neighbours. With many
// neighbours, only those that feed others (or hold an outage) get a circle; "+n" counts what is left out.
function miniView() {
  const kids = new Map(S.nodes.map((n) => [n.id, []]));
  S.nodes.forEach((n) => n.parent !== null && kids.get(n.parent).push(n));
  const under = (n) => kids.get(n.id).flatMap((k) => [k, ...under(k)]);
  const root = S.nodes.filter((n) => n.parent === null).sort((a, b) => under(b).length - under(a).length)[0];
  if (!root) return { nodes: [], more: new Map(), apart: [] };
  let near = kids.get(root.id);
  if (near.length > 12) near = near.filter((n) => kids.get(n.id).length || n.status === "down");
  const nodes = [root, ...near], shown = new Set(nodes.map((n) => n.id));
  const more = new Map(nodes.map((n) => {
    const hidden = (n === root ? kids.get(n.id).filter((k) => !shown.has(k.id)).flatMap((k) => [k, ...under(k)]) : under(n));
    return [n.id, { count: hidden.length, down: hidden.filter((x) => x.status === "down").length }];
  }));
  const linked = new Set([root.id, ...under(root).map((n) => n.id)]);
  return { nodes, more, apart: S.nodes.filter((n) => !linked.has(n.id)) };
}

// Overview: the root on top, its neighbours wrapped into rows so labels stay readable in a card.
function wrapped(nodes) {
  const [root, ...near] = nodes, cols = Math.max(1, Math.min(5, near.length)), gapX = 128, gapY = 86;
  const pos = new Map(root ? [[root.id, { x: cols * gapX / 2, y: 34, n: root }]] : []);
  near.forEach((n, i) => {
    const row = Math.floor(i / cols), inRow = Math.min(cols, near.length - row * cols);
    pos.set(n.id, { x: ((cols - inRow) / 2 + i % cols + 0.5) * gapX, y: (row + 1) * gapY + 34, n });
  });
  return { pos, width: cols * gapX, height: Math.ceil(near.length / cols) * gapY + 92 };
}

// The overview draws one tree only; say what it leaves out, so an outage there is not missed.
function apartNote() {
  const { apart } = miniView();
  if (!apart.length) return null;
  const down = apart.filter((n) => n.status === "down").length;
  return h("p.muted", {}, `${apart.length} more not linked to these${down ? `, ${down} down` : ""}. `, h("a", { href: "#topology" }, "See them"));
}

function layout(nodes) {
  const kids = new Map(nodes.map((n) => [n.id, []]));
  const roots = [];
  for (const n of nodes) (n.parent === null ? roots : kids.get(n.parent)).push(n);
  const order = (a, b) => place(a).localeCompare(place(b)) || byName(a, b);
  const gapX = 104, gapY = 104;
  const pos = new Map();
  let leaf = 0, deepest = 0;
  const walk = (n, depth) => {
    const open = !collapsed.has(n.id);
    const below = open ? kids.get(n.id).sort(order).map((k) => walk(k, depth + 1)) : [];
    const x = below.length ? (below[0] + below[below.length - 1]) / 2 : leaf++ * gapX;
    pos.set(n.id, { x: x + gapX / 2, y: depth * gapY + 34, n, children: kids.get(n.id).length });
    deepest = Math.max(deepest, depth);
    return x;
  };
  roots.sort(order).forEach((r) => walk(r, 0));
  return { pos, width: Math.max(1, leaf) * gapX, height: deepest * gapY + 92 };
}

function topologySvg(mini, onPick) {
  const view = mini ? miniView() : { nodes: S.nodes, more: new Map() };
  const { pos, width, height } = mini ? wrapped(view.nodes) : layout(view.nodes);
  const edges = S.links.filter((l) => pos.has(l.a) && pos.has(l.b)).map((l) => {
    const [p, q] = [pos.get(l.a), pos.get(l.b)].sort((a, b) => a.y - b.y);
    const down = p.n.status === "down" || q.n.status === "down";
    const hot = picked !== null && !mini && (l.a === picked || l.b === picked);
    const bend = p.y === q.y ? 34 : 0;
    return h(`path.edge${down ? ".down" : ""}${hot ? ".hot" : ""}`,
      { d: `M${p.x} ${p.y} Q${(p.x + q.x) / 2} ${(p.y + q.y) / 2 + bend} ${q.x} ${q.y}` });
  });
  const marks = [...pos.values()].map(({ x, y, n, children }) => {
    const top = n.parent === null || node(n.parent).building !== n.building;
    const g = h(`g.node.${n.status}${picked === n.id && !mini ? ".picked" : ""}`,
      mini ? {} : { tabindex: "0", role: "button", "aria-label": `${n.name}, ${n.status}`,
        onclick: () => onPick(n.id, true), onmouseenter: () => onPick(n.id, false), onfocus: () => onPick(n.id, false),
        onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(n.id, true); } } },
      h("circle.body", { cx: x, cy: y, r: 13 }),
      n.status === "down" ? h("text.bang", { x, y: y + 4, "text-anchor": "middle" }, "!") : null,
      n.status === "up" ? h("circle.state", { cx: x, cy: y, r: 4 }) : null,
      h("text", { x, y: y + 30, "text-anchor": "middle" }, // campus names share a prefix, so the overview keeps both ends
        mini && n.name.length > 18 ? `${n.name.slice(0, 3)}…${n.name.slice(-14)}`
          : !mini && n.name.length > 15 ? n.name.slice(0, 14) + "…" : n.name),
      !mini && top && n.building ? h("text.muted", { x, y: y - 21, "text-anchor": "middle" }, n.building) : null,
      view.more.get(n.id)?.count ? h(`text.${view.more.get(n.id).down ? "alarm" : "muted"}`, { x, y: y + 44, "text-anchor": "middle" },
        `+${view.more.get(n.id).count}${view.more.get(n.id).down ? `, ${view.more.get(n.id).down} down` : ""}`) : null,
      h("title", {}, `${n.name}, ${n.status}`));
    if (mini || !children) return g;
    const shut = collapsed.has(n.id);
    const toggle = () => { shut ? collapsed.delete(n.id) : collapsed.add(n.id); page.update(); };
    return h("g", {}, g, h("g.toggle", { tabindex: "0", role: "button",
      "aria-label": `${shut ? "Expand" : "Collapse"} below ${n.name}`, onclick: toggle,
      onkeydown: (e) => { if (e.key === "Enter") toggle(); } },
      h("rect", { x: x - 16, y: y + 38, width: 32, height: 16, rx: 4 }),
      h("text.muted", { x, y: y + 50, "text-anchor": "middle" }, shut ? `+${children}` : "−")));
  });
  return h(`svg.topo${mini ? ".mini" : ""}`, { width, height, viewBox: `0 0 ${width} ${height}` }, edges, marks);
}

function devicePanel(id) {
  const n = node(id);
  const rows = n.status === "unmonitored"
    ? [["Status", "Seen by LLDP, not monitored"]]
    : [["Status", n.status === "up" ? "Up" : `Down, seen ${ago(n.since)} ago`], ["Location", place(n)],
       ["Model", n.model || "–"], ["OS", `${n.os || "–"} ${n.version}`], ["IP", n.ip], ["MAC", n.mac || "not reported"]];
  return h("aside.panel", { "aria-live": "polite" },
    h("h3", {}, dot(n.status === "up" ? "ok" : n.status === "down" ? "bad" : "off"), n.name),
    h("dl", {}, rows.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
    h("p.more", {}, n.status === "unmonitored" ? h("span") : h("a", { href: `#devices/${n.id}` }, "Open device"),
      h("button", { type: "button", onclick: () => { picked = null; page.update(); } }, "Close")));
}

// ---------- campus map ----------
const opened = new Set(); // building and switch rows the user has open

// shortcut: floor names are not agreed yet (B1, LG, G, M between G and 1, 3, 3M assumed); revisit with the real list.
function floorRank(name) {
  const m = /(?:^|[ _-])(lg|g|m|b(\d+)|(\d+)(m?))$/i.exec(name);
  if (!m) return -99;
  if (m[2]) return -Number(m[2]);
  if (m[3]) return Number(m[3]) + (m[4] ? 0.5 : 0);
  return { g: 0, m: 0.5, lg: -0.5 }[m[1].toLowerCase()];
}
console.assert(["B1", "LG", "Level G", "Level M", "3", "3M", "10"].map(floorRank).every((r, i, a) => !i || r > a[i - 1]), "floor order");

// <details> that stays open across refreshes. A click reaches the summary before the browser toggles it.
function fold(key, cls, force, head, ...body) {
  const box = h(`details.${cls}`, { open: force || opened.has(key) },
    h("summary", { "data-key": key, onclick: () => { box.open ? opened.delete(key) : opened.add(key); } }, head), body);
  return box;
}

// Nothing polls the access points (no wireless controller), so they never get a status colour.
function apTable(aps, withSwitch) {
  return table(withSwitch ? ["Access point", "MAC", "Uplink switch"] : ["Access point", "MAC"], [...aps].sort(byName).map((a) => h("tr", {},
    h("td.mono", {}, a.name), h("td.mono.muted", {}, a.mac || "–"),
    withSwitch ? h("td", {}, S.devices.some((d) => d.name === a.switch) ? deviceLink(a.switch)
      : h("span.muted", {}, a.switch ? `${a.switch} (not monitored)` : "unknown")) : null)), "None recorded in NetBox.");
}
const apsOn = (name) => S.aps.filter((a) => a.switch === name);

// ---------- pages ----------
const PAGES = {
  overview(root) {
    const draw = () => {
      const up = S.devices.filter((d) => d.status === "up").length, total = S.devices.length;
      const down = total - up;
      const kpi = (href, label, value, foot, kind) => h("a.card", { href },
        h("p.k-label", {}, label), value, h("p.k-foot", {}, kind ? dot(kind) : null, foot));
      const val = (n, unit) => h("p.k-val", {}, String(n), unit ? h("small", {}, unit) : null);
      const na = (text) => h("p.k-val.na", {}, text);
      const drift = S.drift;
      const kinds = drift ? Object.entries(drift.reduce((m, r) => ({ ...m, [r.kind]: (m[r.kind] || 0) + 1 }), {})) : [];
      const vendors = Object.entries(S.devices.reduce((m, d) => ({ ...m, [d.vendor]: (m[d.vendor] || 0) + 1 }), {}))
        .sort((a, b) => b[1] - a[1]);
      const max = Math.max(1, ...vendors.map((v) => v[1]));
      const need = issues();
      root.replaceChildren(h("div.stack", {},
        h("div.kpis", {},
          total ? kpi("#devices", "Devices online", val(up, `/ ${total}`), down ? `${down} down` : "all reachable", down ? "bad" : "ok")
                : kpi("#devices", "Devices online", na("None monitored yet"), "from LibreNMS"),
          S.rules || S.alerts.length
            ? kpi("#alerts", "Active alerts", val(S.alerts.length), S.alerts.length ? "see Alerts" : "all clear", S.alerts.length ? "bad" : "ok")
            : kpi("#alerts", "Active alerts", na("No alert rules"), "none configured in LibreNMS"),
          drift ? kpi("#drift", "Drift from intended", val(drift.length, drift.length === 1 ? "item" : "items"),
                      kinds.length ? kinds.slice(0, 2).map(([k, c]) => `${c} ${k}`).join(" · ") : "no drift", drift.length ? "warn" : "ok")
                : kpi("#drift", "Drift from intended", na("Cannot compare"), "needs NetBox and LibreNMS"),
          kpi("#backups", "Configs backed up", na("Not connected yet"), "Oxidized comes in phase 2")),
        h("div.cols-2", {},
          card("Core topology", "top of the network and its neighbours",
            S.links.length ? h("div.topo-scroll", { onclick: () => { location.hash = "topology"; } }, topologySvg(true))
                           : h("p.empty", {}, "No links yet."),
            apartNote(),
            h("p.after", {}, h("a", { href: "#topology" }, "Open topology"))),
          card("Recent events", "LibreNMS event log", eventList(S.events.slice(0, 6)))),
        h("div.cols-3", {},
          card("Devices by vendor", null, vendors.length ? h("div.bars", {}, vendors.map(([name, count]) => {
            const fill = h("b"); fill.style.width = `${(count / max) * 100}%`;
            return h("div.bar-row", {}, h("span", {}, name), h("div.bar", {}, fill), h("span.mono", {}, String(count)));
          })) : h("p.empty", {}, "None yet.")),
          card("Needs attention", need.length ? `${need.length} device${need.length > 1 ? "s" : ""}` : null,
            table(["Device", "Location", "Issue", "OS", "Seen for"], need.slice(0, 8).map((r) => h("tr", {},
              h("td", {}, deviceLink(r.d.name)), h("td", {}, r.d.id ? place(r.d) : "–"),
              h("td", {}, h(`span.tag.${r.tag}`, {}, r.issue)), h("td.mono.muted", {}, r.d.version || "–"),
              h("td.muted", {}, ago(r.since)))), "Nothing needs attention.")))));
    };
    return { update: draw };
  },

  devices(root, id) {
    if (id) return deviceDetail(root, Number(id));
    const f = { q: "", vendor: "", building: "", floor: "", status: "", version: "" };
    const results = h("div");
    const bar = h("div.filters");
    const select = (key, label, values) => h("select", { "aria-label": label, onchange: (e) => { f[key] = e.target.value; list(); } },
      h("option", { value: "" }, label), values.map((v) => h("option", { value: v, selected: f[key] === v }, v)));
    const search = h("input", { type: "search", placeholder: "Search name, IP or MAC", "aria-label": "Search devices",
      oninput: (e) => { f.q = e.target.value.toLowerCase(); list(); } });
    const list = () => {
      const rows = S.devices.filter((d) =>
        (!f.q || `${d.name} ${d.ip} ${d.mac}`.toLowerCase().includes(f.q)) &&
        ["vendor", "building", "floor", "status", "version"].every((k) => !f[k] || d[k] === f[k])).sort(byName);
      results.replaceChildren(card("Devices", `${rows.length} of ${S.devices.length}`,
        table(["Device", "Status", "Location", "Vendor", "OS version", "IP", "Model"], rows.map((d) => h("tr.link",
          { onclick: (e) => { if (e.target.tagName !== "A") location.hash = `devices/${d.id}`; } },
          h("td", {}, deviceLink(d.name)),
          h("td", {}, h(`span.tag.${d.status === "up" ? "ok" : "bad"}`, {}, d.status === "up" ? "Up" : "Down")),
          h("td", {}, place(d)), h("td", {}, d.vendor), h("td.mono", {}, d.version || "–"),
          h("td.mono", {}, d.ip), h("td.muted", {}, d.model || "–"))),
          S.devices.length ? "No device matches these filters." : "None monitored yet.")));
    };
    let options = "";
    const update = () => {
      const lists = ["vendor", "building", "floor", "version"].map((k) => uniq(S.devices.map((d) => d[k])));
      if (JSON.stringify(lists) !== options) {
        options = JSON.stringify(lists);
        bar.replaceChildren(search, select("vendor", "All vendors", lists[0]), select("building", "All buildings", lists[1]),
          select("floor", "All floors", lists[2]), select("status", "Any status", ["up", "down"]),
          select("version", "All OS versions", lists[3]));
      }
      list();
    };
    root.replaceChildren(bar, results);
    return { update };
  },

  topology(root) {
    const chart = h("div.topo-scroll"), side = h("div");
    let pinned = false;
    const pick = (id, pin) => {
      if (!pin && pinned) return;
      pinned = pin;
      picked = id;
      if (pin) return draw();
      showPanel(id);
    };
    // Animate only when the panel opens, not on every move between devices.
    const showPanel = (id) => {
      const panel = devicePanel(id);
      if (side.firstChild) panel.classList.add("instant");
      side.replaceChildren(panel);
    };
    const draw = () => {
      if (picked !== null && !node(picked)) picked = null;
      if (picked === null) pinned = false;
      const scroll = [chart.scrollLeft, chart.scrollTop];
      chart.replaceChildren(S.nodes.length ? topologySvg(false, pick) : h("p.empty", {}, "No devices yet."));
      [chart.scrollLeft, chart.scrollTop] = scroll;
      if (picked === null) side.replaceChildren();
      else showPanel(picked);
    };
    const buildings = () => S.nodes.filter((n) => n.parent !== null && n.building && node(n.parent).building !== n.building);
    const buttons = h("div.filters", {},
      h("button", { type: "button", onclick: () => { buildings().forEach((n) => collapsed.add(n.id)); draw(); } }, "Collapse buildings"),
      h("button", { type: "button", onclick: () => { collapsed.clear(); draw(); } }, "Expand all"));
    root.replaceChildren(buttons, h("section.card.topo-wrap", {}, h("h2", {}, "Network topology", h("small", {}, "from LLDP")), chart, side,
      h("p.legend", {}, h("span", {}, h("i.key"), "Up (green centre)"), h("span", {}, h("i.key.down"), "Down (!)"),
        h("span", {}, h("i.key.un"), "Not monitored"))));
    return { update: draw };
  },

  campus(root) {
    let q = "";
    const results = h("div");
    const hit = (d) => q !== "" && `${d.name} ${d.ip}`.toLowerCase().includes(q);
    const apHit = (a) => {
      // digits and dots are an IP fragment, not part of a MAC
      const hex = /^[0-9a-f:.-]{4,}$/.test(q) && !/^[\d.]+$/.test(q) ? q.replace(/[:.-]/g, "") : "";
      return q !== "" && (`${a.name} ${a.mac}`.toLowerCase().includes(q) || (hex !== "" && a.mac.toLowerCase().replace(/[:.-]/g, "").includes(hex)));
    };
    const chip = (d) => {
      const box = fold(`d:${d.id}`, "sw", hit(d), [dot(d.status === "up" ? "ok" : "bad"), h("span.mono", {}, d.name)],
        h("div.sw-body", {},
          h("p", {}, d.status === "up" ? "Up" : `Down, seen ${ago(d.since)} ago`),
          h("p.mono", {}, d.ip),
          apsOn(d.name).length ? [h("p.muted", {}, `${apsOn(d.name).length} access points, not monitored`), apTable(apsOn(d.name), false)]
            : h("p.muted", {}, "No access points recorded in NetBox."),
          h("p", {}, h("a", { href: `#devices/${d.id}` }, "Open device"))));
      if (hit(d)) box.classList.add("hit");
      return box;
    };
    const building = (name, devices, aps) => {
      const down = devices.filter((d) => d.status === "down").length;
      const all = [...devices, ...aps];
      const floors = uniq(all.map((d) => d.floor)).sort((a, b) => floorRank(b) - floorRank(a));
      if (all.some((d) => !d.floor)) floors.push(null);
      const count = [devices.length ? `${devices.length} switch${devices.length > 1 ? "es" : ""}` : null,
        aps.length ? `${aps.length} AP${aps.length > 1 ? "s" : ""}` : null, down ? `${down} down` : devices.length ? "all up" : null];
      return fold(`b:${name}`, "card.bldg", devices.some(hit) || aps.some(apHit),
        h("h2", {}, h("span.bname", {}, dot(down ? "bad" : devices.length ? "ok" : "off"), name), h("small", {}, count.filter(Boolean).join(" · "))),
        floors.map((f) => {
          const here = aps.filter((a) => (a.floor || null) === f);
          return h("div.floor", {}, h("h3", {}, f || "Unassigned"),
            h("div.switches", {}, devices.filter((d) => (d.floor || null) === f).sort(byName).map(chip),
              here.length ? fold(`a:${name}:${f}`, "sw.aps", here.some(apHit), [dot("off"), h("span", {}, `${here.length} access point${here.length > 1 ? "s" : ""}`)],
                h("div.sw-body", {}, h("p.muted", {}, "Not monitored: no wireless controller connected."), apTable(here, true))) : null));
        }));
    };
    const list = () => {
      if (!S.sources.netbox?.updated) {
        return results.replaceChildren(card("Buildings", null, h("p.empty", {}, "Locations come from NetBox: not connected yet.")));
      }
      const groups = new Map();
      const group = (key) => groups.get(key) || groups.set(key, { devices: [], aps: [] }).get(key);
      S.devices.forEach((d) => group(d.building || null).devices.push(d));
      S.aps.forEach((a) => group(a.building || null).aps.push(a));
      const names = uniq([...groups.keys()]);
      if (groups.has(null)) names.push(null);
      const shown = names.filter((n) => !q || groups.get(n).devices.some(hit) || groups.get(n).aps.some(apHit));
      const focused = document.activeElement?.dataset.key;
      results.replaceChildren(shown.length ? h("div.campus", {}, shown.map((n) => building(n || "Unassigned", groups.get(n).devices, groups.get(n).aps)))
        : card("Buildings", null, h("p.empty", {}, S.devices.length ? "No switch or access point matches that name, IP or MAC." : "None monitored yet.")));
      if (focused) [...results.querySelectorAll("summary")].find((s) => s.dataset.key === focused)?.focus({ preventScroll: true });
    };
    root.replaceChildren(h("div.filters", {}, h("input", { type: "search", placeholder: "Search name, IP or MAC",
      "aria-label": "Search the campus", oninput: (e) => { q = e.target.value.trim().toLowerCase(); list(); } })), results);
    return { update: list };
  },

  alerts(root) {
    const draw = () => {
      const down = S.devices.filter((d) => d.status === "down");
      const top = down.filter((d) => d.down_behind === null).sort(byName);
      root.replaceChildren(h("div.stack", {},
        card("Devices down", down.length ? `${down.length} devices` : null,
          table(["Device", "Location", "Also down behind it", "Seen down for"], top.map((d) => h("tr", {},
            h("td", {}, deviceLink(d.name)), h("td", {}, place(d)),
            h("td", {}, down.filter((x) => x.down_behind === d.id).map((x) => x.name).join(", ") || "–"),
            h("td.muted", {}, ago(d.since)))), "Every monitored device is reachable.")),
        card("LibreNMS alerts", null,
          table(["Device", "Alert", "Severity", "Raised"], S.alerts.map((a) => h("tr", {},
            h("td", {}, deviceLink(a.device)), h("td", {}, a.name || "–"), h("td", {}, a.severity || "–"),
            h("td.mono.muted", {}, eventTime(a.timestamp)))),
            S.rules ? "No active alerts." : "No alert rules are configured in LibreNMS, so it raises none.")),
        card("Topology changes", "since the dashboard started watching",
          table(["When", "Change", "Link"], S.changes.slice(0, 50).map((c) => h("tr", {},
            h("td.mono.muted", {}, clock(c.at)), h("td", {}, h(`span.tag.${c.kind === "lost link" ? "bad" : "warn"}`, {}, c.kind)),
            h("td.mono", {}, c.detail))), "No links added or lost."))));
    };
    return { update: draw };
  },

  drift(root) {
    let kind = "";
    const draw = () => {
      if (!S.drift) return root.replaceChildren(card("Drift", null, h("p.empty", {}, "Cannot compare yet: needs both NetBox and LibreNMS.")));
      const kinds = uniq(S.drift.map((r) => r.kind));
      if (!kinds.includes(kind)) kind = "";
      const chip = (value, label) => h("button", { type: "button", "aria-pressed": String(kind === value),
        onclick: () => { kind = value; draw(); } }, label);
      const rows = S.drift.filter((r) => !kind || r.kind === kind);
      root.replaceChildren(
        h("div.filters", {}, chip("", `All ${S.drift.length}`), kinds.map((k) => chip(k, `${k} ${S.drift.filter((r) => r.kind === k).length}`))),
        card("Intended (NetBox) against live (LibreNMS)", "Ideabase accepts a difference by updating NetBox",
          table(["Device", "Difference", "Item", "NetBox says", "Network says", "Seen for"], rows.map((r) => h("tr", {},
            h("td", {}, deviceLink(r.device)), h("td", {}, h("span.tag.warn", {}, r.kind)), h("td.mono", {}, r.subject || "–"),
            h("td.mono.muted", {}, r.netbox === null ? "not recorded" : r.netbox || "empty"),
            h("td.mono", {}, r.live === null ? "not seen" : r.live || "empty"),
            h("td.muted", {}, ago(r.first_seen)))), "No drift: the network matches NetBox.")));
    };
    return { update: draw };
  },

  backups(root) {
    root.replaceChildren(card("Config backups", null, h("p.empty", {}, "Not connected yet. Backups from Oxidized arrive in phase 2.")));
    return { update() {} };
  },

  logs(root) {
    let events = [], q = "";
    const results = h("div");
    const list = () => results.replaceChildren(card("Event log", "newest first",
      eventList(events.filter((e) => !q || `${e.device} ${e.message}`.toLowerCase().includes(q)).slice(0, 200))));
    root.replaceChildren(h("div.filters", {}, h("input", { type: "search", placeholder: "Search device or message",
      "aria-label": "Search events", oninput: (e) => { q = e.target.value.toLowerCase(); list(); } })), results);
    return { update: async () => { events = await api("api/events"); list(); } };
  },

  trace(root) {
    if (!S.logged_in) { location.hash = "login"; return { update() {} }; }
    const out = h("div");
    const input = h("input", { type: "text", placeholder: "MAC or IP address", "aria-label": "MAC or IP address", required: true });
    const run = async (e) => {
      e.preventDefault();
      try {
        const r = await api(`api/trace?q=${encodeURIComponent(input.value)}`);
        out.replaceChildren(card(`Trace of ${r.query}`, [...r.macs, ...r.ips].join(" · ") || null,
          table(["Switch", "Port", "VLAN", "MAC", "Port type"], r.hits.map((x) => h("tr", {},
            h("td", {}, deviceLink(x.device)), h("td.mono", {}, x.port || "–"), h("td.mono", {}, String(x.vlan ?? "–")),
            h("td.mono", {}, x.mac), h("td", {}, h(`span.tag${x.uplink ? "" : ".ok"}`, {}, x.uplink ? "link to a switch" : "access")))),
            r.macs.length ? "No switch has this address in its MAC table." : "No ARP entry for this address."),
          r.no_table.length ? h("p.empty", {}, `These devices report no MAC table, so nothing behind them can be traced: ${r.no_table.join(", ")}.`) : null));
      } catch (err) {
        if (err.status === 401) { await poll(); location.hash = "login"; return; }
        out.replaceChildren(h("p.error", { role: "alert" }, err.message));
      }
    };
    root.replaceChildren(h("form.filters", { onsubmit: run }, input, h("button.primary", { type: "submit" }, "Trace")), out);
    return { update() {} };
  },

  login(root) {
    const msg = h("p.error", { role: "alert" });
    const input = h("input", { type: "password", "aria-label": "Password", autocomplete: "current-password", required: true });
    const submit = async (e) => {
      e.preventDefault();
      try {
        await api("api/login", { password: input.value });
        await poll();
        location.hash = "trace";
      } catch (err) { msg.textContent = err.message; }
    };
    root.replaceChildren(card("Ideabase login", null, S.login_enabled
      ? [h("form.filters", { onsubmit: submit }, input, h("button.primary", { type: "submit" }, "Log in")), msg]
      : h("p.empty", {}, "Login is off. Set IDEABASE_PASSWORD in .env and restart the dashboard.")));
    return { update() {} };
  },
};

function deviceDetail(root, id) {
  let detail = null;
  const draw = () => {
    const d = S.devices.find((x) => x.id === id);
    if (!d) return root.replaceChildren(card("Device", null, h("p.empty", {}, "This device is no longer monitored.")));
    if (!detail) return;
    const facts = [["Status", d.status === "up" ? "Up" : `Down, seen ${ago(d.since)} ago`], ["Location", place(d)], ["Vendor", d.vendor],
      ["Model", d.model || "–"], ["OS", d.os || "–"], ["OS version", d.version || "–"], ["Serial", d.serial || "not reported"],
      ["IP", d.ip], ["MAC", d.mac || "not reported"], ["Last polled", d.last_polled ? clock(Date.parse(d.last_polled) / 1000) : "–"]];
    const neighbours = S.links.filter((l) => l.a === id || l.b === id).map((l) => (l.a === id
      ? { mine: l.a_port, other: node(l.b), theirs: l.b_port } : { mine: l.b_port, other: node(l.a), theirs: l.a_port }));
    const drift = (S.drift || []).filter((r) => r.device === d.name);
    root.replaceChildren(h("div.stack", {},
      h("p", {}, h("a", { href: "#devices" }, "All devices")),
      card(h("span.mono", {}, d.name), null, h("dl.facts", {}, facts.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))))),
      h("div.cols-2", {},
        card("LLDP neighbours", null, table(["My port", "Neighbour", "Their port"], neighbours.map((n) => h("tr", {},
          h("td.mono", {}, n.mine || "–"), h("td", {}, deviceLink(n.other.name)), h("td.mono", {}, n.theirs || "–"))), "No neighbours seen.")),
        card("Drift", null, S.drift === null ? h("p.empty", {}, "Cannot compare yet.")
          : table(["Difference", "NetBox says", "Network says"], drift.map((r) => h("tr", {},
            h("td", {}, `${r.kind} ${r.subject}`), h("td.mono.muted", {}, r.netbox ?? "not recorded"), h("td.mono", {}, r.live ?? "not seen"))), "Matches NetBox."))),
      card("Access points", "from NetBox, not monitored", apTable(apsOn(d.name), false)),
      card("Ports", `${detail.ports.length}`, table(["Port", "Link", "Description", "Speed", "MAC"], detail.ports.map((p) => h("tr", {},
        h("td.mono", {}, p.name),
        h("td", {}, h(`span.tag${p.oper === "up" ? ".ok" : ""}`, {}, p.admin === "down" ? "disabled" : p.oper || "–")),
        h("td", {}, p.alias || "–"), h("td.mono.muted", {}, p.speed ? (p.speed >= 1e9 ? `${p.speed / 1e9} G` : `${p.speed / 1e6} M`) : "–"),
        h("td.mono.muted", {}, p.mac || "–"))), "No ports reported.")),
      h("div.cols-2", {}, card("Events", null, eventList(detail.events)),
        card("Backups", null, h("p.empty", {}, "Config backup: not connected yet.")))));
  };
  return { update: async () => {
    try { detail = await api(`api/device/${id}`); } catch (err) { if (err.status !== 404) throw err; }
    draw();
  } };
}

// ---------- shell ----------
function route() { return location.hash.slice(1).split("/"); }

function drawNav() {
  const [current = "overview"] = route();
  const item = (id, label, count) => h("a", { href: `#${id}`, "aria-current": (current || "overview") === id ? "page" : null },
    icon(id), label, count ? h("span.count", {}, String(count)) : null);
  const logout = async (e) => { e.preventDefault(); await api("api/logout", {}); await poll(); location.hash = "overview"; };
  $("nav").replaceChildren(...[
    h("div.brand", {}, h("span.logo", {}, "N"), "Nodeus"),
    item("overview", "Overview"), item("devices", "Devices"), item("topology", "Topology"), item("campus", "Campus map"),
    item("alerts", "Alerts", S ? issues().filter((r) => r.tag === "bad").length + S.alerts.length : 0),
    S?.logged_in ? item("trace", "Trace") : null,
    h("div.sect", {}, "Assurance"),
    item("drift", "Drift", S?.drift?.length), item("backups", "Config backups"), item("logs", "Logs"),
    h("div.foot", {}, S?.logged_in
      ? h("a", { href: "#overview", onclick: logout }, icon("login"), "Log out")
      : item("login", "Ideabase login")),
  ].filter(Boolean));
}

function drawHeader() {
  if (!S) return;
  const sources = Object.entries(S.sources);
  const names = { librenms: "LibreNMS", netbox: "NetBox" };
  const oldest = Math.min(...sources.map(([, s]) => s.updated || Infinity));
  const buildings = uniq(S.devices.map((d) => d.building)).length;
  $("sub").textContent = [buildings ? `${buildings} buildings` : uniq(S.devices.map((d) => d.site)).join(", "),
    Number.isFinite(oldest) ? `updated ${ago(oldest)} ago` : "no data yet"].filter(Boolean).join(" · ");
  const down = S.devices.filter((d) => d.status === "down").length;
  const stale = sources.filter(([, s]) => !s.ok);
  const [kind, text] = stale.length ? ["warn", "Data is stale"] : down ? ["bad", `${down} device${down > 1 ? "s" : ""} down`]
    : S.devices.length ? ["ok", `All ${S.devices.length} devices up`] : ["off", "No devices yet"];
  $("pill").replaceChildren(dot(kind), text);
  $("banner").replaceChildren(...stale.map(([k, s]) => h("p.banner", {}, s.updated
    ? `${names[k]} is ${s.error}. Showing its data from ${clock(s.updated)}.`
    : `${names[k]}: not connected yet (${s.error}).`)));
}

function toast(text) {
  const t = h("a.toast", { href: "#alerts" }, dot("bad"), text);
  $("toasts").append(t);
  setTimeout(() => { t.classList.add("leaving"); setTimeout(() => t.remove(), 200); }, 8000);
}

function mount() {
  if (!S) return;
  const [name, arg] = route();
  const make = PAGES[name] || PAGES.overview;
  picked = null;
  $("page").replaceChildren();
  page = make($("page"), arg);
  drawNav();
  page.update();
  scrollTo(0, 0);
}

let seen = "";
async function poll() {
  let next;
  try {
    next = await api("api/state");
  } catch (err) {
    $("banner").replaceChildren(h("p.banner", {}, `Dashboard server: ${err.message}. Retrying.`));
    return;
  }
  const before = S;
  S = next;
  clockSkew = S.now - Date.now() / 1000;
  const sig = JSON.stringify({ ...S, now: 0, sources: Object.values(S.sources).map((s) => s.ok) });
  drawHeader();
  if (!before) return mount();
  if (sig === seen) return;
  seen = sig;
  const wasDown = new Set(before.devices.filter((d) => d.status === "down").map((d) => d.name));
  S.devices.filter((d) => d.status === "down" && !wasDown.has(d.name)).slice(0, 3).forEach((d) => toast(`${d.name} is down`));
  S.changes.filter((c) => !before.changes.some((b) => b.at === c.at && b.detail === c.detail)).slice(0, 3)
    .forEach((c) => toast(`${c.kind}: ${c.detail}`));
  drawNav();
  page.update();
}

addEventListener("hashchange", mount);
drawNav();
poll();
setInterval(poll, 10000);
setInterval(drawHeader, 1000);
