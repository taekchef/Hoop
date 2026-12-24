import { createCodexObserver, discoverCodexProjects } from "./codex-observer.mjs";
import { createClaudeObserver, discoverClaudeProjects } from "./claude-observer.mjs";
import { doctor as installerDoctor, genericMcpConfig, install as installerInstall, uninstall as installerUninstall } from "./install.mjs";

const REQUIRED_ADAPTER_METHODS = ["discoverProjects", "createObserver", "install", "uninstall", "doctor"];

export function validateAdapter(adapter) {
  if (!adapter || typeof adapter !== "object") throw new Error("Adapter must be an object.");
  if (typeof adapter.id !== "string" || !adapter.id.trim()) throw new Error("Adapter must define a non-empty string id.");
  if (typeof adapter.label !== "string" || !adapter.label.trim()) throw new Error(`Adapter ${adapter.id} must define a non-empty string label.`);
  if (!adapter.capabilities || typeof adapter.capabilities !== "object") throw new Error(`Adapter ${adapter.id} must define capabilities.`);
  for (const method of REQUIRED_ADAPTER_METHODS) {
    if (typeof adapter[method] !== "function") throw new Error(`Adapter ${adapter.id} must implement ${method}().`);
  }
  return adapter;
}

export const codexAdapter = Object.freeze({
  id: "codex",
  label: "Codex",
  capabilities: Object.freeze({
    localObserver: true,
    projectDiscovery: true,
    hooks: true,
    mcp: true,
    observationSources: Object.freeze(["codex-local"]),
    steering: "manual"
  }),
  discoverProjects(options = {}) {
    return discoverCodexProjects(options.sessionsRoot);
  },
  createObserver(projectDir, options = {}) {
    return createCodexObserver(projectDir, options);
  },
  install(projectDir) {
    return installerInstall("codex", projectDir);
  },
  uninstall(projectDir) {
    return installerUninstall("codex", projectDir);
  },
  doctor(projectDir) {
    return installerDoctor(projectDir).codex;
  }
});

export const claudeAdapter = Object.freeze({
  id: "claude",
  label: "Claude Code",
  capabilities: Object.freeze({
    localObserver: true,
    projectDiscovery: true,
    hooks: true,
    mcp: true,
    observationSources: Object.freeze(["claude-local"]),
    steering: "manual"
  }),
  discoverProjects(options = {}) {
    return discoverClaudeProjects(options.claudeProjectsRoot || options.projectsRoot, options.now?.());
  },
  createObserver(projectDir, options = {}) {
    return createClaudeObserver(projectDir, options);
  },
  install(projectDir) {
    return installerInstall("claude", projectDir);
  },
  uninstall(projectDir) {
    return installerUninstall("claude", projectDir);
  },
  doctor(projectDir) {
    return installerDoctor(projectDir).claude;
  }
});

export const genericMcpAdapter = Object.freeze({
  id: "generic",
  label: "Generic MCP",
  capabilities: Object.freeze({
    localObserver: false,
    projectDiscovery: false,
    hooks: false,
    mcp: true,
    observationSources: Object.freeze([]),
    steering: "mcp"
  }),
  async discoverProjects() {
    return [];
  },
  createObserver() {
    return null;
  },
  install(projectDir) {
    return installerInstall("generic", projectDir);
  },
  uninstall(projectDir) {
    return installerUninstall("generic", projectDir);
  },
  doctor(projectDir) {
    return {
      ...installerDoctor(projectDir).generic,
      mcpConfig: genericMcpConfig(projectDir)
    };
  },
  mcpConfig(projectDir) {
    return genericMcpConfig(projectDir);
  }
});

export function createAdapterRegistry(initialAdapters = [codexAdapter, claudeAdapter, genericMcpAdapter]) {
  const adapters = new Map();

  function register(adapter) {
    validateAdapter(adapter);
    adapters.set(adapter.id, adapter);
    return adapter;
  }

  for (const adapter of initialAdapters) register(adapter);

  function get(id) {
    return adapters.get(id) || null;
  }

  function list() {
    return [...adapters.values()];
  }

  function ids() {
    return [...adapters.keys()];
  }

  function metadata() {
    return list().map((adapter) => ({
      id: adapter.id,
      label: adapter.label,
      capabilities: {
        ...adapter.capabilities,
        observationSources: [...(adapter.capabilities.observationSources || [])]
      }
    }));
  }

  function findByObservationSource(source) {
    if (!source) return null;
    return list().find((adapter) => (adapter.capabilities.observationSources || []).includes(source)) || null;
  }

  function isIndependentSource(source) {
    const adapter = findByObservationSource(source);
    return Boolean(adapter?.capabilities?.localObserver);
  }

  async function discoverProjects(options = {}) {
    const merged = new Map();
    const discoverable = list().filter((adapter) => adapter.capabilities.projectDiscovery);
    const results = await Promise.allSettled(
      discoverable.map(async (adapter) => ({
        id: adapter.id,
        projects: await adapter.discoverProjects(options)
      }))
    );
    for (const outcome of results) {
      if (outcome.status !== "fulfilled") continue;
      const { id, projects } = outcome.value;
      for (const project of projects || []) {
        if (!project?.path) continue;
        const existing = merged.get(project.path);
        if (existing) {
          if (!existing.hosts.includes(id)) existing.hosts.push(id);
        } else {
          merged.set(project.path, {
            name: project.name,
            path: project.path,
            hosts: [id]
          });
        }
      }
    }
    return [...merged.values()].slice(0, 30);
  }

  function doctor(projectDir) {
    const base = installerDoctor(projectDir);
    const adapterStatus = {};
    for (const adapter of list()) {
      try {
        adapterStatus[adapter.id] = adapter.doctor(projectDir);
      } catch (e) {
        adapterStatus[adapter.id] = { error: e instanceof Error ? e.message : String(e) };
      }
    }
    const mcpConfig = genericMcpConfig(projectDir);
    return {
      ...base,
      ...adapterStatus,
      mcpConfig,
      snippets: {
        generic: JSON.stringify(mcpConfig, null, 2)
      }
    };
  }

  return {
    register,
    get,
    list,
    ids,
    metadata,
    findByObservationSource,
    isIndependentSource,
    discoverProjects,
    doctor
  };
}

export const defaultRegistry = createAdapterRegistry();

export function registerAdapter(adapter) {
  return defaultRegistry.register(adapter);
}
