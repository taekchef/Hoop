import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { isEditableTarget, resolveDecisionShortcut } from "../public/shortcuts.js";

const activeContext = {
  busy: false,
  connected: true,
  activePanel: "",
  expanded: true,
  pendingDecision: true
};

test("resolveDecisionShortcut maps 1, 2, and 3 to stay, compare, and ignore when decision view is active", () => {
  assert.equal(resolveDecisionShortcut({ key: "1" }, activeContext), "stay");
  assert.equal(resolveDecisionShortcut({ key: "2" }, activeContext), "compare");
  assert.equal(resolveDecisionShortcut({ key: "3" }, activeContext), "ignore");
  assert.equal(resolveDecisionShortcut({ key: "4" }, activeContext), null);
  assert.equal(resolveDecisionShortcut({ key: "Escape" }, activeContext), null);
});

test("resolveDecisionShortcut suppresses modifier keys, repeat, IME composition, and defaultPrevented events", () => {
  assert.equal(resolveDecisionShortcut({ key: "1", metaKey: true }, activeContext), null);
  assert.equal(resolveDecisionShortcut({ key: "2", ctrlKey: true }, activeContext), null);
  assert.equal(resolveDecisionShortcut({ key: "3", altKey: true }, activeContext), null);
  assert.equal(resolveDecisionShortcut({ key: "1", repeat: true }, activeContext), null);
  assert.equal(resolveDecisionShortcut({ key: "2", isComposing: true }, activeContext), null);
  assert.equal(resolveDecisionShortcut({ key: "3", keyCode: 229 }, activeContext), null);
  assert.equal(resolveDecisionShortcut({ key: "1", defaultPrevented: true }, activeContext), null);
});

test("resolveDecisionShortcut suppresses events targeting editable elements", () => {
  for (const target of [
    { tagName: "INPUT" },
    { tagName: "textarea" },
    { tagName: "SELECT" },
    { tagName: "DIV", isContentEditable: true },
    { tagName: "DIV", getAttribute: (name) => (name === "contenteditable" ? "true" : null) },
    { tagName: "DIV", getAttribute: (name) => (name === "contenteditable" ? "" : null) },
    { tagName: "SPAN", closest: () => ({ tagName: "DIV" }) }
  ]) {
    assert.equal(isEditableTarget(target), true);
    assert.equal(resolveDecisionShortcut({ key: "1", target }, activeContext), null);
  }
  const nonEditable = { tagName: "BUTTON", isContentEditable: false, getAttribute: () => null, closest: () => null };
  assert.equal(isEditableTarget(nonEditable), false);
  assert.equal(resolveDecisionShortcut({ key: "2", target: nonEditable }, activeContext), "compare");
});

test("resolveDecisionShortcut respects busy, disconnected, panel-open, collapsed, and no-decision guards", () => {
  assert.equal(resolveDecisionShortcut({ key: "1" }, { ...activeContext, busy: true }), null);
  assert.equal(resolveDecisionShortcut({ key: "1" }, { ...activeContext, connected: false }), null);
  assert.equal(resolveDecisionShortcut({ key: "1" }, { ...activeContext, activePanel: "settingsPanel" }), null);
  assert.equal(resolveDecisionShortcut({ key: "1" }, { ...activeContext, expanded: false }), null);
  assert.equal(resolveDecisionShortcut({ key: "1" }, { ...activeContext, pendingDecision: false }), null);
});

test("overlay markup and styles expose keycap hints, disabled cursor fix, and reduced-motion rules", () => {
  const html = fs.readFileSync(new URL("../public/overlay.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/overlay.css", import.meta.url), "utf8");

  assert.match(html, /data-decision="stay"[^>]*aria-keyshortcuts="1"[^>]*><kbd class="keycap" aria-hidden="true">1<\/kbd>/);
  assert.match(html, /data-decision="compare"[^>]*aria-keyshortcuts="2"[^>]*><kbd class="keycap" aria-hidden="true">2<\/kbd>/);
  assert.match(html, /data-decision="ignore"[^>]*aria-keyshortcuts="3"[^>]*><kbd class="keycap" aria-hidden="true">3<\/kbd>/);

  assert.match(css, /button:disabled\s*\{\s*cursor:\s*not-allowed;/);
  assert.doesNotMatch(css, /button:disabled\s*\{\s*cursor:\s*wait;/);
  assert.match(css, /button\[aria-busy="true"\][^{]*\{\s*cursor:\s*wait;\s*\}/);
  assert.match(css, /@keyframes hoop-confirm-spark/);
  assert.match(css, /@keyframes hoop-view-enter/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /animation:\s*none\s*!important/);
});
