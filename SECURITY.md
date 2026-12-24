# Security

Hoop is an advisory collaboration layer. It is not a sandbox, permission broker, policy enforcement point, or security boundary.

## Local data

By default Hoop writes compact state to `.hoop/state.json` inside the selected project and binds the visual companion to `127.0.0.1`. It does not require an account, send telemetry, or call an external model in host-assisted mode.

When the user explicitly enables an independent model, Hoop sends only the compact human direction, explicit constraints, retained direction rules, proposed agent direction, impact, reversibility, and alternatives to the configured OpenAI-compatible endpoint. Hoop does not send source files. On macOS, the API key is stored in Keychain rather than the project configuration file.

The state may contain user task text and distilled project rules. Treat it as project data and do not commit it unintentionally.

## Hook behavior

Hooks are designed to fail open. A broken Hoop process should not make the host coding agent unusable. v0.1 does not block tool calls or completion.

## Installer behavior

The installer creates `.hoop-backup` copies before modifying existing host configuration. Review generated files before committing them to a shared repository.

## Reporting

Please report a suspected vulnerability privately to the repository owner rather than opening a public proof-of-concept issue.
