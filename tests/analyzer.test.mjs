import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { analyzeWithModel, compactEvidence, deleteAnalyzerApiKey, getAnalyzerConfig, hostAssistedAnalysis, saveAnalyzerConfig, setCredentialAdapter, testAnalyzer } from "../src/core/analyzer.mjs";
import { createCredentialAdapter, keychainAccount } from "../src/core/credentials.mjs";
import { modelUsage, startModelRequest } from "../src/core/usage.mjs";
import { checkDirection, setIntent } from "../src/core/service.mjs";

test("host-assisted mode surfaces only an explicitly consequential check", () => {
  assert.equal(hostAssistedAnalysis({ impact: "low", reversibility: "easy" }).status, "aligned");
  assert.equal(hostAssistedAnalysis({ impact: "high", reversibility: "hard" }).status, "fork");
});

test("configured model returns structured semantic direction analysis", async (t) => {
  let requestBody;
  let authorization;
  const server = http.createServer(async (request, response) => {
    authorization = request.headers.authorization;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requestBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        status: "fork",
        score: 0.31,
        confidence: 0.93,
        human_summary: "Keep notes in one hierarchy.",
        agent_summary: "Create separate navigation.",
        reason: "The proposed information architecture conflicts with the explicit direction."
      }) } }]
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const port = server.address().port;

  const result = await analyzeWithModel({ endpoint: `http://127.0.0.1:${port}/v1`, model: "semantic-test", timeoutMs: 2000 }, "secret-test-key", {
    human_direction: "Keep notes in one hierarchy.",
    proposed_agent_direction: "Create separate navigation."
  });

  assert.equal(result.status, "fork");
  assert.equal(result.source, "model");
  assert.equal(authorization, "Bearer secret-test-key");
  assert.equal(requestBody.model, "semantic-test");
  assert.equal(requestBody.max_tokens, 700);
  assert.match(requestBody.messages[1].content, /separate navigation/);
  assert.equal(requestBody.thinking, undefined);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 1, confidence: .9 }) } }] }));
  });
  await analyzeWithModel({ endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", timeoutMs: 2000 }, "test-only", {});
  assert.deepEqual(requestBody.thinking, { type: "disabled" });
});

test("checks report actual usage including failures and bound transmitted evidence without a daily cap", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-budget-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(JSON.stringify({ usage: { prompt_tokens: 150, completion_tokens: 50 } }), { status: 503 });
  });
  const input = { mode: "model", model: "usage-test", endpoint: "https://example.invalid/v1", apiKey: "test-only" };
  await assert.rejects(testAnalyzer(root, input), /503/);
  await assert.rejects(testAnalyzer(root, input), /503/);
  assert.equal(calls, 2);
  assert.deepEqual({ ...modelUsage(root), date: "today" }, { date: "today", requests: 2, completed: 0, failed: 2, inputTokens: 300, outputTokens: 100, unreported: 0 });
  await Promise.all(Array.from({ length: 101 }, () => startModelRequest(root)));
  assert.equal(modelUsage(root).requests, 103, "Hoop must not impose an arbitrary daily cap");
  const evidence = Array.from({ length: 12 }, (_, id) => ({ id: String(id), role: id % 2 ? "assistant" : "human", text: "字".repeat(2200), secretField: "not part of the packet" }));
  const packet = compactEvidence(evidence);
  assert.ok(packet.reduce((n, e) => n + e.text.length, 0) <= 5700);
  assert.ok(packet.every((e) => !Object.hasOwn(e, "secretField")));
  assert.equal(packet[0].id, "0");
  assert.equal(packet.at(-1).id, "11");
});

test("configured model drives the real direction state", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-analyzer-"));
  const previousApiKey = process.env.HOOP_ANALYZER_API_KEY;
  process.env.HOOP_ANALYZER_API_KEY = "integration-test-key";
  t.after(() => {
    if (previousApiKey === undefined) delete process.env.HOOP_ANALYZER_API_KEY;
    else process.env.HOOP_ANALYZER_API_KEY = previousApiKey;
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        status: "fork",
        score: 0.28,
        confidence: 0.95,
        human_summary: "Keep excerpts beside normal notes.",
        agent_summary: "Build a separate excerpt area.",
        reason: "The proposed hierarchy contradicts the user's explicit constraint."
      }) } }]
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    model: "semantic-test"
  });
  setIntent(projectDir, "新增摘抄本，但必须和普通笔记保持平级。", { constraints: ["不要新建独立导航。"] });
  const { state, result } = await checkDirection(projectDir, {
    direction: "创建独立的摘抄子系统，拥有自己的导航和排序。",
    impact: "high",
    reversibility: "hard"
  });

  assert.equal(result.status, "fork");
  assert.equal(result.analyzer, "model");
  assert.equal(state.pendingDecision.humanDirection, "Keep excerpts beside normal notes.");
  assert.equal(state.pendingDecision.agentDirection, "Build a separate excerpt area.");
});

