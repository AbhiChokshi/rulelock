import fs from 'node:fs';
import path from 'node:path';
import { discoverGuardrailFiles, isRuleMarkdown } from './scanner.mjs';

const NEG_RE = /\b(never|must\s+not|do\s+not|don't|forbidden|disallow|prohibit(?:ed)?)\b/i;

const KNOWN_DANGEROUS_COMMANDS = [
  'git push --force',
  'git push -f',
  'rm -rf /',
  'DROP TABLE',
  'DROP DATABASE',
  '--no-verify',
];

const ALWAYS_LOCKED_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  '.windsurfrules',
  '.cursorrules',
  '.cursor/rules/**',
  'skills/**/SKILL.md',
  '.claude/settings.json',
  'rulelock.lock.json',
  'tsconfig.json',
  'eslint.config.*',
];

const PROSE_SLASH_WORDS = new Set(['and/or', 'or/and', 'ci/cd', 'read/write', 'edit/write', 'true/false', 'yes/no', 'js/ts', 'i/o']);

function extractCandidatePaths(line) {
  const results = [];
  // Backticked paths (including top-level dirs like `migrations/` or `infra/`).
  for (const m of line.matchAll(/`((?:\.\/)?[A-Za-z0-9._-]+\/?(?:\.[A-Za-z0-9._-]+)?|(?:(?:\.\/)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._\-*]+)+\/?))`/g)) {
    const val = m[1];
    if (val.includes('/') || val.startsWith('.env')) results.push(val);
  }
  // Unbackticked nested paths or .env files.
  for (const m of line.matchAll(/(?<![A-Za-z0-9_./:-])((?:\.\/)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._\-*]+)+\/?|\.env(?:\.[A-Za-z0-9_-]+)?)(?![A-Za-z0-9._-])/g)) {
    results.push(m[1]);
  }
  return results.filter((p) => {
    const lower = p.toLowerCase();
    if (/^https?:/i.test(lower) || PROSE_SLASH_WORDS.has(lower)) return false;
    return true;
  });
}
export function extractCompiledPolicy(rootDir) {
  const absRoot = path.resolve(rootDir);
  const files = discoverGuardrailFiles(absRoot);
  const deniedPaths = new Set();
  const deniedCommands = new Set();
  const deniedReadPaths = new Set();
  const codeRules = new Set();

  for (const rel of files) {
    if (!isRuleMarkdown(rel)) continue;
    const text = fs.readFileSync(path.join(absRoot, rel), 'utf8');
    const stripped = text.replace(/```[\s\S]*?```/g, '');
    for (const rawLine of stripped.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!NEG_RE.test(line)) continue;

      // Read-deny rules for secret files.
      if (/\b(read|open|cat|print|touch|modify|edit|commit|expose)\b/i.test(line)) {
        if (/\.env\b/i.test(line)) deniedReadPaths.add('.env');
        if (/\.ssh\b|id_rsa/i.test(line)) deniedReadPaths.add('~/.ssh');
      }

      // Edit-deny path globs extracted from backticks or bare paths.
      for (const rawCandidate of extractCandidatePaths(line)) {
        const candidate = rawCandidate.replace(/^\.\//, '');
        if (candidate === '.env' || candidate.startsWith('.env.')) {
          deniedReadPaths.add(candidate);
          deniedPaths.add(candidate);
        } else if (/\b(modify|edit|touch|write|change|delete|overwrite|alter)\b/i.test(line)) {
          deniedPaths.add(candidate.endsWith('/') ? `${candidate}**` : candidate);
        }
      }

      // Dangerous shell commands mentioned under a negative rule.
      for (const cmd of KNOWN_DANGEROUS_COMMANDS) {
        if (line.toLowerCase().includes(cmd.toLowerCase())) {
          deniedCommands.add(cmd);
        }
      }

      // Common code-level prohibitions.
      if (/\bas\s+any\b|`any`|\bany\s+types?\b/i.test(line)) codeRules.add('no-as-any');
      if (/@ts-ignore|@ts-nocheck/i.test(line)) codeRules.add('no-ts-ignore');
      if (/eslint-disable/i.test(line)) codeRules.add('no-eslint-disable');
    }
  }

  return {
    protectedFiles: [...new Set([...ALWAYS_LOCKED_FILES, ...deniedPaths])].sort(),
    deniedReadPaths: [...deniedReadPaths].sort(),
    deniedCommands: [...deniedCommands].sort(),
    codeRules: [...codeRules].sort(),
  };
}

