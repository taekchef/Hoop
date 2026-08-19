#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assessDirection } from "../src/core/direction.mjs";
import { captureIntent } from "../src/core/mission.mjs";
import { defaultState } from "../src/core/state.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixtureDir = path.join(root, "fixtures");
const files = fs.readdirSync(fixtureDir).filter((name) => name.endsWith(".json")).sort();
let failures = 0;

for (const file of files) {
  const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, file), "utf8"));
  const state = defaultState(path.join("/tmp", `hoop-${file}`));
  captureIntent(state, fixture.intent, "fixture", { newTask: true });
  const { result } = assessDirection(state, {
    direction: fixture.direction,
    impact: fixture.impact,
    reversibility: fixture.reversibility,
    alternatives: fixture.alternatives || []
  });
  const pass = result.status === fixture.expected;
  if (!pass) failures += 1;
  process.stdout.write(`${pass ? "✓" : "✗"} ${fixture.name}\n`);
  process.stdout.write(`  expected ${fixture.expected}, got ${result.status} (${Math.round(result.score * 100)}%)\n`);
  for (const reason of result.reasons || []) process.stdout.write(`  · ${reason}\n`);
}

process.stdout.write(`\n${files.length - failures}/${files.length} fixtures passed.\n`);
if (failures) process.exitCode = 1;
