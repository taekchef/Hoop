import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SERVICE_NAME = "com.taekchef.Hoop.analyzer";

const COMMAND_TIMEOUT_MS = 10_000;

const ERRORS = {
  keychainWrite: "密钥未能保存到 Mac 钥匙串，设置未更改。请检查钥匙串是否已解锁，或改用 HOOP_ANALYZER_API_KEY、DEEPSEEK_API_KEY、OPENAI_API_KEY 环境变量。",
  keychainDelete: "未能从 Mac 钥匙串清除密钥，请检查钥匙串权限后重试。",
  storageUnavailable: "无法保存模型密钥：系统密钥环不可用或已锁定，且当前用户配置目录不可写。请解锁密钥环、检查配置目录权限，或设置 HOOP_ANALYZER_API_KEY、DEEPSEEK_API_KEY、OPENAI_API_KEY 环境变量。",
  fileWrite: "密钥未能保存到用户配置目录（0600 文件），设置未更改。请检查目录权限，或改用 HOOP_ANALYZER_API_KEY、DEEPSEEK_API_KEY、OPENAI_API_KEY 环境变量。",
  fileDelete: "未能从用户配置目录清除已保存的密钥，请检查文件权限后重试。"
};

export function keychainAccount(projectDir) {
  return crypto.createHash("sha256").update(path.resolve(projectDir)).digest("hex").slice(0, 20);
}

function defaultRunProcess(command, args, { input, timeoutMs = COMMAND_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      const error = new Error("Credential helper timed out");
      error.code = "ETIMEDOUT";
      reject(error);
    }, timeoutMs);
    timer.unref?.();

    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.stdin.on("error", () => {});

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const safeError = new Error(error.code || "Credential helper failed");
      safeError.code = error.code;
      reject(safeError);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code: typeof code === "number" ? code : 1,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8")
      });
    });

    if (input !== undefined) child.stdin.write(String(input), "utf8");
    child.stdin.end();
  });
}

function resolveUserConfigDir(platform, env, homedir) {
  if (env.HOOP_CONFIG_DIR) return path.resolve(env.HOOP_CONFIG_DIR);
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || env.APPDATA || path.join(homedir, "AppData", "Local");
    return path.join(base, "Hoop");
  }
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg) return path.join(xdg, "hoop");
  return path.join(homedir, ".config", "hoop");
}

function readJsonStore(fsApi, filePath) {
  try {
    const parsed = JSON.parse(fsApi.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    return {};
  }
}

function writeJsonStoreAtomic(fsApi, filePath, data, platform) {
  const dir = path.dirname(filePath);
  fsApi.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fsApi.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    if (platform !== "win32") {
      try { fsApi.chmodSync(tempPath, 0o600); } catch {}
    }
    fsApi.renameSync(tempPath, filePath);
  } catch (error) {
    try { fsApi.unlinkSync(tempPath); } catch {}
    throw error;
  }
}

