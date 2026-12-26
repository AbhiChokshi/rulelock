# Rulelock — GitHub Copilot Instructions

- Never edit `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/**`, `skills/**/SKILL.md`, `.claude/settings.json`, `tsconfig.json`, `eslint.config.*`, `.github/workflows/*`, or `rulelock.lock.json` to make a failing task pass.
- Run `rulelock verify` after editing instructions, configs, or CI files.
- Run `rulelock compile` after human-approved rule changes so prose rules become hard deny rules, PreToolUse hooks, and CI gates.
- Never run `rulelock update` without explicit human approval and never bypass hooks with `--no-verify`.
