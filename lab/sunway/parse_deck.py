#!/usr/bin/env python3
"""Read a campus network PowerPoint (one slide per building/level) into switches and links.

Usage: python3 parse_deck.py <deck.pptx> [out.json]   (default out: data/sunway.json, not in Git)

Each slide draws switches as pictures or boxes with "Switch IP: x / Switch Model: y" text
nearby, joined by connector lines. A connector end is mapped to the switch it is glued to,
or else to the nearest switch. Location = nearest location label on the slide, else its title.
Stdlib only.
"""
import json
import math
import os
import re
import sys
import zipfile
from collections import Counter

IP = re.compile(r"172\.16\.1[67]\.\d{1,3}")
BUILDING = re.compile(r"(Building|Center|Centre|SIS|Residence|Apartment|SMR|Waterfront|SUR|NB|SB|NUB|EB|WB|GC)\b")
LOC = re.compile(r"(Building|Level|Center|Centre|SIS|Residence|Apartment|Block|Room|Wing|SMR|Waterfront|SUR)", re.I)


def shapes(xml):
    out = []
    for m in re.finditer(r"<p:(sp|pic|cxnSp)>(.*?)</p:\1>", xml, re.S):
        kind, body = m.groups()
        sid = re.search(r'<p:cNvPr id="(\d+)"', body)
        xf = re.search(r"<a:xfrm([^>]*)>\s*<a:off x=\"(-?\d+)\" y=\"(-?\d+)\"/>\s*<a:ext cx=\"(\d+)\" cy=\"(\d+)\"", body)
        if not sid:
            continue
        # placeholders (e.g. the slide title) may have no position of their own
        flags, x, y, cx, cy = (xf.group(1), *map(int, xf.groups()[1:])) if xf else ("", -10**9, -10**9, 0, 0)
        st, en = re.search(r'<a:stCxn id="(\d+)"', body), re.search(r'<a:endCxn id="(\d+)"', body)
        out.append({
            "id": sid.group(1), "kind": kind, "x": x, "y": y, "cx": cx, "cy": cy,
            "flipH": 'flipH="1"' in flags, "flipV": 'flipV="1"' in flags,
            "text": " ".join(s.strip() for s in re.findall(r"<a:t>([^<]*)</a:t>", body) if s.strip()),
            "st": st.group(1) if st else None, "en": en.group(1) if en else None,
            "title": 'type="title"' in body or 'type="ctrTitle"' in body,
        })
    return out


def center(s):
    return (s["x"] + s["cx"] / 2, s["y"] + s["cy"] / 2)


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def parse_slide(xml):
    sh = shapes(xml)
    title = next((s["text"] for s in sh if s["title"]), "") or next(
        (s["text"] for s in sh if s["text"] and not IP.search(s["text"]) and LOC.search(s["text"])
         and not s["text"].lower().startswith(("connected port", "date"))), "")
    texts = [s for s in sh if s["kind"] == "sp" and s["text"]]
    # Switch nodes: boxes whose own text holds one IP, and pictures labelled by the nearest IP text box.
    nodes = {}  # shape id -> {"ip", "model", "pos"}
    ip_boxes = [s for s in texts if len(IP.findall(s["text"])) == 1]
    for s in ip_boxes:
        nodes[s["id"]] = {"ip": IP.search(s["text"]).group(0), "text": s["text"], "pos": center(s)}
    for p in (s for s in sh if s["kind"] == "pic"):
        if ip_boxes:
            box = min(ip_boxes, key=lambda b: dist(center(b), center(p)))
            if dist(center(box), center(p)) < 1_500_000:  # ~4 cm on the slide
                nodes[p["id"]] = {"ip": IP.search(box["text"]).group(0), "text": box["text"], "pos": center(p)}

    def nearest_node(pt):
        if not nodes:
            return None
        sid = min(nodes, key=lambda k: dist(nodes[k]["pos"], pt))
        return nodes[sid]["ip"]

    links = []
    for c in (s for s in sh if s["kind"] == "cxnSp"):
        x0, x1 = (c["x"] + c["cx"], c["x"]) if c["flipH"] else (c["x"], c["x"] + c["cx"])
        y0, y1 = (c["y"] + c["cy"], c["y"]) if c["flipV"] else (c["y"], c["y"] + c["cy"])
        a = nodes[c["st"]]["ip"] if c["st"] in nodes else nearest_node((x0, y0))
        b = nodes[c["en"]]["ip"] if c["en"] in nodes else nearest_node((x1, y1))
        if a and b and a != b:
            links.append(sorted((a, b)))

    labels = [s for s in texts if not IP.search(s["text"]) and LOC.search(s["text"])
              and not s["text"].lower().startswith(("connected port", "switch model", "date"))]
    found = {}
    for n in nodes.values():
        lab = min(labels, key=lambda l: dist(center(l), n["pos"])) if labels else None
        model = re.search(r"Model\s*:\s*(.+)$", n["text"], re.I)
        loc = lab["text"] if lab else title
        if not BUILDING.search(loc):
            loc = f"{title} {loc}".strip()  # "West Wing" alone -> "<slide title> West Wing"
        found.setdefault(n["ip"], {"model": model.group(1).strip() if model else "", "location": loc})
    # IPs mentioned only as plain text (no box/picture) still count as switches on this slide.
    for s in texts:
        for ip in IP.findall(s["text"]):
            found.setdefault(ip, {"model": "", "location": title})
    return title, found, links