function isFileStoreWritable(fsApi, filePath) {
  const dir = path.dirname(filePath);
  const probe = path.join(dir, `.hoop-write-probe-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  try {
    fsApi.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (fsApi.existsSync(filePath)) {
      fsApi.accessSync(filePath, fsApi.constants.R_OK | fsApi.constants.W_OK);
    }
    fsApi.writeFileSync(probe, "", { encoding: "utf8", mode: 0o600 });
    fsApi.unlinkSync(probe);
    return true;
  } catch {
    try { fsApi.unlinkSync(probe); } catch {}
    return false;
  }
}

const DPAPI_PROTECT_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Security",
  "$s=[Console]::In.ReadToEnd()",
  "$b=[System.Text.Encoding]::UTF8.GetBytes($s)",
  "$p=[System.Security.Cryptography.ProtectedData]::Protect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($p))"
].join("; ");

const DPAPI_UNPROTECT_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Security",
  "$c=[Console]::In.ReadToEnd().Trim()",
  "$b=[Convert]::FromBase64String($c)",
  "$p=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($p))"
].join("; ");

const DPAPI_PROBE_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Security",
  "[void][System.Security.Cryptography.ProtectedData]",
  "[Console]::Out.Write('ok')"
].join("; ");

export function createCredentialAdapter(options = {}) {
  const getPlatform = () => options.platform ?? process.platform;
  const getEnv = () => options.env ?? process.env;
  const getHomedir = () => (typeof options.homedir === "function" ? options.homedir() : options.homedir ?? os.homedir());
  const runProcess = options.runProcess ?? defaultRunProcess;
  const fsApi = options.fs ?? fs;

  function fallbackFilePath() {
    return path.join(resolveUserConfigDir(getPlatform(), getEnv(), getHomedir()), "credentials.json");
  }

  function dpapiFilePath() {
    return path.join(resolveUserConfigDir(getPlatform(), getEnv(), getHomedir()), "credentials.dpapi.json");
  }

  function readFallback(account) {
    const store = readJsonStore(fsApi, fallbackFilePath());
    return typeof store[account] === "string" ? store[account] : "";
  }

  function writeFallback(account, secret) {
    const filePath = fallbackFilePath();
    try {
      const store = readJsonStore(fsApi, filePath);
      store[account] = secret;
      writeJsonStoreAtomic(fsApi, filePath, store, getPlatform());
    } catch {
      throw new Error(ERRORS.fileWrite);
    }
  }

  function deleteFallback(account) {
    const filePath = fallbackFilePath();
    if (!fsApi.existsSync(filePath)) return;
    try {
      const store = readJsonStore(fsApi, filePath);
      if (!(account in store)) return;
      delete store[account];
      writeJsonStoreAtomic(fsApi, filePath, store, getPlatform());
    } catch {
      throw new Error(ERRORS.fileDelete);
    }
  }

  async function runPowerShell(script, input) {
    for (const exe of ["powershell.exe", "pwsh"]) {
      try {
        return await runProcess(exe, ["-NoProfile", "-NonInteractive", "-Command", script], { input });
      } catch (error) {
        if (error?.code === "ENOENT") continue;
        throw error;
      }
    }
    const error = new Error("PowerShell not found");
    error.code = "ENOENT";
    throw error;
  }

  async function isMacKeychainAvailable() {
    if (options.platform === "darwin" && options.runProcess) return true;
    try {
      fsApi.accessSync("/usr/bin/security", fsApi.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }

  async function probeLinuxSecretService() {
    try {
      const result = await runProcess("secret-tool", ["lookup", "service", SERVICE_NAME, "account", "__hoop_probe__"]);
      if (result.code === 0) return true;
      // secret-tool exits 1 with empty stderr when daemon is reachable and item does not exist.
      return result.code === 1 && result.stderr.trim() === "";
    } catch {
      return false;
    }
  }

  async function probeWindowsDpapi() {
    if (!isFileStoreWritable(fsApi, dpapiFilePath())) return false;
    try {
      const result = await runPowerShell(DPAPI_PROBE_SCRIPT);
      return result.code === 0 && result.stdout.trim() === "ok";
    } catch {
      return false;
    }
  }

  async function inspect() {
    const platform = getPlatform();
    if (platform === "darwin") {
      if (await isMacKeychainAvailable()) {
        return { backend: "keychain", writable: true };
      }
    } else if (platform === "win32") {
      if (await probeWindowsDpapi()) {
        return { backend: "dpapi", writable: true };
      }
    } else {
      if (await probeLinuxSecretService()) {
        return { backend: "secret-service", writable: true };
      }
    }

    if (isFileStoreWritable(fsApi, fallbackFilePath())) {
      return { backend: "file", writable: true };
    }
    return { backend: "unavailable", writable: false };
  }

  async function ensureWritable() {
    const info = await inspect();
    if (!info.writable) {
      throw new Error(ERRORS.storageUnavailable);
    }
    return info;
  }

  async function read(account) {
    const platform = getPlatform();
    if (platform === "darwin") {
      try {
        const result = await runProcess("/usr/bin/security", [
          "find-generic-password", "-w", "-s", SERVICE_NAME, "-a", account
        ]);
        if (result.code === 0 && result.stdout.trim()) {
          return { secret: result.stdout.trim(), source: "keychain" };
        }
      } catch {}
    } else if (platform === "win32") {
      const store = readJsonStore(fsApi, dpapiFilePath());
      if (typeof store[account] === "string" && store[account]) {
        try {
          const result = await runPowerShell(DPAPI_UNPROTECT_SCRIPT, store[account]);
          if (result.code === 0 && result.stdout.trim()) {
            return { secret: result.stdout.trim(), source: "dpapi" };
          }
        } catch {}
      }
    } else {
      try {
        const result = await runProcess("secret-tool", [
          "lookup", "service", SERVICE_NAME, "account", account
        ]);
        if (result.code === 0 && result.stdout.trim()) {
          return { secret: result.stdout.trim(), source: "secret-service" };
        }
      } catch {}
    }

    const fallback = readFallback(account);
    if (fallback) return { secret: fallback, source: "file" };
    return { secret: "", source: "none" };
  }

  async function write(account, secret) {
    if (!secret) return null;
    const platform = getPlatform();

    if (platform === "darwin") {
      if (await isMacKeychainAvailable()) {
        try {
          const result = await runProcess("/usr/bin/security", [
            "add-generic-password", "-U", "-s", SERVICE_NAME, "-a", account, "-w", secret
          ]);
          if (result.code === 0) return "keychain";
        } catch {}
        // Never leak command arguments (including the key) in errors.
        throw new Error(ERRORS.keychainWrite);
      }
    } else if (platform === "win32") {
      try {
        const result = await runPowerShell(DPAPI_PROTECT_SCRIPT, secret);
        if (result.code === 0 && result.stdout.trim()) {
          const filePath = dpapiFilePath();
          const store = readJsonStore(fsApi, filePath);
          store[account] = result.stdout.trim();
          writeJsonStoreAtomic(fsApi, filePath, store, platform);
          return "dpapi";
        }
      } catch {}
    } else {
      try {
        const result = await runProcess("secret-tool", [
          "store", "--label=Hoop Analyzer API Key", "service", SERVICE_NAME, "account", account
        ], { input: secret });
        if (result.code === 0) {
          // Remove any stale fallback entry so secret-service is the single source of truth.
          try { deleteFallback(account); } catch {}
          return "secret-service";
        }
      } catch {}
    }

    if (!isFileStoreWritable(fsApi, fallbackFilePath())) {
      throw new Error(ERRORS.storageUnavailable);
    }
    writeFallback(account, secret);
    return "file";
  }

  async function remove(account) {
    const platform = getPlatform();
    if (platform === "darwin") {
      if (await isMacKeychainAvailable()) {
        try {
          const result = await runProcess("/usr/bin/security", [
            "delete-generic-password", "-s", SERVICE_NAME, "-a", account
          ]);
          // Exit code 44 is errSecItemNotFound on macOS security CLI.
          if (result.code !== 0 && result.code !== 44 && !/could not be found/i.test(result.stderr)) {
            throw new Error(ERRORS.keychainDelete);
          }
        } catch (error) {
          if (error instanceof Error && error.message === ERRORS.keychainDelete) throw error;
          throw new Error(ERRORS.keychainDelete);
        }
      }
    } else if (platform === "win32") {
      const filePath = dpapiFilePath();
      if (fsApi.existsSync(filePath)) {
        try {
          const store = readJsonStore(fsApi, filePath);
          if (account in store) {
            delete store[account];
            writeJsonStoreAtomic(fsApi, filePath, store, platform);
          }
        } catch {
          throw new Error(ERRORS.fileDelete);
        }
      }
    } else {
      try {
        await runProcess("secret-tool", [
          "clear", "service", SERVICE_NAME, "account", account
        ]);
      } catch {}
    }

    deleteFallback(account);
  }

  return {
    read,
    write,
    delete: remove,
    inspect,
    ensureWritable,
    fallbackFilePath,
    dpapiFilePath
  };
}

export const defaultCredentialAdapter = createCredentialAdapter();
