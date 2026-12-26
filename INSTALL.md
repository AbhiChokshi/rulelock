# Install `rulelock` — Every CLI, IDE & Extension

`rulelock` requires **Node >= 20** and has **0 runtime dependencies**.

> **Private repository note:** While `AbhiChokshi/rulelock` is **private**, remote URLs (`npx github:...`, `agy plugin install https://...`, `/plugin marketplace add ...`) only work on machines authenticated to your GitHub account. For instant local/offline use, install from your local clone (shown below).

## Support Matrix

| Tool / IDE | Format / File | Install Method |
| :--- | :--- | :--- |
| **CLI (global)** | `rulelock` | `npm link` from clone (or `node bin/rulelock.mjs`) |
| **Antigravity (`agy`)** | `plugin.json` + `skills/` + `rules/` + `.vsix` | `agy plugin install <path-or-url>` |
| **Claude Code** | `.claude-plugin/marketplace.json` + `PreToolUse` hook | `/plugin marketplace add` + `rulelock compile` |
| **OpenAI Codex** | `.codex-plugin/plugin.json` | `codex plugin marketplace add` |
| **Gemini CLI** | `gemini-extension.json` + `AGENTS.md` | `gemini extensions install <path-or-url>` |
| **VS Code / Copilot** | `.github/copilot-instructions.md` + `extension/*.vsix` | `code --install-extension extension/rulelock-ide-0.1.0.vsix` |
| **Cursor** | `.cursor/rules/rulelock.mdc` + `extension/*.vsix` | Copy rule + Install from VSIX |
| **Kiro (IDE & CLI)** | `.kiro/steering/rulelock.md` | Copy into `.kiro/steering/` |
| **Windsurf** | `.windsurfrules` | Copy to project root |
| **OpenCode** | `opencode.json` + `AGENTS.md` | Copy `AGENTS.md` to project root |
| **Cline / Roo Code** | `.clinerules/rulelock.md` | Copy into `.clinerules/` |
| **Universal Skills CLI** | `skills/rulelock/SKILL.md` | `npx skills add AbhiChokshi/rulelock` |

## 1. CLI (Local clone — works offline & for private repos)

```bash
git clone https://github.com/AbhiChokshi/rulelock.git
cd rulelock
node --test test/*.test.mjs
npm link                 # on Windows PowerShell: npm.cmd link
```

Then inside any project:

```bash
rulelock init
rulelock compile         # writes .rulelock/pre-tool-guard.mjs, merges .claude/settings.json deny + hooks.PreToolUse, .githooks/pre-commit, CI
git config core.hooksPath .githooks
rulelock verify
rulelock replay-attack
```

## 2. Antigravity (`agy`)

```bash
agy plugin validate /path/to/rulelock
agy plugin install /path/to/rulelock

# Or from authenticated GitHub:
agy plugin install https://github.com/AbhiChokshi/rulelock
```

Sidebar dashboard: **Extensions → `...` → Install from VSIX…** → `extension/rulelock-ide-0.1.0.vsix`.

## 3. Claude Code

```text
/plugin marketplace add AbhiChokshi/rulelock
/plugin install rulelock@rulelock
```

Running `rulelock compile` automatically merges both `permissions.deny` **and** `hooks.PreToolUse` into `.claude/settings.json` (creates `.bak` backup first, never duplicates entries).

## 4. OpenAI Codex

```bash
codex plugin marketplace add AbhiChokshi/rulelock
codex plugin add rulelock@rulelock
```

## 5. Gemini CLI

```bash
gemini extensions install /path/to/rulelock
# or (with GitHub auth): gemini extensions install https://github.com/AbhiChokshi/rulelock
```

## 6. VS Code / Cursor / Antigravity `.vsix` Extension

Build the offline-bundled `.vsix`:

```bash
cd extension
node package.mjs         # outputs extension/rulelock-ide-0.1.0.vsix
code --install-extension rulelock-ide-0.1.0.vsix
```