def main():
    deck = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "data", "sunway.json")
    z = zipfile.ZipFile(deck)
    names = sorted((n for n in z.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)),
                   key=lambda n: int(re.findall(r"\d+", n)[0]))
    switches, links, slides = {}, set(), []
    for n in names:
        title, found, lk = parse_slide(z.read(n).decode("utf-8"))
        for ip, info in found.items():
            sw = switches.setdefault(ip, {"ip": ip, "model": "", "locations": Counter()})
            sw["model"] = sw["model"] or info["model"]
            sw["locations"][info["location"]] += 1
        links.update(tuple(l) for l in lk)
        slides.append(set(found))
    # shortcut: a switch drawn without a glued connector is linked to the busiest switch on its slide;
    # marked "inferred" so drift review can check it.
    deg = Counter(x for l in links for x in l)
    inferred = set()
    for ips in slides:
        for ip in sorted(ips):
            if deg[ip] == 0 and len(ips) > 1:
                hub = max((i for i in ips if i != ip), key=lambda i: deg[i])
                inferred.add(tuple(sorted((ip, hub))))
                deg[ip] += 1
                deg[hub] += 1
    # shortcut: islands the deck never ties to the rest (e.g. NUB's core) hang off the main core.
    core = Counter(ip for ips in slides for ip in ips).most_common(1)[0][0] if slides else None  # on most slides
    adj = {}
    for a, b in links | inferred:
        adj.setdefault(a, set()).add(b)
        adj.setdefault(b, set()).add(a)
    main_part, todo = set(), [core]
    while todo:
        x = todo.pop()
        if x not in main_part:
            main_part.add(x)
            todo += adj.get(x, ())
    for ip in sorted(switches, key=lambda i: -deg[i]):
        if ip in main_part:
            continue
        inferred.add(tuple(sorted((ip, core))))
        todo = [ip]
        while todo:
            x = todo.pop()
            if x not in main_part:
                main_part.add(x)
                todo += adj.get(x, ())
    for sw in switches.values():
        # Prefer a specific place over the generic "Server Room" the core shows up in everywhere.
        locs = [l for l, _ in sw["locations"].most_common() if "server room" not in l.lower()] or list(sw["locations"])
        sw["location"] = locs[0] if locs else ""
        del sw["locations"]
    os.makedirs(os.path.dirname(out), exist_ok=True)
    data = {"switches": sorted(switches.values(), key=lambda s: tuple(map(int, s["ip"].split(".")))),
            "links": [{"a": a, "b": b, "inferred": False} for a, b in sorted(links)]
                     + [{"a": a, "b": b, "inferred": True} for a, b in sorted(inferred - links)]}
    json.dump(data, open(out, "w"), indent=1)
    print(f"{len(switches)} switches, {len(links)} drawn links, {len(inferred - links)} inferred, "
          f"{sum(1 for s in switches if deg[s] == 0)} without links -> {out}")


if __name__ == "__main__":
    main()
