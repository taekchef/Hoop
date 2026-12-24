import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET_FILES = [
  "public/status.js",
  "public/overlay.js",
  "public/overlay.html",
  "src/core/analyzer.mjs",
  "src/core/direction.mjs"
];

const FORBIDDEN_PATTERNS = [
  /未发现明确冲突|暂未发现冲突|本轮未发现冲突/g,
  /只根据已收到的公开回复/g,
  /尚未确认送达/g,
  /是否落实仍需查看/g,
  /不代表接受/g,
  /现有证据不足/g,
  /未作方向判断/g,
  /不能代替代码审查/g,
  /超过单次输出上限/g,
  /未提供能在任务中核对的原话/g,
  /证据不足以发出方向提醒/g,
  /未发出提醒/g,
  /送达的是你确认的完整文字/g
];

test("user-facing copy stays natural and avoids bureaucratic disclaimers", () => {
  const findings = [];
  for (const relativePath of TARGET_FILES) {
    const content = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
    for (const pattern of FORBIDDEN_PATTERNS) {
      const matches = content.match(pattern);
      if (matches) {
        for (const match of matches) findings.push(`${relativePath}: ${match}`);
      }
    }
  }
  assert.deepEqual(findings, [], `Found forbidden defensive copy:\n${findings.join("\n")}`);
});
