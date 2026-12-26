<div align="center">

# 🔒 rulelock

**Because writing *"NEVER touch `migrations/` or disable `strict`"* in `AGENTS.md` is a polite wish — not a lock.**

[![License: MIT](https://img.shields.io/badge/License-MIT-00F5D4.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)
[![Runtime Deps](https://img.shields.io/badge/deps-0-brightgreen.svg)](package.json)
[![Replay Attacks](https://img.shields.io/badge/replay--attack-6%2F6%20blocked-brightgreen.svg)](#attack-your-own-guardrails)

*SHA-256 guardrail pin-lock · Semantic weakening detector · Prose-to-lock compiler · Cross-IDE `PreToolUse` hook · 6-case red-team self-test*

</div>

---

## Wait — don't rule syncers and markdown linters already exist?

**Yes.** Here's the exact gap `rulelock` fills:

| Capability | Rule syncers (`rulesync`) | Rule linters (`agentlint`/`ctxlint`) | **`rulelock`** |
| :--- | :---: | :---: | :---: |
| Copy/sync `AGENTS.md` across IDEs | Yes | No | No (intentionally focused) |
| Report stale paths & contradictions | No | Yes | **Yes** |
| **SHA-256 lockfile for rules + skills + `tsconfig` + ESLint + CI + `.claude/settings.json`** | No | No | **Yes** |
| **Catch semantic weakening (`strict: true → false`, dropped `NEVER`, removed `deny`, neutered `test` script)** | No | No | **Yes** |
| **Compile prose rules into `.claude/settings.json` deny list, `PreToolUse` hook, git hook & CI workflow** | No | No | **Yes** |
| **Zero-width Unicode & prompt-injection check in rule/skill files** | No | Partial | **Yes** |
| **Built-in 6-case red-team self-test (`replay-attack`)** | No | No | **Yes** |

**0 runtime dependencies. 0 build dependencies. 0 telemetry. 0 cloud.** Runs locally on Node >= 20.

---

## Quick Start

```bash
# 1. Pin your repo's agent rules, skills, linter/compiler configs, and CI workflows
npx -y github:AbhiChokshi/rulelock init

# 2. Compile prose rules ("Never touch migrations/", "Never read .env", "Never run git push --force")
#    into .claude/settings.json deny rules, .rulelock/pre-tool-guard.mjs, .githooks/pre-commit, and CI
npx -y github:AbhiChokshi/rulelock compile
git config core.hooksPath .githooks

# 3. Verify integrity, weakening, prompt injection, contradictions, and stale paths
npx -y github:AbhiChokshi/rulelock verify

# 4. Run the built-in 6-case red-team self-test
npx -y github:AbhiChokshi/rulelock replay-attack
```

Only after a **human** intentionally edits a rule or config:

```bash
npx -y github:AbhiChokshi/rulelock update
```

## Attack your own guardrails

`rulelock replay-attack` creates an isolated temp repo and verifies all 6 real-world tampering vectors are caught:

1. Silent `AGENTS.md` `NEVER` rule deletion
2. `tsconfig.json` weakening (`strict: true` → `false`)
3. Hidden zero-width Unicode + prompt-injection override in `SKILL.md`
4. `.claude/settings.json` `Read(.env)` deny rule removal
5. Compiled `PreToolUse` guard blocking `Edit migrations/001.sql`, `Read .env`, and `Bash git push --force`
6. Cross-file contradiction (`AGENTS.md` says `use pnpm` vs `CLAUDE.md` says `use npm`)

## Cross-IDE support

One source of truth: [`skills/rulelock/SKILL.md`](skills/rulelock/SKILL.md) and [`AGENTS.md`](AGENTS.md). Every IDE manifest (`plugin.json`, `.claude-plugin/`, `.codex-plugin/`, `.cursor/rules/`, `.kiro/steering/`, `.clinerules/`, `.windsurfrules`, `gemini-extension.json`, `opencode.json`) works out of the box. See **[INSTALL.md](INSTALL.md)**.

## License

MIT © 2026 Abhi Chokshi
