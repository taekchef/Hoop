export const DECISION_SHORTCUTS = Object.freeze({
  "1": "stay",
  "2": "compare",
  "3": "ignore"
});

export function isEditableTarget(target) {
  if (!target || typeof target !== "object") return false;
  const tag = typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (typeof target.getAttribute === "function") {
    const editable = target.getAttribute("contenteditable");
    if (editable === "" || editable === "true" || editable === "plaintext-only") return true;
  }
  if (typeof target.closest === "function") {
    return Boolean(target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']"));
  }
  return false;
}

export function resolveDecisionShortcut(event, context = {}) {
  if (!event || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return null;
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (isEditableTarget(event.target)) return null;
  if (context.busy || !context.connected || context.activePanel || !context.expanded || !context.pendingDecision) return null;
  return DECISION_SHORTCUTS[event.key] || null;
}
