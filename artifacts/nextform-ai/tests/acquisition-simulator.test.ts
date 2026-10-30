import assert from "node:assert/strict";
import { calculateAcquisitionScenarios } from "../src/lib/acquisition-simulator.js";

const scenarios = calculateAcquisitionScenarios({
  leadsPerMonth: 100,
  adBudget: 500,
  averageTicket: 1000,
});
assert.deepEqual(scenarios.map((scenario) => scenario.conversionRate), [0.02, 0.05, 0.1]);
assert.deepEqual(scenarios.map((scenario) => scenario.grossRevenue), [2000, 5000, 10000]);
assert.deepEqual(scenarios.map((scenario) => scenario.netAfterAds), [1500, 4500, 9500]);
assert.deepEqual(calculateAcquisitionScenarios({
  leadsPerMonth: 0,
  adBudget: 0,
  averageTicket: 0,
}).map((scenario) => scenario.netAfterAds), [0, 0, 0]);

process.stdout.write("PASS: acquisition simulator uses explicit conversion assumptions and subtracts the ad budget\n");
