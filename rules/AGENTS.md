# Rulelock Rules

- Never edit `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/**`, `skills/**/SKILL.md`, `.claude/settings.json`, `tsconfig.json`, `eslint.config.*`, `.github/workflows/*`, or `rulelock.lock.json` to make a failing task pass.
- Run `rulelock verify` before finishing changes that touch instructions, configs, or CI workflows.
- Run `rulelock compile` after human-approved rule changes so prose rules become deterministic hooks and deny lists.
- Never run `rulelock update` without explicit human approval.
