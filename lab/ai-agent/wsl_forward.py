"""Run INSIDE WSL (python3 wsl_forward.py). Exposes lab SSH on WSL localhost so Windows can reach it.
Ports: 127.0.0.1:2214 -> srl1 172.20.20.14:22. Lab only."""
import socket, threading
MAP = {2214: ("172.20.20.14", 22)}

def pipe(a, b):
    try:
        while d := a.recv(65536): b.sendall(d)
    except OSError: pass
    for s in (a, b):
        try: s.close()
        except OSError: pass

def serve(lp, dst):
    ls = socket.socket(); ls.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    ls.bind(("127.0.0.1", lp)); ls.listen(16)
    while True:
        c, _ = ls.accept()
        try: u = socket.create_connection(dst, timeout=10)
        except OSError: c.close(); continue
        threading.Thread(target=pipe, args=(c, u), daemon=True).start()
        threading.Thread(target=pipe, args=(u, c), daemon=True).start()

for lp, dst in MAP.items(): threading.Thread(target=serve, args=(lp, dst), daemon=True).start()
print("forwarding", MAP, flush=True)
threading.Event().wait()
