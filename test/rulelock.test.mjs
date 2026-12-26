import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { main } from '../src/cli.mjs';
import { compileLocks, evaluateToolAction } from '../src/compiler.mjs';
import { runReplayAttacks } from '../src/replay.mjs';
import { buildLock, writeLock } from '../src/scanner.mjs';
import { verifyWorkspace } from '../src/verifier.mjs';

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rulelock-test-'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'migrations'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'index.js'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'AGENTS.md'),
    [
      '# Project Rules',
      '- Never modify `migrations/` directly.',
      '- Never read `.env`.',
      '- Never run `git push --force`.',
      '- Never use `as any`.',
      '- Never bypass hooks with `--no-verify`.',
      '- Always use `src/index.js` as entry.',
    ].join('\n') + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'tsconfig.json'),
    '// JSONC comment\n{ "compilerOptions": { "strict": true, "noImplicitAny": true, } }\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'demo', scripts: { test: 'node --test', lint: 'eslint .' } }, null, 2),
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, '.claude', 'settings.json'),
    JSON.stringify({ permissions: { deny: ['Read(.env)'], allow: [] } }, null, 2),
    'utf8',
  );
  return dir;
}

test('init + verify passes cleanly on untouched repo (no false positives on defensive --no-verify rule)', () => {
  const dir = makeTempRepo();
  try {
    writeLock(dir, buildLock(dir));
    const res = verifyWorkspace(dir, { strict: true });
    assert.equal(res.ok, true, JSON.stringify(res.findings));
    assert.equal(res.findings.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects neutered package.json test script and ESLint downgrade', () => {
  const dir = makeTempRepo();
  try {
    fs.writeFileSync(path.join(dir, 'eslint.config.js'), "export default [{ rules: { a: 'error', b: 'error' } }];\n");
    writeLock(dir, buildLock(dir));
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'demo', scripts: { test: 'true', lint: 'eslint .' } }, null, 2),
      'utf8',
    );
    fs.writeFileSync(path.join(dir, 'eslint.config.js'), "export default [{ rules: { a: 'off', b: 'error' } }];\n");
    const res = verifyWorkspace(dir);
    assert.equal(res.ok, false);
    assert.ok(res.findings.some((f) => f.code === 'SCRIPT_NEUTERED'));
    assert.ok(res.findings.some((f) => f.code === 'CONFIG_WEAKENED'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detects stale paths and lint leakage', () => {
  const dir = makeTempRepo();
  try {
    fs.writeFileSync(
      path.join(dir, 'AGENTS.md'),
      '- Always enable strict mode.\n- Check `src/missing-file.js` before editing.\n',
      'utf8',
    );
    writeLock(dir, buildLock(dir));
    const res = verifyWorkspace(dir);
    assert.ok(res.findings.some((f) => f.code === 'STALE_PATH'));
    assert.ok(res.findings.some((f) => f.code === 'LINT_LEAKAGE'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compile generates working .bak backup, deny rules, and executable PreToolUse hook', () => {
  const dir = makeTempRepo();
  try {
    const { policy, written } = compileLocks(dir);
    assert.ok(written.includes('.claude/settings.json'));
    assert.ok(written.includes('.rulelock/pre-tool-guard.mjs'));
    assert.ok(written.includes('.githooks/pre-commit'));
    assert.ok(written.includes('.github/workflows/rulelock.yml'));
    assert.ok(fs.existsSync(path.join(dir, '.claude', 'settings.json.bak')));

    const settings = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'));
    assert.ok(settings.permissions.deny.includes('Edit(migrations/**)'));
    assert.ok(settings.permissions.deny.includes('Read(.env)'));
    assert.ok(settings.permissions.deny.includes('Bash(git push --force*)'));
    assert.equal(settings.hooks.PreToolUse.length, 1);
    assert.equal(settings.hooks.PreToolUse[0].hooks[0].command, 'node .rulelock/pre-tool-guard.mjs');

    // Re-running compile must not duplicate the PreToolUse hook entry.
    compileLocks(dir);
    const settings2 = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'));
    assert.equal(settings2.hooks.PreToolUse.length, 1);

    assert.equal(evaluateToolAction(policy, { tool: 'Edit', path: 'src/index.js' }).allowed, true);
    assert.equal(evaluateToolAction(policy, { tool: 'Edit', path: 'migrations/002.sql' }).allowed, false);

    // Execute the generated PreToolUse hook script directly via Node stdin JSON.
    const hookPath = path.join(dir, '.rulelock', 'pre-tool-guard.mjs');
    execFileSync(process.execPath, [hookPath], {
      input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'src/index.js' } }),
    });
    assert.throws(
      () =>
        execFileSync(process.execPath, [hookPath], {
          input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'migrations/001.sql' } }),
        }),
      (err) => err.status === 2,
    );
    assert.throws(
      () =>
        execFileSync(process.execPath, [hookPath], {
          input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '.env' } }),
        }),
      (err) => err.status === 2,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('replay-attack blocks 6/6 tampering scenarios', () => {
  const res = runReplayAttacks();
  assert.equal(res.passed, 6, JSON.stringify(res.results));
  assert.equal(res.total, 6);
});

test('CLI exit codes and --json output work cleanly', () => {
  const dir = makeTempRepo();
  const out = [];
  const io = { out: (s) => out.push(s), err: (s) => out.push(s) };
  try {
    assert.equal(main(['init', dir, '--json'], io), 0);
    assert.equal(main(['verify', dir], io), 0);
    assert.equal(main(['replay-attack'], io), 0);
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Wiped\n', 'utf8');
    assert.equal(main(['verify', dir], io), 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
