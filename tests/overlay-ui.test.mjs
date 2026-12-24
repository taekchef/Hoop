import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("Stream G overlay includes 3D liquid mercury SVG defs, mitosis tension bridge, and drift input groove", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/overlay.js", import.meta.url), "utf8");

  // 3D liquid mercury droplet gradients & specular layers
  assert.match(html, /id="mercury-silver-body"/);
  assert.match(html, /id="mercury-amber-body"/);
  assert.match(html, /id="mercury-resolved-caustic"/);
  assert.match(html, /#45CFA0/i);
  assert.match(html, /#E0A43B/i);
  assert.match(html, /#FBBB50/i);

  // Mitosis tension bridge & three sculpted action buttons with keyboard badges
  assert.match(html, /class="tension-bridge-svg"/);
  assert.match(html, /原方向/);
  assert.match(html, /检测到偏航/);
  assert.match(html, /<span>拉回<\/span><kbd>1<\/kbd>/);
  assert.match(html, /<span>对比<\/span><kbd>2<\/kbd>/);
  assert.match(html, /<span>说一句<\/span><kbd>3<\/kbd>/);

  // Drift input concave groove & mirror send button
  assert.match(html, /id="driftInputBar"/);
  assert.match(html, /id="driftInput"/);
  assert.match(html, /<kbd>⌘↵<\/kbd>/);

  // VisionOS smoked glass & reduced-motion fallback
  assert.match(css, /rgba\(18,\s*21,\s*27,\s*0\.84\)/);
  assert.match(css, /backdrop-filter:\s*blur\(28px\)\s*saturate\(160%\)/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);

  // Keyboard shortcuts 1/2/3/Escape and native cornerRadius resize payload
  assert.match(js, /event\.key === "1"/);
  assert.match(js, /event\.key === "2"/);
  assert.match(js, /event\.key === "3"/);
  assert.match(js, /postMessage\(\{\s*height,\s*width,\s*cornerRadius\s*\}\)/);
});
