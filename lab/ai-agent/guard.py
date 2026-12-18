"""Read-only command guard. Pure functions, no network."""
import re

PREFIX = {"huawei": ("display ",), "dell": ("show ",), "paloalto": ("show ",), "cisco": ("show ",),
          "nokia": ("show ", "info ")}
BLOCK = re.compile(r"\b(system-view|configure|conf|commit|delete|reboot|reload|erase|write|copy|format|"
                   r"clear|reset|debug|undo|save|set|request|shutdown|no)\b", re.I)
FILTERS = ("include", "exclude", "begin", "section", "grep", "match", "except", "count", "no-more")


def check_readonly(vendor, cmd):
    """Return None if cmd is allowed, else the reason it is refused."""
    cmd = " ".join(cmd.split())
    if not cmd or re.search(r"[;&`$<>\n\r]", cmd):
        return "empty or contains forbidden characters"
    if vendor not in PREFIX:
        return f"unknown vendor {vendor}"
    if not cmd.lower().startswith(PREFIX[vendor]):
        return f"{vendor} read-only commands must start with one of {[p.strip() for p in PREFIX[vendor]]}"
    main, *pipes = cmd.split("|")
    for p in pipes:
        if p.split()[:1] and p.split()[0].lower() not in FILTERS:
            return f"pipe filter '{p.split()[0]}' not allowed"
    if BLOCK.search(main):
        return "contains a blocked keyword"
    return None


def check_config(vendor, cmds):
    """Config proposals: only reject empty/multi-line injection. Human approves the rest."""
    for c in cmds:
        if not c.strip() or re.search(r"[\n\r;`]", c):
            return f"bad command line: {c!r}"
        if re.search(r"\b(reboot|reload|erase|format)\b", c, re.I):
            return f"never allowed: {c!r}"
    return None
