import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const roots = ["bin", "src", "public", "scripts", "tests"];

function collectFiles(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath, results);
    } else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

const files = roots
  .flatMap((dir) => collectFiles(path.join(repoRoot, dir)))
  .sort((a, b) => path.relative(repoRoot, a).replaceAll(path.sep, "/").localeCompare(path.relative(repoRoot, b).replaceAll(path.sep, "/")));

let failures = 0;

for (const file of files) {
  const rel = path.relative(repoRoot, file).replaceAll(path.sep, "/");
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    failures += 1;
    process.stderr.write(`Syntax check failed: ${rel}\n`);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) process.stderr.write(`${result.error.message}\n`);
  }
}

if (failures > 0) {
  process.stderr.write(`Checked ${files.length} files: ${failures} failed.\n`);
  process.exit(1);
}

process.stdout.write(`Checked ${files.length} JS/MJS files.\n`);
