"use strict";
// A tree that opens one branch per level and zooms to it, so the page never scrolls.
// model: {head: [ids], rest: [ids], node(id) -> {label, sub, status, shape, kids, drag, drop}, links: [[a, b]]}
// state: {path: [open ids, top first], hits: Set} kept by the caller, so it survives polls and page changes.

const BOX = { w: 184, h: 48, gx: 14, gy: 48, row: 18 };

function treeLayout(model, path, max) {
  const pos = new Map(), parent = new Map();
  const isOpen = (id) => path.includes(id) && model.node(id).kids.length > 0;
  const place = (ids, y, from) => {
    // compact blocks leave the camera room to zoom in
    const cols = Math.min(max, ids.length <= 4 ? ids.length : Math.max(4, Math.ceil(Math.sqrt(ids.length * 1.6))));
    const rows = [];
    for (let i = 0; i < ids.length; i += cols) rows.push(ids.slice(i, i + cols));
    // the open node's row goes last, so no connector has to cross its children
    rows.sort((p, q) => p.some(isOpen) - q.some(isOpen));
    rows.forEach((row, r) => {
      const x0 = -(row.length * (BOX.w + BOX.gx) - BOX.gx) / 2;
      row.forEach((id, k) => { pos.set(id, { x: x0 + k * (BOX.w + BOX.gx), y }); parent.set(id, from); });
      y += BOX.h;
      const open = row.find(isOpen);
      if (open) y = place(model.node(open).kids, y + BOX.gy, open);
      else if (r < rows.length - 1) y += BOX.row;
    });
    return y;
  };
  const y = place(model.head, 0, null);
  if (model.rest.length) place(model.rest, model.head.length ? y + BOX.gy : 0, null);
  return { pos, parent };
}