test("credential adapter supports macOS keychain, Linux secret-tool via stdin, Windows DPAPI via stdin, and 0600 fallback", async (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-cred-home-"));
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-cred-proj-"));
  t.after(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  // Account hash preserves existing macOS keychain format.
  const expectedAccount = crypto.createHash("sha256").update(path.resolve(projectDir)).digest("hex").slice(0, 20);
  const account = keychainAccount(projectDir);
  assert.equal(account, expectedAccount);

  // 1. macOS Keychain: read, write, delete, and never leak key on error.
  const macStore = new Map();
  let failMacWrite = false;
  const macAdapter = createCredentialAdapter({
    platform: "darwin",
    homedir: tmpHome,
    env: {},
    runProcess: async (cmd, args) => {
      assert.equal(cmd, "/usr/bin/security");
      if (args[0] === "add-generic-password") {
        if (failMacWrite) return { code: 1, stdout: "", stderr: "User interaction is not allowed" };
        macStore.set(args[args.indexOf("-a") + 1], args[args.indexOf("-w") + 1]);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "find-generic-password") {
        const value = macStore.get(args[args.indexOf("-a") + 1]);
        return value ? { code: 0, stdout: `${value}\n`, stderr: "" } : { code: 44, stdout: "", stderr: "could not be found" };
      }
      if (args[0] === "delete-generic-password") {
        const existed = macStore.delete(args[args.indexOf("-a") + 1]);
        return existed ? { code: 0, stdout: "", stderr: "" } : { code: 44, stdout: "", stderr: "could not be found" };
      }
      return { code: 1, stdout: "", stderr: "unexpected" };
    }
  });
  assert.deepEqual(await macAdapter.inspect(), { backend: "keychain", writable: true });
  assert.equal(await macAdapter.write(account, "mac-secret-123"), "keychain");
  assert.deepEqual(await macAdapter.read(account), { secret: "mac-secret-123", source: "keychain" });
  await macAdapter.delete(account);
  assert.deepEqual(await macAdapter.read(account), { secret: "", source: "none" });
  failMacWrite = true;
  await assert.rejects(
    macAdapter.write(account, "super-secret-never-leak"),
    (error) => /钥匙串/.test(error.message) && !error.message.includes("super-secret-never-leak")
  );

  // 2. Linux Secret Service via secret-tool passing secret over stdin, not argv.
  const linuxStore = new Map();
  const linuxCalls = [];
  const linuxSecretAdapter = createCredentialAdapter({
    platform: "linux",
    homedir: tmpHome,
    env: { HOOP_CONFIG_DIR: path.join(tmpHome, "linux-secret") },
    runProcess: async (cmd, args, opts = {}) => {
      linuxCalls.push({ cmd, args, input: opts.input });
      assert.equal(cmd, "secret-tool");
      const acc = args[args.indexOf("account") + 1];
      if (args[0] === "store") {
        assert.ok(!args.includes(opts.input), "secret must be passed via stdin, not CLI arguments");
        linuxStore.set(acc, opts.input);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "lookup") {
        const value = linuxStore.get(acc);
        return value ? { code: 0, stdout: `${value}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
      }
      if (args[0] === "clear") {
        linuxStore.delete(acc);
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "unexpected" };
    }
  });
  assert.deepEqual(await linuxSecretAdapter.inspect(), { backend: "secret-service", writable: true });
  assert.equal(await linuxSecretAdapter.write(account, "linux-secret-456"), "secret-service");
  assert.deepEqual(await linuxSecretAdapter.read(account), { secret: "linux-secret-456", source: "secret-service" });
  await linuxSecretAdapter.delete(account);
  assert.deepEqual(await linuxSecretAdapter.read(account), { secret: "", source: "none" });

  // 3. Linux headless fallback to 0600 per-user file when secret-tool is missing.
  const fallbackDir = path.join(tmpHome, "linux-fallback");
  const linuxFallbackAdapter = createCredentialAdapter({
    platform: "linux",
    homedir: tmpHome,
    env: { HOOP_CONFIG_DIR: fallbackDir },
    runProcess: async () => {
      const err = new Error("ENOENT");
      err.code = "ENOENT";
      throw err;
    }
  });
  assert.deepEqual(await linuxFallbackAdapter.inspect(), { backend: "file", writable: true });
  assert.equal(await linuxFallbackAdapter.write(account, "fallback-secret-789"), "file");
  const fallbackPath = linuxFallbackAdapter.fallbackFilePath();
  assert.ok(!fallbackPath.startsWith(projectDir), "fallback secrets file must live outside project repository");
  assert.equal(fs.statSync(fallbackPath).mode & 0o777, 0o600);
  assert.deepEqual(await linuxFallbackAdapter.read(account), { secret: "fallback-secret-789", source: "file" });
  await linuxFallbackAdapter.delete(account);
  assert.deepEqual(await linuxFallbackAdapter.read(account), { secret: "", source: "none" });

  // 4. Windows DPAPI via PowerShell passing secret over stdin and storing encrypted blob.
  const winConfigDir = path.join(tmpHome, "win-dpapi");
  const winAdapter = createCredentialAdapter({
    platform: "win32",
    homedir: tmpHome,
    env: { HOOP_CONFIG_DIR: winConfigDir },
    runProcess: async (cmd, args, opts = {}) => {
      assert.equal(cmd, "powershell.exe");
      const script = args[args.indexOf("-Command") + 1];
      if (script.includes("[Console]::Out.Write('ok')")) {
        return { code: 0, stdout: "ok", stderr: "" };
      }
      if (script.includes("ProtectedData]::Protect")) {
        assert.match(script, /DataProtectionScope\]::CurrentUser/);
        assert.ok(!args.some((a) => a.includes(opts.input)), "secret must be passed via stdin, not CLI arguments");
        const encrypted = Buffer.from(`dpapi:${opts.input}`, "utf8").toString("base64");
        return { code: 0, stdout: encrypted, stderr: "" };
      }
      if (script.includes("ProtectedData]::Unprotect")) {
        const decoded = Buffer.from(opts.input, "base64").toString("utf8");
        assert.ok(decoded.startsWith("dpapi:"));
        return { code: 0, stdout: decoded.slice("dpapi:".length), stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "unexpected" };
    }
  });
  assert.deepEqual(await winAdapter.inspect(), { backend: "dpapi", writable: true });
  assert.equal(await winAdapter.write(account, "win-secret-abc"), "dpapi");
  const dpapiFileRaw = fs.readFileSync(winAdapter.dpapiFilePath(), "utf8");
  assert.ok(!dpapiFileRaw.includes("win-secret-abc"), "DPAPI store must not contain plaintext key");
  assert.deepEqual(await winAdapter.read(account), { secret: "win-secret-abc", source: "dpapi" });
  await winAdapter.delete(account);
  assert.deepEqual(await winAdapter.read(account), { secret: "", source: "none" });
});

test("non-macOS save, read, update, and delete via fallback file without leaking keys into .hoop", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-nonmac-proj-"));
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-nonmac-cfg-"));
  const savedEnv = {
    HOOP_ANALYZER_API_KEY: process.env.HOOP_ANALYZER_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY
  };
  delete process.env.HOOP_ANALYZER_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.OPENAI_API_KEY;

  const adapter = createCredentialAdapter({
    platform: "linux",
    env: { HOOP_CONFIG_DIR: configDir },
    runProcess: async () => {
      const err = new Error("ENOENT");
      err.code = "ENOENT";
      throw err;
    }
  });
  setCredentialAdapter(adapter);

  t.after(() => {
    setCredentialAdapter(null);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  const initial = await getAnalyzerConfig(projectDir);
  assert.equal(initial.hasApiKey, false);
  assert.equal(initial.hasStoredApiKey, false);
  assert.equal(initial.keyStorage, "file");

  const saved = await saveAnalyzerConfig(projectDir, {
    mode: "model",
    endpoint: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    apiKey: "sk-deepseek-saved-key"
  });
  assert.equal(saved.hasApiKey, true);
  assert.equal(saved.hasStoredApiKey, true);
  assert.equal(saved.keyStorage, "file");
  const analyzerJson = fs.readFileSync(path.join(projectDir, ".hoop", "analyzer.json"), "utf8");
  assert.ok(!analyzerJson.includes("sk-deepseek-saved-key"), "raw API key must never be written into .hoop/analyzer.json");

  let observedAuth = "";
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    observedAuth = options.headers.authorization;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 0.95, confidence: 0.95 }) } }] }));
  });
  const testResult = await testAnalyzer(projectDir);
  assert.equal(testResult.ok, true);
  assert.equal(observedAuth, "Bearer sk-deepseek-saved-key");

  // Delete via saveAnalyzerConfig({ clearApiKey: true })
  const cleared = await saveAnalyzerConfig(projectDir, { clearApiKey: true });
  assert.equal(cleared.hasApiKey, false);
  assert.equal(cleared.hasStoredApiKey, false);

  // Save again and delete via deleteAnalyzerApiKey
  await saveAnalyzerConfig(projectDir, { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash", apiKey: "sk-second-key" });
  const clearedAgain = await deleteAnalyzerApiKey(projectDir);
  assert.equal(clearedAgain.hasApiKey, false);
  assert.equal(clearedAgain.hasStoredApiKey, false);
});

test("provider environment variables (HOOP_ANALYZER_API_KEY, DEEPSEEK_API_KEY, OPENAI_API_KEY) are detected by endpoint", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-env-proj-"));
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-env-cfg-"));
  const savedEnv = {
    HOOP_ANALYZER_API_KEY: process.env.HOOP_ANALYZER_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY
  };
  delete process.env.HOOP_ANALYZER_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.OPENAI_API_KEY;

  setCredentialAdapter(createCredentialAdapter({
    platform: "linux",
    env: { HOOP_CONFIG_DIR: configDir },
    runProcess: async () => { const e = new Error("ENOENT"); e.code = "ENOENT"; throw e; }
  }));

  t.after(() => {
    setCredentialAdapter(null);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  // Fresh project with OPENAI_API_KEY set
  process.env.OPENAI_API_KEY = "sk-openai-env";
  let cfg = await getAnalyzerConfig(projectDir);
  assert.equal(cfg.hasApiKey, true);
  assert.equal(cfg.keyStorage, "environment");
  assert.equal(cfg.keyStorageDetail.envVar, "OPENAI_API_KEY");

  // Fresh project with only DEEPSEEK_API_KEY set
  delete process.env.OPENAI_API_KEY;
  process.env.DEEPSEEK_API_KEY = "sk-deepseek-env";
  cfg = await getAnalyzerConfig(projectDir);
  assert.equal(cfg.hasApiKey, true);
  assert.equal(cfg.keyStorage, "environment");
  assert.equal(cfg.keyStorageDetail.envVar, "DEEPSEEK_API_KEY");

  // Switching to api.deepseek.com succeeds without pasting apiKey when DEEPSEEK_API_KEY is exported
  cfg = await saveAnalyzerConfig(projectDir, { mode: "model", endpoint: "https://api.deepseek.com", model: "deepseek-v4-flash" });
  assert.equal(cfg.hasApiKey, true);
  assert.equal(cfg.keyStorage, "environment");
  assert.equal(cfg.keyStorageDetail.envVar, "DEEPSEEK_API_KEY");

  // HOOP_ANALYZER_API_KEY takes precedence over provider variables
  process.env.HOOP_ANALYZER_API_KEY = "sk-explicit-hoop";
  let observedAuth = "";
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    observedAuth = options.headers.authorization;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: "aligned", score: 0.9, confidence: 0.9 }) } }] }));
  });
  await testAnalyzer(projectDir);
  assert.equal(observedAuth, "Bearer sk-explicit-hoop");
  cfg = await getAnalyzerConfig(projectDir);
  assert.equal(cfg.keyStorageDetail.envVar, "HOOP_ANALYZER_API_KEY");
});

test("pre-test validation rejects unwritable storage and invalid settings with zero token usage", async (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoop-pretest-proj-"));
  const blockerFile = path.join(projectDir, "not-a-directory");
  fs.writeFileSync(blockerFile, "blocks mkdir", "utf8");

  const savedEnv = {
    HOOP_ANALYZER_API_KEY: process.env.HOOP_ANALYZER_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY
  };
  delete process.env.HOOP_ANALYZER_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.OPENAI_API_KEY;

  // Simulate locked/missing Linux keyring AND unwritable config directory
  setCredentialAdapter(createCredentialAdapter({
    platform: "linux",
    env: { HOOP_CONFIG_DIR: path.join(blockerFile, "sub") },
    runProcess: async () => ({ code: 1, stdout: "", stderr: "Cannot create an item in a locked collection" })
  }));

  let fetchCalls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCalls++;
    return new Response("should not be called", { status: 200 });
  });

  t.after(() => {
    setCredentialAdapter(null);
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const cfg = await getAnalyzerConfig(projectDir);
  assert.equal(cfg.keyStorage, "unavailable");
  assert.equal(cfg.keyStorageDetail.writable, false);

  await assert.rejects(
    testAnalyzer(projectDir, {
      mode: "model",
      endpoint: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
      apiKey: "sk-never-spend-tokens"
    }),
    (error) => /环境变量/.test(error.message) && !error.message.includes("sk-never-spend-tokens")
  );

  // Missing model name also rejects before fetch
  await assert.rejects(
    testAnalyzer(projectDir, {
      mode: "model",
      endpoint: "https://api.deepseek.com",
      model: "",
      apiKey: "sk-never-spend-tokens"
    }),
    /模型名/
  );

  // Invalid endpoint rejects with localized Chinese message before fetch
  await assert.rejects(
    testAnalyzer(projectDir, {
      mode: "model",
      endpoint: "not-a-url",
      model: "deepseek-v4-flash",
      apiKey: "sk-never-spend-tokens"
    }),
    /接口地址/
  );

  assert.equal(fetchCalls, 0, "pre-test rejection must never call fetch");
  assert.equal(modelUsage(projectDir).requests, 0, "pre-test rejection must record zero usage");
});
