import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function escapeAppleScript(text) {
  return String(text ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, " ");
}

function escapePowerShell(text) {
  return String(text ?? "")
    .replace(/'/g, "''")
    .replace(/\r?\n/g, " ");
}

export function commandExistsInPath(commandName, envPath = process.env.PATH || "") {
  if (!commandName) return false;
  const dirs = String(envPath).split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, commandName);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch {
      // keep searching
    }
  }
  return false;
}

export function buildNotificationCommand(payload, platform = process.platform) {
  const title = String(payload?.title || "Hoop 偏航提醒").slice(0, 120);
  const subtitle = String(payload?.subtitle || "").slice(0, 120);
  const message = String(payload?.message || "检测到 Agent 偏离原话约束").slice(0, 260);

  if (platform === "darwin") {
    const parts = [
      `display notification "${escapeAppleScript(message)}"`,
      `with title "${escapeAppleScript(title)}"`
    ];
    if (subtitle) parts.push(`subtitle "${escapeAppleScript(subtitle)}"`);
    return { command: "osascript", args: ["-e", parts.join(" ")] };
  }

  if (platform === "linux") {
    const fullTitle = subtitle ? `${title} · ${subtitle}` : title;
    return {
      command: "notify-send",
      args: ["--app-name=Hoop", "--urgency=critical", fullTitle, message]
    };
  }

  if (platform === "win32") {
    const fullTitle = escapePowerShell(subtitle ? `${title} - ${subtitle}` : title);
    const body = escapePowerShell(message);
    const script = [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "$n = New-Object System.Windows.Forms.NotifyIcon;",
      "$n.Icon = [System.Drawing.SystemIcons]::Warning;",
      "$n.BalloonTipIcon = 'Warning';",
      `$n.BalloonTipTitle = '${fullTitle}';`,
      `$n.BalloonTipText = '${body}';`,
      "$n.Visible = $true;",
      "$n.ShowBalloonTip(5000);",
      "Start-Sleep -Milliseconds 300;",
      "$n.Dispose();"
    ].join(" ");
    return {
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script]
    };
  }

  return null;
}

export function createDriftNotifier(options = {}) {
  const enabled = options.enabled !== false;
  const platform = options.platform || process.platform;
  const spawnFn = options.spawnFn || spawn;
  const checkCommandFn = options.checkCommandFn || commandExistsInPath;
  const notifiedKeys = new Set();

  function eventKey(session) {
    if (!session) return "";
    const pending = session.pendingDecision;
    const token = pending?.id || pending?.signature || session.trajectory?.summary || session.updatedAt || "drift";
    return `${session.id || "default"}:${session.status}:${token}`;
  }

  function notifySession(session) {
    if (!enabled || !session) return { sent: false, reason: "disabled" };
    if (session.status !== "drift") return { sent: false, reason: "not-drift" };

    const key = eventKey(session);
    if (notifiedKeys.has(key)) return { sent: false, reason: "duplicate", key };

    const spec = buildNotificationCommand(
      {
        title: "Hoop 检测到偏航",
        subtitle: `${session.project || "项目"} · ${session.title || session.id}`,
        message: session.pendingDecision?.why || session.pendingDecision?.agentDirection || session.trajectory?.summary || "Agent 行动偏离原话约束"
      },
      platform
    );

    if (!spec) return { sent: false, reason: "unsupported-platform", key };
    if (platform === "linux" && !checkCommandFn("notify-send")) {
      return { sent: false, reason: "missing-binary", key };
    }

    notifiedKeys.add(key);

    try {
      const child = spawnFn(spec.command, spec.args, {
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      child?.on?.("error", () => {});
      child?.unref?.();
      return { sent: true, key, command: spec.command, args: spec.args };
    } catch {
      return { sent: false, reason: "spawn-error", key };
    }
  }

  function scanSessions(sessions = []) {
    const results = [];
    for (const session of sessions) {
      const res = notifySession(session);
      if (res.sent) results.push(res);
    }
    return results;
  }

  return {
    enabled,
    notifiedKeys,
    notifySession,
    scanSessions
  };
}