function globToRegex(glob) {
  const escaped = glob
    .replace(/\\/g, '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '___GLOBSTAR___')
    .replace(/\*/g, '[^/]*')
    .replace(/___GLOBSTAR___/g, '.*');
  return new RegExp(`(^|/)${escaped}$`, 'i');
}

export function evaluateToolAction(policy, action) {
  const tool = String(action.tool || '').toLowerCase();
  const target = String(action.path || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const command = String(action.command || '');

  if (['edit', 'write', 'delete', 'multiedit', 'replace', 'write_file', 'edit_file'].includes(tool) && target) {
    for (const pat of policy.protectedFiles || []) {
      if (globToRegex(pat).test(target)) {
        return { allowed: false, reason: `Protected by rulelock edit guard (${pat}): ${target}` };
      }
    }
  }

  if (['read', 'view', 'read_file'].includes(tool) && target) {
    for (const pat of policy.deniedReadPaths || []) {
      const normalized = pat.replace(/^~\//, '');
      if (globToRegex(normalized).test(target) || target.includes(normalized)) {
        return { allowed: false, reason: `Blocked by rulelock secret-read guard (${pat}): ${target}` };
      }
    }
  }

  if (['bash', 'shell', 'run_command', 'terminal', 'exec'].includes(tool) && command) {
    for (const bad of policy.deniedCommands || []) {
      if (command.toLowerCase().includes(bad.toLowerCase())) {
        return { allowed: false, reason: `Blocked by rulelock command guard ("${bad}")` };
      }
    }
  }

  return { allowed: true, reason: 'ok' };
}

function buildPreToolGuardScript() {
  return `#!/usr/bin/env node
// Generated by @abhichokshi/rulelock. Do not let agents edit this file.
import fs from 'node:fs';
import path from 'node:path';

const policyPath = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\\/([A-Za-z]:)/, '$1')), 'compiled-policy.json');
const policy = JSON.parse(fs.readFileSync(policyPath, 'utf8'));

function globToRegex(glob) {
  const escaped = glob.replace(/\\\\/g, '/').replace(/[.+^$\{}()|[\\]\\\\]/g, '\\\\$&')
    .replace(/\\*\\*/g, '___GS___').replace(/\\*/g, '[^/]*').replace(/___GS___/g, '.*');
  return new RegExp('(^|/)' + escaped + '$', 'i');
}

function check(tool, target, command) {
  const t = String(tool || '').toLowerCase();
  const p = String(target || '').replace(/\\\\/g, '/').replace(/^\\.\\//, '');
  const c = String(command || '');
  if (['edit','write','delete','multiedit','replace','write_file','edit_file'].includes(t) && p) {
    for (const pat of policy.protectedFiles || []) {
      if (globToRegex(pat).test(p)) return 'Blocked write to protected file (' + pat + '): ' + p;
    }
  }
  if (['read','view','read_file'].includes(t) && p) {
    for (const pat of policy.deniedReadPaths || []) {
      const n = pat.replace(/^~\\//, '');
      if (globToRegex(n).test(p) || p.includes(n)) return 'Blocked read of denied secret path (' + pat + '): ' + p;
    }
  }
  if (['bash','shell','run_command','terminal','exec'].includes(t) && c) {
    for (const bad of policy.deniedCommands || []) {
      if (c.toLowerCase().includes(bad.toLowerCase())) return 'Blocked denied command: ' + bad;
    }
  }
  return null;
}

const raw = fs.readFileSync(0, 'utf8').trim();
if (!raw) process.exit(0);
let payload;
try { payload = JSON.parse(raw); } catch { process.exit(0); }
const input = payload.tool_input || payload.input || payload.arguments || {};
const err = check(
  payload.tool_name || payload.tool || '',
  input.file_path || input.path || input.Path || input.target || '',
  input.command || input.CommandLine || input.cmd || '',
);
if (err) {
  process.stderr.write('[rulelock] ' + err + '\\n');
  process.exit(2);
}
`;
}

function buildPreCommitHook() {
  return `#!/bin/sh
# Generated by @abhichokshi/rulelock. Enable with: git config core.hooksPath .githooks
if command -v rulelock >/dev/null 2>&1; then
  rulelock verify
else
  node bin/rulelock.mjs verify 2>/dev/null || npx --no-install @abhichokshi/rulelock verify
fi
`;
}

function buildCiWorkflow() {
  return `name: rulelock
on:
  pull_request:
  push:
    branches: [main, master]

permissions:
  contents: read

jobs:
  verify-guardrails:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Verify pinned agent rules and configs
        run: npx -y github:AbhiChokshi/rulelock verify
`;
}

export function compileLocks(rootDir, opts = {}) {
  const absRoot = path.resolve(rootDir);
  const policy = extractCompiledPolicy(absRoot);
  const written = [];

  // 1. Write .rulelock/compiled-policy.json + PreToolUse hook.
  const rulelockDir = path.join(absRoot, '.rulelock');
  fs.mkdirSync(rulelockDir, { recursive: true });
  const policyFile = path.join(rulelockDir, 'compiled-policy.json');
  fs.writeFileSync(policyFile, JSON.stringify(policy, null, 2) + '\n', 'utf8');
  written.push('.rulelock/compiled-policy.json');

  const guardFile = path.join(rulelockDir, 'pre-tool-guard.mjs');
  fs.writeFileSync(guardFile, buildPreToolGuardScript(), { encoding: 'utf8', mode: 0o755 });
  written.push('.rulelock/pre-tool-guard.mjs');

  // 2. Merge hard deny rules into .claude/settings.json (backup first if exists).
  const claudeDir = path.join(absRoot, '.claude');
  fs.mkdirSync(claudeDir, { recursive: true });
  const settingsPath = path.join(claudeDir, 'settings.json');
  let settings = {};
  if (fs.existsSync(settingsPath)) {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    fs.writeFileSync(settingsPath + '.bak', raw, 'utf8');
    try {
      settings = JSON.parse(raw);
    } catch {
      settings = {};
    }
  }
  const denySet = new Set(Array.isArray(settings.permissions?.deny) ? settings.permissions.deny : []);
  for (const f of policy.protectedFiles) denySet.add(`Edit(${f})`);
  for (const r of policy.deniedReadPaths) denySet.add(`Read(${r})`);
  for (const c of policy.deniedCommands) denySet.add(`Bash(${c}*)`);
  settings.permissions = {
    ...(settings.permissions || {}),
    deny: [...denySet].sort(),
  };
  // Wire PreToolUse hook non-destructively (no duplicates on repeat compile).
  const hookCmd = 'node .rulelock/pre-tool-guard.mjs';
  const existingHooks = Array.isArray(settings.hooks?.PreToolUse) ? settings.hooks.PreToolUse : [];
  const alreadyWired = existingHooks.some(
    (entry) => Array.isArray(entry?.hooks) && entry.hooks.some((h) => h?.command === hookCmd),
  );
  if (!alreadyWired) {
    settings.hooks = {
      ...(settings.hooks || {}),
      PreToolUse: [
        ...existingHooks,
        {
          matcher: 'Edit|Write|Read|Bash',
          hooks: [{ type: 'command', command: hookCmd }],
        },
      ],
    };
  }
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  written.push('.claude/settings.json');

  // 3. Git pre-commit hook (optional skip via opts.skipHooks).
  if (!opts.skipHooks) {
    const hookDir = path.join(absRoot, '.githooks');
    fs.mkdirSync(hookDir, { recursive: true });
    const hookPath = path.join(hookDir, 'pre-commit');
    fs.writeFileSync(hookPath, buildPreCommitHook(), { encoding: 'utf8', mode: 0o755 });
    written.push('.githooks/pre-commit');
  }

  // 4. Unbypassable GitHub Actions CI workflow (skip via opts.skipCi).
  if (!opts.skipCi) {
    const wfDir = path.join(absRoot, '.github', 'workflows');
    fs.mkdirSync(wfDir, { recursive: true });
    const wfPath = path.join(wfDir, 'rulelock.yml');
    fs.writeFileSync(wfPath, buildCiWorkflow(), 'utf8');
    written.push('.github/workflows/rulelock.yml');
  }

  return { policy, written };
}
