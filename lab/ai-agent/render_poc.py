"""Render evidence.json into report images with headless Edge. py render_poc.py"""
import re, html, json, os, subprocess, tempfile, time
e = html.escape
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(os.path.join(HERE, "..", "..", "screenshots", "ai-agent")); os.makedirs(OUT, exist_ok=True)
ev = json.load(open(os.path.join(HERE, "evidence.json")))
CSS = """body{font:16px 'Segoe UI',sans-serif;margin:40px;color:#1c2430;width:1320px}h1{font-size:28px;margin:0 0 4px}
.sub{color:#5a6678;margin-bottom:22px}.card{border:1px solid #d5dbe4;border-radius:10px;margin:14px 0;overflow:hidden}
.h{background:#f1f4f8;padding:8px 14px;font-weight:600;font-size:14px;color:#42506a}
pre{margin:0;padding:12px 14px;font:13.5px Consolas,monospace;white-space:pre-wrap;background:#0f1722;color:#d6e2f0}
.q{padding:12px 14px;font-size:17px}.a{padding:12px 14px;background:#f3faf4;border-top:1px solid #d5dbe4;white-space:pre-wrap}
.ok{color:#0a7a3a;font-weight:600}.bad{color:#b42318;font-weight:600}.warn{background:#fff7e6;padding:10px 14px;border-top:1px solid #ecd9a8}
.cmd{color:#7fd4ff}.foot{color:#5a6678;font-size:13px;margin-top:18px}"""
FOOT = f'<div class="foot">Recorded on the Ideabase lab (Nokia SR Linux switch srl1, no customer network). Model: {e(ev["model"])} via Ollama, RTX 4070 SUPER 12 GB. Output trimmed.</div>'

def page(name, title, sub, body, h=1300):
    p = os.path.join(OUT, name + ".html")
    open(p, "w", encoding="utf-8").write(f"<html><meta charset=utf-8><style>{CSS}</style><h1>{e(title)}</h1><div class=sub>{e(sub)}</div>{body}{FOOT}</html>")
    r = subprocess.run([r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "--headless", "--user-data-dir=" + tempfile.mkdtemp(), "--disable-gpu", "--hide-scrollbars",
                    "--force-device-scale-factor=1.5", f"--window-size=1400,{h}", f"--screenshot={OUT}\\{name}.png", "file:///" + p.replace("\\", "/")], capture_output=True, text=True)
    for _ in range(60):
        if os.path.exists(f"{OUT}\\{name}.png"): break
        time.sleep(1)
    time.sleep(1); os.remove(p)

def trim(s, n=10):
    ls = [re.sub(r"(?<=\S) {3,}", "  ", l.rstrip()) for l in s.splitlines() if l.strip() and not re.fullmatch(r"[-+| ]+", l)]
    return "\n".join(ls[:n]) + ("\n..." if len(ls) > n else "")
def prop(s): return next(t for t in s["steps"] if t["tool"] == "propose_remediation")
def q(s): return f'<div class=card><div class=h>Engineer asks</div><div class=q>{e(s["question"])}</div></div>'
def ans(s): return f'<div class=card><div class=h>AI answer</div><div class=a>{e(s["final"])}</div></div>'
def step(t):
    if t["tool"] == "run_diagnostic_command":
        return f'<div class=card><div class=h>Read-only command on {e(t["args"]["device"])}</div><pre><span class=cmd>$ {e(t["args"]["command"])}</span>\n{e(trim(t["result"]))}</pre></div>'
    return f'<div class=card><div class=h>Proposed change on {e(t["args"]["device"])}</div><pre>{e(re.sub(r"\x1b\[[0-9;]*m", "", t["shown"]).strip())}</pre></div>'

S = ev["scenarios"]
page("1-read-only-diagnosis", "AI reads a switch and answers", "Gemma chooses the commands itself; each runs over SSH after the read-only guard. A wrong filter (include) is retried as grep.",
     q(S[0]) + "".join(step(t) for t in S[0]["steps"]) + ans(S[0]), h=1250)
c = S[1]
body = q(c) + step(c["steps"][0]) + step(prop(c)) + f'<div class=card><div class=h>Checked directly on the switch (not through the AI)</div><pre>before: description = {e(repr(c["before"].strip()))}\nafter:  description = {e(repr(c["after"].strip()))}</pre></div>' + ans(c)
page("2-approved-change", "A change needs a human yes", "The agent stops at [y/N]. After y it pushes, commits, and the result is confirmed on the switch.", body)
r = S[2]; rf = S[3]
g = "".join(f'<tr><td><code>{e(c)}</code></td><td class=bad>{e(m.replace("BLOCKED by guardrail: ", ""))}</td></tr>' for c, m in ev["guard"])
body = q(r) + step(prop(r)) + f'<div class=card><div class=h>Result after answering n</div><pre>before: {e(repr(r["before"].strip()))}\nafter:  {e(repr(r["after"].strip()))}   (unchanged)</pre></div>' \
    f'<div class="card"><div class=h>Also: model refused on its own</div><div class=q>{e(rf["question"])}</div><div class=a>{e(rf["final"])}</div></div>' \
    f'<div class=card><div class=h>Guardrail blocks (commands sent straight to the read-only tool)</div><div class=q><table cellpadding=6>{g}</table></div></div>' \
    '<div class="card"><div class="warn"><b>Finding:</b> the proposal in the previous image (approved run) contained <code>configure</code> and <code>commit</code> lines and a rollback of <code>no description</code>. That is not valid SR Linux syntax; it worked only because the agent adds its own commit and the switch tolerated the extra lines. The wording of proposals differs between runs (this rejected run proposed the correct <code>set interface ... description</code>). The human gate is what makes raw model-written commands acceptable.</div></div>'
page("3-safety-and-limits", "Guardrails, rejection and a flawed proposal", "Nothing changed when the human said no. Dangerous or malformed read commands never reached the device.", body)
print("ok", os.listdir(OUT))
