from guard import check_readonly as r, check_config as c
ok = [("huawei", "display vlan"), ("dell", "show interface status | include up"), ("paloalto", "show system info"), ("cisco", "show ip route"), ("nokia", "info interface ethernet-1/1")]
bad = [("huawei", "system-view"), ("huawei", "show vlan"), ("dell", "show run; reload"), ("cisco", "show run | tee x"),
       ("cisco", "configure terminal"), ("paloalto", "show a\ncommit"), ("dell", "delete startup-config"), ("cisco", "show no shutdown"), ("nokia", "set / system name host x")]
for v, x in ok: assert r(v, x) is None, (v, x)
for v, x in bad: assert r(v, x), (v, x)
assert c("cisco", ["interface g0/1", "shutdown"]) is None and c("cisco", ["reload"])
print("guard ok")
