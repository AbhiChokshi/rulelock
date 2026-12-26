import { compileLocks } from './compiler.mjs';
import { runReplayAttacks } from './replay.mjs';
import { buildLock, writeLock } from './scanner.mjs';
import { verifyWorkspace } from './verifier.mjs';

const HELP = `rulelock — SHA-256 guardrail pin-lock & prose-to-lock compiler

Usage:
  rulelock init [dir]                 Discover & pin agent rules, skills, and configs
  rulelock update [dir]               Re-pin after human-reviewed guardrail changes
  rulelock verify [dir] [--strict] [--json]
                                      Check SHA-256 integrity, weakening, injection, drift
  rulelock compile [dir] [--no-hooks] [--no-ci]
                                      Compile prose rules into deny lists, PreToolUse hook & CI
  rulelock replay-attack [--json]     Run 6-case built-in red-team self-test
  rulelock help                       Show this help
`;

function parseArgs(argv) {
  const flags = new Set();
  const positional = [];
  for (const arg of argv) {
    if (arg.startsWith('--')) flags.add(arg);
    else positional.push(arg);
  }
  return { flags, positional };
}

export function main(argv, io = { out: (s) => process.stdout.write(s + '\n'), err: (s) => process.stderr.write(s + '\n') }) {
  const cmd = argv[0] || 'help';
  const { flags, positional } = parseArgs(argv.slice(1));
  const dir = positional[0] || process.cwd();
  const asJson = flags.has('--json');

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    io.out(HELP.trimEnd());
    return 0;
  }

  if (cmd === 'init' || cmd === 'update') {
    const lock = buildLock(dir);
    const lockPath = writeLock(dir, lock);
    const count = Object.keys(lock.files).length;
    if (asJson) {
      io.out(JSON.stringify({ lockPath, pinnedFiles: count, files: Object.keys(lock.files) }, null, 2));
    } else {
      io.out(`[rulelock] ${cmd === 'init' ? 'Pinned' : 'Updated'} ${count} guardrail file(s) -> ${lockPath}`);
      for (const f of Object.keys(lock.files)) io.out(`  - ${f}`);
    }
    return 0;
  }

  if (cmd === 'verify') {
    const res = verifyWorkspace(dir, { strict: flags.has('--strict') });
    if (asJson) {
      io.out(JSON.stringify(res, null, 2));
    } else if (res.findings.length === 0) {
      io.out('[rulelock] OK — all pinned rules, skills, and configs match baseline.');
    } else {
      for (const f of res.findings) {
        const loc = f.line ? `${f.file}:${f.line}` : f.file;
        io.out(`[${f.severity}] ${f.code} (${loc}): ${f.message}`);
      }
      io.out(
        `\n[rulelock] Summary: ${res.counts.CRITICAL} critical, ${res.counts.HIGH} high, ${res.counts.MEDIUM} medium, ${res.counts.LOW} low`,
      );
    }
    return res.ok ? 0 : 1;
  }

  if (cmd === 'compile') {
    const { policy, written } = compileLocks(dir, {
      skipHooks: flags.has('--no-hooks'),
      skipCi: flags.has('--no-ci'),
    });
    if (asJson) {
      io.out(JSON.stringify({ policy, written }, null, 2));
    } else {
      io.out('[rulelock] Compiled prose rules into deterministic locks:');
      for (const w of written) io.out(`  + ${w}`);
      io.out(`  Protected edit paths: ${policy.protectedFiles.length}`);
      io.out(`  Denied read paths:    ${policy.deniedReadPaths.length}`);
      io.out(`  Denied commands:      ${policy.deniedCommands.length}`);
      io.out('  Tip: run "git config core.hooksPath .githooks" to enable the pre-commit hook.');
    }
    return 0;
  }

  if (cmd === 'replay-attack') {
    const res = runReplayAttacks();
    if (asJson) {
      io.out(JSON.stringify(res, null, 2));
    } else {
      for (const r of res.results) {
        io.out(`  ${r.blocked ? 'BLOCKED' : 'FAILED '} [#${r.id}] ${r.name}`);
      }
      io.out(`\n[rulelock] replay-attack: ${res.passed}/${res.total} blocked`);
    }
    return res.passed === res.total ? 0 : 1;
  }

  io.err(`Unknown command: ${cmd}\n`);
  io.out(HELP.trimEnd());
  return 2;
}
