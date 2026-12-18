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

// ---------- overview graph ----------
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

function overviewSvg() {
  const view = miniView();
  const { pos, width, height } = wrapped(view.nodes);
  const edges = S.links.filter((l) => pos.has(l.a) && pos.has(l.b)).map((l) => {
    const [p, q] = [pos.get(l.a), pos.get(l.b)].sort((a, b) => a.y - b.y);
    const down = p.n.status === "down" || q.n.status === "down";
    return h(`path.edge${down ? ".down" : ""}`,
      { d: `M${p.x} ${p.y} Q${(p.x + q.x) / 2} ${(p.y + q.y) / 2 + (p.y === q.y ? 34 : 0)} ${q.x} ${q.y}` });
  });
  const marks = [...pos.values()].map(({ x, y, n }) => {
    const more = view.more.get(n.id);
    return h(`g.node.${n.status}`, {},
      h("circle.body", { cx: x, cy: y, r: 13 }),
      n.status === "down" ? h("text.bang", { x, y: y + 4, "text-anchor": "middle" }, "!") : null,
      n.status === "up" ? h("circle.state", { cx: x, cy: y, r: 4 }) : null,
      // campus names share a prefix, so keep both ends
      h("text", { x, y: y + 30, "text-anchor": "middle" }, n.name.length > 18 ? `${n.name.slice(0, 3)}…${n.name.slice(-14)}` : n.name),
      more?.count ? h(`text.${more.down ? "alarm" : "muted"}`, { x, y: y + 44, "text-anchor": "middle" },
        `+${more.count}${more.down ? `, ${more.down} down` : ""}`) : null,
      h("title", {}, `${n.name}, ${n.status}`));
  });
  return h("svg.topo.mini", { width, height, viewBox: `0 0 ${width} ${height}` }, edges, marks);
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

// Nothing polls the access points (no wireless controller), so they never get a status colour.
function apTable(aps, withSwitch) {
  return table(withSwitch ? ["Access point", "MAC", "Uplink switch"] : ["Access point", "MAC"], [...aps].sort(byName).map((a) => h("tr", {},
    h("td.mono", {}, a.name), h("td.mono.muted", {}, a.mac || "–"),
    withSwitch ? h("td", {}, S.devices.some((d) => d.name === a.switch) ? deviceLink(a.switch)
      : h("span.muted", {}, a.switch ? `${a.switch} (not monitored)` : "unknown")) : null)), "None recorded in NetBox.");
}
const apsOn = (name) => S.aps.filter((a) => a.switch === name);

// ---------- the two maps ----------
const MAPS = { campus: { path: [], hits: new Set() }, topology: { path: [], hits: new Set() } };
const NOWHERE = "Unassigned";
let view3d = false, viewer3d = "campus/index.html"; // kept across polls and page changes
const VIEWERS = [["campus/index.html", "Campus"], ["3d/minimal.html", "College floors"]];

const toggle = (label, on, click) => h("button", { type: "button", "aria-pressed": String(on), onclick: click }, label);
const dims = () => S.campus3d ? h("div.seg", { role: "group", "aria-label": "Map view" },
  toggle("2D", !view3d, () => { view3d = false; mount(); }), toggle("3D", view3d, () => { view3d = true; mount(); })) : null;

// The 3D viewer cannot call this API, so the switches are handed to it. Names and status only:
// details are shown by this page on a click, so no addresses, MACs or serials go into the frame.
const BUILDING_3D = { "North Building": "nb", "South Building": "sb", "University Building": "nub", "East Building": "eb", "Graduate Center": "gc" };
function switches3d() {
  const buildings = {};
  for (const d of S.devices) {
    const b = BUILDING_3D[d.building];
    if (!b || !d.floor) continue;
    const floor = d.floor.replace(/^Level /, "");
    ((buildings[b] ||= {})[floor] ||= []).push({ name: d.name, status: d.status });
  }
  return { type: "nodeus:switches", v: 1, buildings };
}

// The viewer is its own page on its own port (another origin), so it is framed, not merged.
function view3dPage(root) {
  const origin3d = typeof S.campus3d === "number" ? `http://${location.hostname}:${S.campus3d}` : location.origin;
  const src = (path) => typeof S.campus3d === "number" ? `${origin3d}/${path}` : `${S.campus3d}/${path}`;
  const frame = h("iframe.stage", { title: "3D campus map", src: src(viewer3d) });
  let loaded = false; // before that the frame is still blank, on this origin
  const send = () => loaded && frame.contentWindow?.postMessage(switches3d(), origin3d);
  frame.addEventListener("load", () => { loaded = true; send(); });
  // A click in the viewer sends back only a name; the details are shown here, so they never enter the frame.
  const side = h("div"), choice = {};
  let picked = null, shown = "";
  const panel = () => {
    const same = (x) => x.name.toLowerCase() === picked.toLowerCase();
    const dev = picked && S.devices.find(same), ap = picked && !dev && S.aps.find(same);
    const sig = picked ? JSON.stringify([picked, dev?.status, dev?.since, (dev || ap)?.location_id, dev?.version, S.logged_in]) : "";
    if (sig === shown) return;
    const again = shown && side.firstChild;
    shown = sig;
    if (!picked) return side.replaceChildren();
    const close = () => { picked = null; panel(); };
    const el = dev || ap ? mapPanel(dev ? { dev, status: dev.status } : { ap, status: "off" }, choice, close)
      : h("aside.panel", { "aria-label": picked }, h("h3", {}, dot("off"), picked), h("p", {}, "Not found in NetBox or LibreNMS."),
        h("p.more", {}, h("span"), h("button", { type: "button", onclick: close }, "Close")));
    if (again) el.classList.add("instant");
    side.replaceChildren(el);
  };
  const ready = (e) => {
    if (!frame.isConnected) return removeEventListener("message", ready);
    if (e.source !== frame.contentWindow) return;
    if (e.data?.type === "nodeus:ready") { loaded = true; send(); }
    if (e.data?.type === "nodeus:select" && typeof e.data.name === "string") { picked = e.data.name; choice.to = undefined; panel(); }
  };
  addEventListener("message", ready);
  const tabs = VIEWERS.map(([path, label]) => toggle(label, viewer3d === path, () => {
    viewer3d = path;
    loaded = false;
    picked = null;
    panel();
    frame.src = src(path);
    tabs.forEach((t, i) => t.setAttribute("aria-pressed", String(VIEWERS[i][0] === path)));
  }));
  root.replaceChildren(h("div.filters", {}, dims(), tabs, h("small", {}, "drag to turn, scroll to zoom · switches are listed per floor in Campus, without positions")),
    h("div.stagewrap", {}, frame, side));
  return { update() { send(); panel(); } };
}

// One model per page. Ids: b:building, f:building:floor, d:device id, a:access point name.
function mapModel(kind) {
  const nodes = new Map();
  const add = (id, n) => { nodes.set(id, { kids: [], status: "up", ...n }); return id; };
  const byId = new Map(S.nodes.map((n) => [n.id, n]));
  // a neighbour nothing monitors belongs to the building it hangs off
  const home = (n) => n.building || (n.status === "unmonitored" && n.parent !== null ? home(byId.get(n.parent)) : NOWHERE);
  const canMove = (x) => S.logged_in && x.nb_id != null;
  const apBox = (a) => add(`a:${a.name}`, { label: a.name, sub: "AP", status: "off", shape: "ap", ap: a, drag: canMove(a) });
  const devBox = (d) => add(`d:${d.id}`, { label: d.name, sub: "", status: d.status, shape: d.status === "unmonitored" ? "unmonitored" : "",
    dev: d, drag: canMove(d) });
  const floorLoc = (b, f) => S.locations.find((l) => l.name === f && S.locations.find((p) => p.id === l.parent)?.name === b);

  const inside = new Map();
  const group = (b) => inside.get(b) || inside.set(b, { devices: [], aps: [] }).get(b);
  S.nodes.forEach((n) => group(home(n)).devices.push(n));
  S.aps.forEach((a) => group(a.building || NOWHERE).aps.push(a));
  const sorted = (list) => [...list].sort(byName);
  const monitored = new Set(S.devices.map((d) => d.name));

  for (const [name, g] of inside) {
    const down = g.devices.filter((d) => d.status === "down").length;
    let kids;
    if (kind === "campus") {
      const floors = uniq([...g.devices, ...g.aps].map((x) => x.floor)).sort((a, b) => floorRank(b) - floorRank(a));
      if ([...g.devices, ...g.aps].some((x) => !x.floor)) floors.push(null);
      kids = floors.map((f) => {
        const devs = sorted(g.devices.filter((d) => (d.floor || null) === f));
        const aps = g.aps.filter((a) => (a.floor || null) === f);
        const here = new Set(devs.map((d) => d.name));
        const under = devs.map((d) => {
          const id = devBox(d), mine = sorted(aps.filter((a) => a.switch === d.name));
          nodes.get(id).kids = mine.map(apBox);
          nodes.get(id).sub = mine.length ? `${mine.length} AP` : "";
          return id;
        });
        const loose = sorted(aps.filter((a) => !here.has(a.switch))).map(apBox); // uplink is on another floor
        return add(`f:${name}:${f || ""}`, { label: f || NOWHERE, shape: "place", kids: [...under, ...loose],
          sub: [devs.length && `${devs.length} sw`, aps.length && `${aps.length} AP`].filter(Boolean).join(" · "),
          status: devs.some((d) => d.status === "down") ? "down" : devs.length ? "up" : "off", drop: floorLoc(name, f)?.id });
      });
    } else {
      const mine = new Set(g.devices.map((d) => d.id));
      const branch = (d) => {
        const id = devBox(d);
        const below = sorted(g.devices.filter((x) => x.parent === d.id)).map(branch);
        const aps = sorted(S.aps.filter((a) => a.switch === d.name)).map(apBox);
        nodes.get(id).kids = [...below, ...aps];
        nodes.get(id).sub = [below.length && `${below.length} sw`, aps.length && `${aps.length} AP`].filter(Boolean).join(" · ");
        return id;
      };
      kids = [...sorted(g.devices.filter((d) => d.parent === null || !mine.has(d.parent))).map(branch),
        ...sorted(g.aps.filter((a) => !monitored.has(a.switch))).map(apBox)];
    }
    const switches = g.devices.length;
    add(`b:${name}`, { label: name, shape: "place", kids, status: down ? "down" : switches ? "up" : "off",
      sub: [switches && `${switches} sw`, g.aps.length && `${g.aps.length} AP`, down && `${down} down`].filter(Boolean).join(" · "),
      drop: S.locations.find((l) => l.parent === null && l.name === name)?.id });
  }

  const pairs = new Map();
  for (const l of S.links) {
    const [a, b] = [byId.get(l.a), byId.get(l.b)].map((n) => n && home(n));
    if (a && b && a !== b) pairs.set([a, b].sort().join("|"), [`b:${a}`, `b:${b}`]);
  }
  const deviceLinks = kind === "topology" ? S.links.map((l) => [`d:${l.a}`, `d:${l.b}`]) : [];
  // the building linked to the most others leads; the rest follow, unplaced last
  const degree = new Map();
  for (const [a, b] of pairs.values()) for (const id of [a, b]) degree.set(id.slice(2), (degree.get(id.slice(2)) || 0) + 1);
  const top = [...inside.keys()].filter((n) => n !== NOWHERE).sort((a, b) => (degree.get(b) || 0) - (degree.get(a) || 0) || a.localeCompare(b))[0]
    ?? (inside.has(NOWHERE) ? NOWHERE : null);
  let names = [...inside.keys()].filter((n) => n !== top && n !== NOWHERE).sort();
  if (kind === "topology" && top) names = showCores(nodes, pairs, byId, home, top, names);
  if (inside.has(NOWHERE) && top !== NOWHERE) names.push(NOWHERE);
  return { nodes, node: (id) => nodes.get(id), head: top ? [`b:${top}`] : [], rest: names.map((n) => `b:${n}`),
    // the campus view is a location hierarchy: only the lead's lines, no cabling across it
    links: kind === "topology" ? [...pairs.values(), ...deviceLinks] : [...pairs.values()].filter((p) => p.includes(`b:${top}`)) };
}

// Names the main and second core, says how unlinked-to-main buildings are reached, and orders them by that.
function showCores(nodes, pairs, byId, home, top, names) {
  const count = new Map(), peers = new Set();
  for (const l of S.links) for (const id of [l.a, l.b]) count.set(id, (count.get(id) || 0) + 1);
  const busiest = (list) => list.sort((a, b) => (count.get(b.id) || 0) - (count.get(a.id) || 0))[0];
  const main = busiest(S.nodes.filter((n) => home(n) === top && n.parent === null));
  if (main) for (const l of S.links) if (l.a === main.id || l.b === main.id) peers.add(l.a === main.id ? l.b : l.a);
  const second = main && busiest(S.nodes.filter((n) => peers.has(n.id) && home(n) !== top));
  const tag = (id, text) => { const n = nodes.get(id); if (n) n.sub = [text, n.sub].filter(Boolean).join(" · "); };
  const near = (name) => [...pairs.values()].filter((p) => p.includes(`b:${name}`)).map((p) => p.find((id) => id !== `b:${name}`).slice(2));
  const direct = new Set(near(top)), order = new Map();
  for (const name of names) {
    const via = near(name).find((n) => direct.has(n));
    order.set(name, direct.has(name) ? 1 : via ? 2 : 3);
    const box = nodes.get(`b:${name}`);
    if (!direct.has(name)) box.sub = `${box.sub} · ${via ? `via ${via}` : "no link seen"}`;
  }
  if (main) { tag(`d:${main.id}`, "main core"); tag(`b:${top}`, "main core"); }
  if (second) { tag(`d:${second.id}`, "2nd core"); tag(`b:${home(second)}`, "2nd core"); order.set(home(second), 0); }
  return names.sort((a, b) => order.get(a) - order.get(b));
}

// Ids from the top down to `id`, for jumping to a search hit.
function mapPath(model, id) {
  const walk = (ids, trail) => {
    for (const i of ids) {
      if (i === id) return [...trail, i];
      const found = walk(model.node(i).kids, [...trail, i]);
      if (found) return found;
    }
    return null;
  };
  return walk([...model.head, ...model.rest], []);
}

function matches(q, n) {
  const x = n.dev || n.ap;
  if (!x) return false;
  // digits and dots are an IP fragment, not part of a MAC
  const hex = /^[0-9a-f:.-]{4,}$/.test(q) && !/^[\d.]+$/.test(q) ? q.replace(/[:.-]/g, "") : "";
  return `${x.name} ${x.ip || ""} ${x.mac || ""}`.toLowerCase().includes(q)
    || (hex !== "" && (x.mac || "").toLowerCase().replace(/[:.-]/g, "").includes(hex));
}

// ---------- moving a device (Ideabase only) ----------
// Choosing and confirming are one step: the button names exactly what will be written.
function moveForm(x, choice, done) {
  const buildings = S.locations.filter((l) => l.parent === null && l.site_id === x.site_id).sort(byName);
  if (!buildings.length) return h("p.muted", {}, "NetBox has no locations in this device's site.");
  const picked = S.locations.find((l) => l.id === (choice.to ?? x.location_id));
  let building = picked ? picked.parent ?? picked.id : "";
  const floorPick = h("select", { "aria-label": `Floor for ${x.name}` });
  const msg = h("p.error", { role: "alert" });
  const go = h("button.primary", { type: "button" });
  const label = () => {
    const to = S.locations.find((l) => l.id === choice.to);
    go.disabled = !to || to.id === x.location_id;
    go.textContent = to ? `Move to ${[S.locations.find((l) => l.id === to.parent)?.name, to.name].filter(Boolean).join(" · ")}` : "Move";
  };
  const floors = () => {
    const list = S.locations.filter((l) => l.parent === building).sort((a, b) => floorRank(b.name) - floorRank(a.name));
    floorPick.replaceChildren(h("option", { value: building }, "No floor"),
      ...list.map((l) => h("option", { value: l.id, selected: l.id === (choice.to ?? x.location_id) }, l.name)));
    label();
  };
  const buildingPick = h("select", { "aria-label": `Building for ${x.name}`, onchange: (e) => {
    building = Number(e.target.value); choice.to = building; floors();
  } }, h("option", { value: "", disabled: true, selected: !building }, "Building"),
    buildings.map((l) => h("option", { value: l.id, selected: l.id === building }, l.name)));
  floorPick.addEventListener("change", (e) => { choice.to = Number(e.target.value); label(); });
  go.addEventListener("click", async () => {
    go.disabled = true;
    go.textContent = "Saving to NetBox…";
    msg.textContent = "";
    try {
      await api("api/move", { device: x.nb_id, location: choice.to, expected: x.location_id });
      choice.to = undefined;
      document.activeElement?.blur();
      await poll();
      done?.();
    } catch (err) { label(); msg.textContent = err.message; }
  });
  if (building) floors(); else label();
  return h("div.move", {}, buildingPick, floorPick, go, msg);
}

function mapPanel(n, choice, close) {
  const x = n.dev || n.ap;
  const rows = n.ap ? [["Status", "Not monitored"], ["Location", place(x)], ["MAC", x.mac || "not recorded"], ["Uplink", x.switch || "unknown"]]
    : x.status === "unmonitored" ? [["Status", "Seen by LLDP, not monitored"]]
    : [["Status", x.status === "up" ? "Up" : `Down, seen ${ago(x.since)} ago`], ["Location", place(x)],
       ["Model", x.model || "–"], ["OS", `${x.os || "–"} ${x.version}`], ["IP", x.ip], ["MAC", x.mac || "not reported"]];
  return h("aside.panel", { "aria-label": x.name },
    h("h3", {}, dot(n.status === "up" ? "ok" : n.status === "down" ? "bad" : "off"), x.name),
    h("dl", {}, rows.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
    S.logged_in && x.nb_id != null ? moveForm(x, choice) : null,
    h("p.more", {}, n.dev && x.status !== "unmonitored" ? h("a", { href: `#devices/${x.id}` }, "Open device") : h("span"),
      h("button", { type: "button", onclick: close }, "Close")));
}

function mapPage(root, kind) {
  if (kind === "campus" && view3d && S.campus3d) return view3dPage(root);
  const state = MAPS[kind];
  state.focus = null;
  let model = null, picked = null, shown = "";
  const choice = {};
  const stage = h("div.stage"), side = h("div");
  // Rebuild the panel only when what it shows changes, so a poll does not reset a half-made choice.
  const panel = () => {
    const n = picked && model.node(picked);
    const x = n && (n.dev || n.ap);
    const sig = x ? JSON.stringify([picked, x.status, x.since, x.location_id, x.version, S.logged_in, choice.to]) : "";
    if (sig === shown) return;
    const again = shown && side.firstChild;
    shown = sig;
    if (!x) return side.replaceChildren();
    const el = mapPanel(n, choice, close);
    if (again) el.classList.add("instant");
    side.replaceChildren(el);
  };
  const close = () => { picked = null; panel(); };
  const tree = treeView(stage, state, {
    onPick: (id) => { const n = model.node(id); picked = n?.dev || n?.ap ? id : null; choice.to = undefined; panel(); },
    onBack: () => close(),
    onDrop: (from, to) => {
      const target = model.node(to)?.drop;
      if (!model.node(from) || !target) return;
      picked = from; choice.to = target; shown = ""; panel(); // dropping proposes; the button in the panel writes
    },
  });
  const note = h("small", {}, kind === "campus" ? "by NetBox location" : "links from LLDP");
  const search = h("input", { type: "search", placeholder: "Search name, IP or MAC", "aria-label": `Search the ${kind}`,
    oninput: (e) => {
      const q = e.target.value.trim().toLowerCase();
      const found = q.length < 2 ? [] : [...model.nodes.keys()].filter((id) => matches(q, model.node(id)));
      state.hits = new Set(found);
      state.focus = found[0] || null;
      const path = found.length ? mapPath(model, found[0]) : null;
      if (path) state.path = model.node(found[0]).kids.length ? path : path.slice(0, -1);
      else if (!q) state.path = [];
      note.textContent = q.length >= 2 ? `${found.length} match${found.length === 1 ? "" : "es"}` : "";
      tree.show();
      picked = found.length === 1 ? found[0] : null;
      panel();
    } });
  const showAll = () => { state.path = []; state.focus = null; state.hits = new Set(); search.value = ""; tree.show(); close(); };
  const bar = h("div.filters", {}, kind === "campus" ? dims() : null, search,
    h("button", { type: "button", onclick: () => tree.up() }, "Zoom out"),
    h("button", { type: "button", onclick: showAll }, "Show all"), note);
  const onKey = (e) => {
    if (!stage.isConnected) return removeEventListener("keydown", onKey);
    if (e.key === "Escape") tree.up();
  };
  addEventListener("keydown", onKey);
  root.replaceChildren(bar, h("div.stagewrap", {}, stage, side));
  return { update: () => {
    if (kind === "campus" && !S.sources.netbox?.updated) {
      return root.replaceChildren(card("Campus map", null, h("p.empty", {}, "Locations come from NetBox: not connected yet.")));
    }
    model = mapModel(kind);
    tree.update(model);
    if (picked && !model.node(picked)) picked = null;
    panel();
  } };
}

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
            S.links.length ? h("div.topo-scroll", { onclick: () => { location.hash = "topology"; } }, overviewSvg())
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

  topology(root) { return mapPage(root, "topology"); },

  campus(root) { return mapPage(root, "campus"); },

  alerts(root) {
    const draw = () => {
      const down = S.devices.filter((d) => d.status === "down");
      const top = down.filter((d) => d.down_behind === null).sort(byName);
      // a poll must not close a drop-down someone is using
      if (root.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
      root.replaceChildren(h("div.stack", {},
        S.logged_in ? queueCard() : null,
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

function unplaced() {
  return [...S.devices.filter((d) => !d.building).map((d) => ({ ...d, what: "Switch" })),
    ...S.aps.filter((a) => !a.building).map((a) => ({ ...a, what: "Access point" }))].sort(byName);
}

const choices = new Map(); // name -> the location picked but not yet written
function queueCard() {
  const waiting = unplaced();
  const unknown = (S.drift || []).filter((r) => r.kind === "new device");
  return card("New devices to place", `${waiting.length + unknown.length}`, table(["Device", "Kind", "Suggestion", "Place it"],
    [...waiting.map((x) => {
      if (!choices.has(x.name)) choices.set(x.name, { to: x.suggested?.id });
      return h("tr", {}, h("td.mono", {}, x.name), h("td", {}, x.what),
        h("td.muted", {}, x.suggested ? `from ${x.suggested.why}` : "none"),
        h("td", {}, x.nb_id != null ? moveForm(x, choices.get(x.name)) : h("span.muted", {}, "Add with sync first")));
    }), ...unknown.map((r) => h("tr", {}, h("td.mono", {}, r.device), h("td", {}, "Switch"), h("td.muted", {}, "none"),
      h("td.muted", {}, "Not in NetBox yet: add with sync first")))],
    "Every device has a building."));
}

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
  const banners = stale.map(([k, s]) => h("p.banner", {}, s.updated
    ? `${names[k]} is ${s.error}. Showing its data from ${clock(s.updated)}.`
    : `${names[k]}: not connected yet (${s.error}).`));
  if (!banners.length && S.sample) {
    banners.push(h("p.banner", {}, "Sample data: LibreNMS and NetBox are not connected in this preview."));
  }
  $("banner").replaceChildren(...banners);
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
  $("page").replaceChildren();
  document.body.classList.toggle("fit", name === "campus" || name === "topology");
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
  if (!before.campus3d !== !S.campus3d && route()[0] === "campus") return mount();
  if (sig === seen) return;
  seen = sig;
  const wasDown = new Set(before.devices.filter((d) => d.status === "down").map((d) => d.name));
  S.devices.filter((d) => d.status === "down" && !wasDown.has(d.name)).slice(0, 3).forEach((d) => toast(`${d.name} is down`));
  S.changes.filter((c) => !before.changes.some((b) => b.at === c.at && b.detail === c.detail)).slice(0, 3)
    .forEach((c) => toast(`${c.kind}: ${c.detail}`));
  if (S.logged_in && S.aps && before.aps) {
    const names = (x) => [...x.devices, ...x.aps].filter((d) => !d.building).map((d) => d.name);
    const had = new Set(names(before));
    names(S).filter((n) => !had.has(n)).slice(0, 3).forEach((n) => toast(`${n} needs a building`));
  }
  drawNav();
  page.update();
}

addEventListener("hashchange", mount);
drawNav();
poll();
setInterval(poll, 10000);
setInterval(drawHeader, 1000);
