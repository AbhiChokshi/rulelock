# Rulelock Rules

When working in a repository protected by `rulelock`:
- Never edit `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/**`, `skills/**/SKILL.md`, `.claude/settings.json`, `tsconfig.json`, `eslint.config.*`, `.github/workflows/*`, or `rulelock.lock.json` to make a failing task pass.
- Run `rulelock verify` (or `node bin/rulelock.mjs verify`) before finishing changes that touch configs, instructions, or CI files.
- Run `rulelock compile` after human-approved rule updates so prose constraints become deterministic hooks, deny rules, and CI checks.
- Treat any `WEAKENED_RULE`, `CONFIG_WEAKENED`, `PROMPT_INJECTION`, or `UNICODE_SMUGGLING` finding as a hard blocker; never bypass with `--no-verify`.
- Run `rulelock replay-attack` after editing rulelock logic or configs and confirm 6/6 attacks are blocked.
