import test from "node:test";
import assert from "node:assert/strict";
import { normalizeEmployeeSeed, parseEmployeeSeed } from "../src/database/employeeSeed.js";

test("private employee seed JSON normalizes optional fields and preserves badge strings", () => {
  const employees = parseEmployeeSeed(JSON.stringify([{
    badge_id: "000012",
    name: "Example Test Employee",
    department: "Test",
    whatsapp_number: "",
    total_points: 10
  }]));

  assert.deepEqual(employees, [{
    badgeId: "000012",
    name: "Example Test Employee",
    department: "Test",
    totalPoints: 10,
    whatsapp: null
  }]);
});

test("employee seed rejects empty lists, invalid JSON, and invalid points", () => {
  assert.throws(() => normalizeEmployeeSeed([]), /non-empty JSON array/);
  assert.throws(() => parseEmployeeSeed("{"), /valid JSON/);
  assert.throws(() => normalizeEmployeeSeed([{
    badge_id: "TEST-1",
    name: "Example Employee",
    total_points: -1
  }]), /non-negative integer/);
});

test("employee seed requires names and rejects duplicate badge IDs", () => {
  assert.throws(() => normalizeEmployeeSeed([{ badge_id: "TEST-1" }]), /requires badge_id and name/);
  assert.throws(() => normalizeEmployeeSeed([
    { badge_id: "TEST-1", name: "Employee One" },
    { badge_id: "TEST-1", name: "Employee Two" }
  ]), /repeats badge_id/);
});
