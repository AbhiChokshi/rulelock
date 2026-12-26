# Security Policy

`rulelock` runs 100% locally with **zero runtime dependencies**, **zero network calls**, and **zero telemetry**.

## Design guarantees

- Never executes shell commands from scanned files.
- Skips symlinks when walking repositories.
- Creates a `.bak` backup before modifying an existing `.claude/settings.json`.
- Never calls `rulelock update` implicitly; re-pinning requires an explicit human command.
- Note: prose rule extraction is heuristic (regex-based). Always review `.rulelock/compiled-policy.json` and `.claude/settings.json` after running `rulelock compile`, and keep `.github/workflows/rulelock.yml` required in branch protection because local git hooks can be bypassed with `--no-verify`.

## Reporting a vulnerability

Please open a private GitHub Security Advisory on `AbhiChokshi/rulelock`.
