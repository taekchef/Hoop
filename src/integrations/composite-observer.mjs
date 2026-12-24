import fs from "node:fs";
import path from "node:path";
import { loadState } from "../core/storage.mjs";
import { defaultRegistry } from "./registry.mjs";

export function createCompositeObserver(projectDir, options = {}) {
  const registry = options.registry || defaultRegistry;
  const configFile = path.join(projectDir, ".hoop", "observer.json");
  let enabled = false;
  if (!options.startPaused) {
    try { enabled = JSON.parse(fs.readFileSync(configFile, "utf8")).enabled === true; } catch {}
  }

  const children = new Map();
  const initErrors = new Map();

  for (const adapter of registry.list()) {
    if (!adapter.capabilities?.localObserver) continue;
    try {
      const childOptions = {
        ...options,
        ...(options.adapters?.[adapter.id] || {}),
        startPaused: true,
        persistConfig: false
      };
      const child = adapter.createObserver(projectDir, childOptions);
      if (child) {
        children.set(adapter.id, { adapter, observer: child });
        if (enabled) {
          try { child.setEnabled(true); } catch (e) { initErrors.set(adapter.id, e instanceof Error ? e.message : String(e)); }
        }
      }
    } catch (e) {
      initErrors.set(adapter.id, e instanceof Error ? e.message : String(e));
    }
  }

  function adapterStatus(id, entry) {
    try {
      const s = entry.observer.status();
      return {
        id,
        label: entry.adapter.label,
        enabled: Boolean(s.enabled),
        available: Boolean(s.available),
        sessions: Number(s.sessions || 0),
        error: s.error || "",
        observe: s.observe || "public-messages",
        steering: s.steering || entry.adapter.capabilities?.steering || "manual"
      };
    } catch (e) {
      return {
        id,
        label: entry.adapter.label,
        enabled,
        available: false,
        sessions: 0,
        error: e instanceof Error ? e.message : String(e),
        observe: "public-messages",
        steering: entry.adapter.capabilities?.steering || "manual"
      };
    }
  }

  function status() {
    const perAdapter = {};
    let totalSessions = 0;
    let anyAvailable = false;
    const errors = [];

    for (const [id, message] of initErrors) {
      const adapter = registry.get(id);
      perAdapter[id] = {
        id,
        label: adapter?.label || id,
        enabled,
        available: false,
        sessions: 0,
        error: message,
        observe: "public-messages",
        steering: adapter?.capabilities?.steering || "manual"
      };
      errors.push(`${adapter?.label || id}: ${message}`);
    }

    let healthyAvailableCount = 0;
    for (const [id, entry] of children) {
      const s = adapterStatus(id, entry);
      perAdapter[id] = s;
      totalSessions += s.sessions;
      if (s.available) {
        anyAvailable = true;
        if (!s.error) healthyAvailableCount++;
      }
      if (s.error) errors.push(`${s.label}: ${s.error}`);
    }

    // Fail open per adapter: only surface a top-level blocking observer error if no available adapter is healthy.
    const topError = errors.length && healthyAvailableCount === 0 && (anyAvailable || initErrors.size === children.size + initErrors.size)
      ? errors[0]
      : "";

    return {
      enabled,
      available: anyAvailable,
      sessions: totalSessions,
      error: topError,
      observe: "public-messages",
      steering: "manual",
      adapters: perAdapter
    };
  }

  async function scan() {
    if (!enabled) return;
    await Promise.allSettled(
      [...children.entries()].map(async ([id, entry]) => {
        try {
          await entry.observer.scan();
        } catch (e) {
          initErrors.set(id, e instanceof Error ? e.message : String(e));
        }
      })
    );
  }

  function setEnabled(value) {
    enabled = value === true;
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    const temporary = `${configFile}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify({ enabled }), { mode: 0o600 });
    fs.renameSync(temporary, configFile);
    for (const [id, entry] of children) {
      try {
        entry.observer.setEnabled(enabled);
      } catch (e) {
        initErrors.set(id, e instanceof Error ? e.message : String(e));
      }
    }
    return status();
  }

  function recheck(sessionId) {
    if (!enabled) throw new Error("请先开启这项任务的观察。");
    const state = loadState(projectDir, sessionId);
    const owner = registry.findByObservationSource(state.observation.source)
      || (state.session.host ? registry.get(state.session.host) : null);
    const entry = owner ? children.get(owner.id) : null;
    if (!entry) throw new Error("当前任务的宿主不支持本地重新检查。");
    return entry.observer.recheck(sessionId);
  }

  function close() {
    for (const entry of children.values()) {
      try { entry.observer.close(); } catch {}
    }
  }

  return {
    scan,
    recheck,
    status,
    setEnabled,
    close
  };
}
