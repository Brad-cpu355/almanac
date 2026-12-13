import assert from "node:assert/strict";
import {test} from "node:test";
import {needsAttention} from "../public/renewal-window.js";

const fee = {status:"review", renewal_date:"2027-06-07", reminder_days:60};

test("review and active agreements only warn within the configured window", () => {
  for (const status of ["review", "active"]) {
    const r = {...fee, status};
    assert.equal(needsAttention(r, "2026-12-13"), false);
    assert.equal(needsAttention(r, "2027-04-07"), false);
    assert.equal(needsAttention(r, "2027-04-08"), true);
  }
});

test("zero-day reminders respect the cancellation deadline and closed status", () => {
  const r = {...fee, cancellation_deadline:"2027-05-01", reminder_days:0};
  assert.equal(needsAttention(r, "2027-04-30"), false);
  assert.equal(needsAttention(r, "2027-05-01"), true);
  assert.equal(needsAttention(r, "2027-05-02"), true);
  for (const status of ["cancelled", "completed"]) {
    assert.equal(needsAttention({...r, status}, "2027-06-08"), false);
  }
});
