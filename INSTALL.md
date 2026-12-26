# Installing `rulelock` Across IDEs

`rulelock` requires **Node >= 20** and has **zero dependencies**.

## CLI (anywhere)

```bash
npx -y github:AbhiChokshi/rulelock init
npx -y github:AbhiChokshi/rulelock compile
npx -y github:AbhiChokshi/rulelock verify
npx -y github:AbhiChokshi/rulelock replay-attack
```

From a local clone:

```bash
node bin/rulelock.mjs replay-attack
```

## Antigravity (`agy`)

```bash
agy plugin install https://github.com/AbhiChokshi/rulelock
```

## Claude Code

```text
/plugin marketplace add AbhiChokshi/rulelock
/plugin install rulelock@rulelock
```

Wire the compiled `PreToolUse` guard into `.claude/settings.json` under `hooks.PreToolUse` (after running `rulelock compile`):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|Write|Read|Bash",
        "hooks": [{ "type": "command", "command": "node .rulelock/pre-tool-guard.mjs" }]
      }
    ]
  }
}
```

## Codex

```bash
codex plugin marketplace add AbhiChokshi/rulelock
codex plugin add rulelock@rulelock
```

## Cursor, Kiro, Cline, Windsurf, Gemini CLI, OpenCode, VS Code

- **Cursor:** copy `.cursor/rules/rulelock.mdc` into your project.
- **Kiro:** copy `.kiro/steering/rulelock.md` into your project.
- **Cline / Roo Code:** copy `.clinerules/rulelock.md` into your project.
- **Windsurf:** copy `.windsurfrules` into your project root.
- **Gemini CLI:** install with `gemini-extension.json` pointing to `AGENTS.md`.
- **Any other agent:** copy `AGENTS.md` (or `skills/rulelock/SKILL.md`) into your repository.
