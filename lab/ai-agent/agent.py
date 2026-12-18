"""Local AI network ops agent PoC. Lab only. py agent.py [--model NAME] [--url URL]"""
import argparse, json, os, sys, yaml
from dotenv import load_dotenv
from openai import OpenAI
from netmiko import ConnectHandler
from guard import check_readonly, check_config
from prompt import SYSTEM

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_OUT, MAX_STEPS = 6000, 8
load_dotenv(os.path.join(HERE, ".env"))
cfg = yaml.safe_load(open(os.path.join(HERE, "devices.yaml")))
DEV = cfg["devices"]
_conns = {}


def conn(name, write=False):
    key = (name, write)
    if key not in _conns:
        d = DEV[name]
        pre = "LAB_WRITE_" if write and os.getenv("LAB_WRITE_USER") else "LAB_"
        user = os.getenv(d.get("user_env", pre + "USER")) if "user_env" in d else os.getenv(pre + "USER")
        pw = os.getenv(d.get("pass_env", pre + "PASS")) if "pass_env" in d else os.getenv(pre + "PASS")
        _conns[key] = ConnectHandler(device_type=d["device_type"], host=d["host"], port=d.get("port", 22),
                                     username=user, password=pw, timeout=20, conn_timeout=15)
    return _conns[key]


def run_diagnostic_command(device, command):
    if device not in DEV:
        return f"ERROR unknown device {device}; valid: {list(DEV)}"
    why = check_readonly(DEV[device]["vendor"], command)
    if why:
        return f"BLOCKED by guardrail: {why}"
    print(f"  \033[36m[ssh {device}] {command}\033[0m")
    try:
        out = conn(device).send_command(command, read_timeout=30)
    except Exception as e:
        return f"ERROR {type(e).__name__}: {e}"
    return out if len(out) <= MAX_OUT else out[:MAX_OUT] + f"\n...[TRUNCATED {len(out) - MAX_OUT} chars; use a narrower command]"


def propose_remediation(device, proposed_commands, rollback_commands, risk_summary):
    if device not in DEV:
        return f"ERROR unknown device {device}"
    why = check_config(DEV[device]["vendor"], list(proposed_commands) + list(rollback_commands))
    if why:
        return f"BLOCKED by guardrail: {why}"
    print(f"\n\033[33m=== PROPOSED CHANGE on {device} ({DEV[device]['vendor']}) ===\033[0m")
    print("Risk:", risk_summary)
    print("Apply:\n  " + "\n  ".join(proposed_commands))
    print("Rollback:\n  " + "\n  ".join(rollback_commands))
    if input("Push this change? [y/N] ").strip().lower() != "y":
        return "REJECTED by human. Nothing was changed."
    try:
        c = conn(device, write=True)
        out = c.send_config_set(list(proposed_commands))
        if DEV[device]["device_type"] == "paloalto_panos":
            out += "\n" + c.commit()
        elif DEV[device]["device_type"] == "nokia_srl":
            out += "\n" + c.commit()
        return "APPLIED. Device output:\n" + out[:MAX_OUT]
    except Exception as e:
        return f"ERROR applying: {type(e).__name__}: {e}. Rollback was NOT run; ask the human."


TOOLS = [
    {"type": "function", "function": {"name": "run_diagnostic_command",
        "description": "Run ONE read-only display/show command on a lab device.",
        "parameters": {"type": "object", "required": ["device", "command"], "properties": {
            "device": {"type": "string"}, "command": {"type": "string"}}}}},
    {"type": "function", "function": {"name": "propose_remediation",
        "description": "Propose config changes. A human must approve before anything is pushed.",
        "parameters": {"type": "object", "required": ["device", "proposed_commands", "rollback_commands", "risk_summary"],
            "properties": {"device": {"type": "string"},
                           "proposed_commands": {"type": "array", "items": {"type": "string"}},
                           "rollback_commands": {"type": "array", "items": {"type": "string"}},
                           "risk_summary": {"type": "string"}}}}},
]
FUNCS = {"run_diagnostic_command": run_diagnostic_command, "propose_remediation": propose_remediation}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=cfg["llm"]["model"])
    ap.add_argument("--url", default=cfg["llm"]["base_url"])
    a = ap.parse_args()
    client = OpenAI(base_url=a.url, api_key="local")
    devs = "\n".join(f"- {n}: vendor={d['vendor']}" for n, d in DEV.items())
    msgs = [{"role": "system", "content": SYSTEM.format(devices=devs)}]
    print(f"model={a.model} url={a.url}  devices={list(DEV)}  (blank line or 'exit' quits)")
    while True:
        q = input("\nyou> ").strip()
        if q in ("", "exit", "quit"):
            break
        msgs.append({"role": "user", "content": q})
        for _ in range(MAX_STEPS):
            r = client.chat.completions.create(model=a.model, messages=msgs, tools=TOOLS, temperature=0.1)
            m = r.choices[0].message
            msgs.append(m.model_dump(exclude_none=True))
            if not m.tool_calls:
                print("\nai>", m.content)
                break
            for t in m.tool_calls:
                try:
                    res = FUNCS[t.function.name](**json.loads(t.function.arguments))
                except Exception as e:
                    res = f"ERROR bad tool call: {type(e).__name__}: {e}"
                msgs.append({"role": "tool", "tool_call_id": t.id, "content": res})
        else:
            print("\nai> stopped: step limit reached")


if __name__ == "__main__":
    main()
