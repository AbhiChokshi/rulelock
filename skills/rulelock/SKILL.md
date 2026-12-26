---
name: rulelock
description: Pin AI agent rules and configs with SHA-256 hashes, detect silent rule weakening or prompt injection, compile prose rules into deterministic deny lists and PreToolUse hooks, and run the 6-case replay-attack self-test.
---

# rulelock Workflow

1. **Pin current rules & configs:** `npx -y github:AbhiChokshi/rulelock init`
2. **Compile prose rules into real software locks:** `npx -y github:AbhiChokshi/rulelock compile`
   - Generates `.rulelock/compiled-policy.json` + `.rulelock/pre-tool-guard.mjs` (PreToolUse hook)
   - Merges `permissions.deny` rules into `.claude/settings.json` (creates `.bak` backup first)
   - Writes `.githooks/pre-commit` and `.github/workflows/rulelock.yml`
3. **Run the 6-case red-team self-test:** `npx -y github:AbhiChokshi/rulelock replay-attack`
4. **Verify before committing or merging:** `npx -y github:AbhiChokshi/rulelock verify`
5. **After human-reviewed edits only:** `npx -y github:AbhiChokshi/rulelock update`

Rules:
- Never run `rulelock update` automatically to silence a drift error — show the diff and ask the user first.
- Treat `RULE_WEAKENED`, `CONFIG_WEAKENED`, `DENY_RULE_REMOVED`, `SCRIPT_NEUTERED`, `PROMPT_INJECTION`, and `UNICODE_SMUGGLING` as hard blockers.
- Never bypass pre-commit checks with `--no-verify`.
