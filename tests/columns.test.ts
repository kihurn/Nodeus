import assert from "node:assert/strict";
import { it } from "node:test";
import { DEFAULT_COLUMNS, moveColumn, readColumns } from "../src/utils/deviceColumns";

it("keeps a saved choice of columns", () => {
  const saved = { order: moveColumn(DEFAULT_COLUMNS.order, "status", -1), hidden: ["location", "name.uplink"], widths: { device: 300 } };
  assert.equal(saved.order[0], "status");
  assert.deepEqual(readColumns(JSON.stringify(saved)), saved);
});

it("survives a choice from another version or a damaged one", () => {
  const read = readColumns('{"order":["gone","status","status"],"hidden":["gone"],"widths":{"status":5,"gone":90,"device":"x"}}');
  assert.equal(read.order[0], "status");
  assert.deepEqual([...read.order].sort(), [...DEFAULT_COLUMNS.order].sort());
  assert.ok(read.hidden.includes("address") && !read.hidden.includes("status"));
  assert.deepEqual(read.widths, { status: 130 });
  for (const bad of [null, "", "{}", "null", '{"order":3}']) assert.deepEqual(readColumns(bad), DEFAULT_COLUMNS);
});

it("does not move a column past either end", () => {
  const { order } = DEFAULT_COLUMNS;
  assert.equal(moveColumn(order, order[0], -1), order);
  assert.equal(moveColumn(order, order[order.length - 1], 1), order);
});