function treeView(stage, state, { onPick, onDrop, onBack }) {
  const world = document.createElement("div");
  const edges = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  world.className = "world";
  edges.setAttribute("class", "edges");
  world.append(edges);
  stage.replaceChildren(world);
  const boxes = new Map();
  let model = null, last = null, dragging = false;

  const chain = (id) => {
    const up = [];
    for (let p = last.parent.get(id); p; p = last.parent.get(p)) up.unshift(p);
    return up;
  };

  function toggle(id) {
    const open = state.path.includes(id);
    state.path = open || !model.node(id).kids.length ? chain(id) : [...chain(id), id];
    state.hits = new Set();
    draw();
    camera();
    onPick(id);
  }

  // Frame the open node and its children; everything when nothing is open.
  function camera(all) {
    if (!last || !last.pos.size) return;
    const focus = state.focus || state.path[state.path.length - 1];
    let ids = [...last.pos.keys()];
    if (!all && focus && last.pos.has(focus)) {
      // a search hit without children is framed with its neighbours, so it keeps its context
      const hub = model.node(focus).kids.length ? focus : last.parent.get(focus) || focus;
      ids = ids.filter((id) => id === hub || last.parent.get(id) === hub);
    }
    const xs = ids.map((id) => last.pos.get(id).x), ys = ids.map((id) => last.pos.get(id).y);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) + BOX.w - x, h = Math.max(...ys) + BOX.h - y;
    const vw = stage.clientWidth, vh = stage.clientHeight;
    const s = Math.min((vw - 32) / w, (vh - 32) / h, 1.5);
    world.style.transform = `translate(${vw / 2 - (x + w / 2) * s}px, ${vh / 2 - (y + h / 2) * s}px) scale(${s})`;
  }

  function makeBox(id) {
    const el = document.createElement("button");
    el.type = "button";
    el.append(document.createElement("span"), document.createElement("small"));
    el.addEventListener("click", () => toggle(id));
    el.addEventListener("dragstart", (e) => {
      dragging = true;
      e.dataTransfer.setData("text/plain", id);
      setTimeout(() => camera(true), 0); // show every possible target; moving in dragstart itself cancels the drag
    });
    el.addEventListener("dragend", () => { dragging = false; camera(); });
    el.addEventListener("dragover", (e) => { if (dragging && el.dataset.drop) e.preventDefault(); });
    el.addEventListener("drop", (e) => { e.preventDefault(); onDrop(e.dataTransfer.getData("text/plain"), id); });
    return el;
  }

  function draw() {
    const width = stage.clientWidth;
    last = treeLayout(model, state.path, width < 600 ? 3 : 6);
    state.path = state.path.filter((id) => last.pos.has(id));
    for (const [id, p] of last.pos) {
      const n = model.node(id);
      let el = boxes.get(id);
      const fresh = !el;
      if (fresh) {
        el = makeBox(id);
        boxes.set(id, el);
        const from = last.pos.get(last.parent.get(id)) || p;
        el.style.transform = `translate(${from.x}px, ${from.y}px)`;
        el.style.opacity = "0";
        world.append(el);
        el.offsetWidth; // commit the start position, so the move below animates
      }
      el.className = `box ${n.shape || ""} ${n.status}${state.path.includes(id) ? " open" : ""}${state.hits.has(id) ? " hit" : ""}`;
      el.draggable = Boolean(n.drag);
      el.dataset.drop = n.drop ? "1" : "";
      el.dataset.id = id;
      el.title = n.label;
      if (n.kids.length) el.setAttribute("aria-expanded", String(state.path.includes(id)));
      else el.removeAttribute("aria-expanded");
      const room = n.shape === "place" ? 26 : 22;
      const short = n.label.length > room ? `${n.label.slice(0, 6)}…${n.label.slice(7 - room)}` : n.label;
      el.firstChild.textContent = short;
      el.lastChild.textContent = [n.sub, n.kids.length ? (state.path.includes(id) ? "−" : "+") : ""].filter(Boolean).join("  ");
      el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      el.style.opacity = "1";
    }
    for (const [id, el] of boxes) {
      if (last.pos.has(id)) continue;
      boxes.delete(id);
      el.classList.add("leaving");
      el.style.opacity = "0";
      setTimeout(() => el.remove(), 140);
    }
    // Children hang off a shared bar above their row; other links are a shallow curve between the two.
    const line = (a, b, kind) => {
      const [p, q] = [last.pos.get(a), last.pos.get(b)];
      const [top, low] = p.y <= q.y ? [p, q] : [q, p];
      const x1 = top.x + BOX.w / 2, x2 = low.x + BOX.w / 2, path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const bar = low.y - BOX.row / 2;
      path.setAttribute("d", kind === "tree" ? `M${x1} ${top.y + BOX.h}V${bar}H${x2}V${low.y}`
        : top.y === low.y ? `M${x1} ${top.y + BOX.h}Q${(x1 + x2) / 2} ${top.y + BOX.h + 24} ${x2} ${low.y + BOX.h}`
        : `M${x1} ${top.y + BOX.h}L${x2} ${low.y}`);
      path.setAttribute("class", kind);
      return path;
    };
    const wanted = [];
    for (const [id, from] of last.parent) if (from) wanted.push([from, id, "tree"]);
    const lead = model.head[0];
    for (const [a, b] of model.links) {
      if (!last.pos.has(a) || !last.pos.has(b) || last.parent.get(a) === b || last.parent.get(b) === a) continue;
      wanted.push([a, b, a === lead || b === lead ? "tree" : "cross"]);
    }
    const sig = JSON.stringify(wanted.map(([a, b]) => [last.pos.get(a), last.pos.get(b)]));
    if (sig !== edges.dataset.sig) {
      edges.dataset.sig = sig;
      edges.replaceChildren(...wanted.map(([a, b, cls]) => line(a, b, cls)));
      edges.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: 320, easing: "ease-out" });
    }
  }

  const resize = new ResizeObserver(() => { if (model && stage.isConnected) { draw(); camera(); } });
  resize.observe(stage);

  return {
    // New data keeps the camera where it is; only the first draw and explicit moves reframe.
    update(next) {
      const first = !model || !model.head.length && !model.rest.length;
      model = next;
      draw();
      if (first) camera();
    },
    show() { draw(); camera(); },
    up() {
      state.focus = null;
      state.path = state.path.slice(0, -1);
      draw();
      camera();
      onBack();
    },
  };
}
