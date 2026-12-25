/** One port has several spellings: "GE0/0/1" in LLDP lists, "GigabitEthernet0/0/1" in the config. */
const SHORT: Record<string, string> = { gigabitethernet: "ge", xgigabitethernet: "xge", ethernet: "eth" };

/** The same text for every spelling of a port, to compare with. */
export function portKey(name: string): string {
  const clean = name.replace(/["\s]/g, "").toLowerCase();
  return clean.replace(/^[a-z]+(?=\d+\/)/, (type) => SHORT[type] ?? type);
}

export const hasPort = (ports: string[], name: string): boolean => ports.some((p) => portKey(p) === portKey(name));
