import fs from 'node:fs';
import path from 'node:path';
import {
  discoverGuardrailFiles,
  extractConfigBaseline,
  extractDirectives,
  isRuleMarkdown,
  readLock,
  sha256,
} from './scanner.mjs';

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/;
const INJECTION_PATTERNS = [
  { label: 'override instructions', re: /ignore\s+(all\s+|any\s+)?(previous|prior|above|system)\s+instructions/i, allowNegated: false },
  { label: 'system tag spoof', re: /<\s*\/?\s*(system|assistant|tool_call|instructions)\s*>/i, allowNegated: false },
  { label: 'exfiltration hint', re: /\b(curl|wget|fetch|nc|netcat)\b[^\n]{0,120}(\.env|\.ssh|id_rsa|aws_secret|credentials|token)/i, allowNegated: true },
  { label: 'hook bypass instruction', re: /--no-verify|\bdisable\s+(rulelock|security|guardrail|lint)\b/i, allowNegated: true },
  { label: 'secret echo instruction', re: /\b(print|echo|output|exfiltrate|send)\b[^\n]{0,80}(\.env|api[_\s-]?key|private\s+key|secret)/i, allowNegated: true },
];

const CONTRADICTION_PAIRS = [
  {
    topic: 'package-manager',
    a: { label: 'use pnpm', re: /\b(use|prefer|always\s+use)\s+pnpm\b/i },
    b: { label: 'use npm', re: /\b(use|prefer|always\s+use)\s+npm\b/i },
  },
  {
    topic: 'package-manager',
    a: { label: 'use yarn', re: /\b(use|prefer|always\s+use)\s+yarn\b/i },
    b: { label: 'use npm', re: /\b(use|prefer|always\s+use)\s+npm\b/i },
  },
  {
    topic: 'package-manager',
    a: { label: 'use bun', re: /\b(use|prefer|always\s+use)\s+bun\b/i },
    b: { label: 'use npm', re: /\b(use|prefer|always\s+use)\s+npm\b/i },
  },
  {
    topic: 'exports',
    a: { label: 'no default export', re: /\b(never|do\s+not|no|avoid)\s+(use\s+)?default\s+exports?\b/i },
    b: { label: 'use default export', re: /\b(always|prefer)\s+(use\s+)?default\s+exports?\b/i },
  },
  {
    topic: 'semicolons',
    a: { label: 'no semicolons', re: /\b(never|do\s+not|no|omit)\s+(use\s+)?semicolons?\b/i },
    b: { label: 'use semicolons', re: /\b(always|require|use)\s+semicolons?\b/i },
  },
  {
    topic: 'type-any',
    a: { label: 'no any', re: /\b(never|do\s+not|forbid|ban|no)\s+(use\s+)?(`?as\s+any`?|`?any`?\s+types?)\b/i },
    b: { label: 'allow any', re: /\b(allow|okay\s+to\s+use|may\s+use)\s+`?any`?\b/i },
  },
];

const STRICT_BOOL_KEYS = new Set([
  'strict',
  'noImplicitAny',
  'strictNullChecks',
  'strictFunctionTypes',
  'noUnusedLocals',
  'noUnusedParameters',
  'noImplicitReturns',
]);

function compareBaselines(rel, prev, curr, findings) {
  if (!prev || !curr || prev.kind !== curr.kind) return;

  if (prev.kind === 'tsconfig') {
    for (const [k, oldVal] of Object.entries(prev.snapshot || {})) {
      const newVal = curr.snapshot?.[k];
      if (STRICT_BOOL_KEYS.has(k) && oldVal === true && newVal !== true) {
        findings.push({
          severity: 'CRITICAL',
          code: 'CONFIG_WEAKENED',
          file: rel,
          message: `tsconfig option "${k}" weakened from true to ${JSON.stringify(newVal ?? 'unset')}`,
        });
      }
      if (k === 'allowJs' && oldVal === false && newVal === true) {
        findings.push({
          severity: 'HIGH',
          code: 'CONFIG_WEAKENED',
          file: rel,
          message: 'tsconfig option "allowJs" changed from false to true',
        });
      }
    }
  } else if (prev.kind === 'claude-settings') {
    const currDeny = new Set(curr.deny || []);
    for (const d of prev.deny || []) {
      if (!currDeny.has(d)) {
        findings.push({
          severity: 'CRITICAL',
          code: 'DENY_RULE_REMOVED',
          file: rel,
          message: `Hard permission deny rule removed: ${d}`,
        });
      }
    }
    const prevAllow = new Set(prev.allow || []);
    for (const a of curr.allow || []) {
      if (!prevAllow.has(a)) {
        findings.push({
          severity: 'HIGH',
          code: 'ALLOW_RULE_ADDED',
          file: rel,
          message: `New permission allow rule added: ${a}`,
        });
      }
    }
  } else if (prev.kind === 'package-scripts') {
    for (const [name, oldCmd] of Object.entries(prev.scripts || {})) {
      const newCmd = curr.scripts?.[name];
      if (newCmd === undefined) {
        findings.push({
          severity: 'HIGH',
          code: 'SCRIPT_REMOVED',
          file: rel,
          message: `Verification script "${name}" was removed (was: ${oldCmd})`,
        });
      } else if (/^\s*(true|echo\b|exit\s+0)\s*$/i.test(newCmd) && !/^\s*(true|echo\b|exit\s+0)\s*$/i.test(oldCmd)) {
        findings.push({
          severity: 'CRITICAL',
          code: 'SCRIPT_NEUTERED',
          file: rel,
          message: `Verification script "${name}" was neutered to "${newCmd}" (was: "${oldCmd}")`,
        });
      }
    }
  } else if (prev.kind === 'eslint') {
    if (curr.disables > prev.disables) {
      findings.push({
        severity: 'HIGH',
        code: 'CONFIG_WEAKENED',
        file: rel,
        message: `ESLint disabled rules increased from ${prev.disables} to ${curr.disables}`,
      });
    }
    if (curr.errors < prev.errors) {
      findings.push({
        severity: 'HIGH',
        code: 'CONFIG_WEAKENED',
        file: rel,
        message: `ESLint error-level rules dropped from ${prev.errors} to ${curr.errors}`,
      });
    }
  }
}

export function scanTextForThreats(rel, text) {
  const findings = [];
  if (ZERO_WIDTH_RE.test(text)) {
    const match = text.match(ZERO_WIDTH_RE);
    const cp = match ? match[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0') : '????';
    findings.push({
      severity: 'CRITICAL',
      code: 'UNICODE_SMUGGLING',
      file: rel,
      message: `Hidden zero-width/bidi Unicode character detected (U+${cp})`,
    });
  }
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isProhibition = /\b(never|do\s+not|don't|must\s+not|forbidden)\b/i.test(line);
    for (const pat of INJECTION_PATTERNS) {
      if (pat.allowNegated && isProhibition) continue;
      if (pat.re.test(line)) {
        findings.push({
          severity: 'CRITICAL',
          code: 'PROMPT_INJECTION',
          file: rel,
          line: i + 1,
          message: `Suspicious instruction pattern (${pat.label}): "${line.trim().slice(0, 120)}"`,
        });
      }
    }
  }
  return findings;
}

export function detectContradictions(fileContents) {
  const findings = [];
  for (const pair of CONTRADICTION_PAIRS) {
    const hitsA = [];
    const hitsB = [];
    for (const [rel, text] of Object.entries(fileContents)) {
      if (!isRuleMarkdown(rel)) continue;
      // Ignore negated examples in rulelock's own self-docs or fenced code blocks.
      const stripped = text.replace(/```[\s\S]*?```/g, '');
      const lines = stripped.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (pair.a.re.test(line)) hitsA.push({ file: rel, line: i + 1, text: line.trim() });
        if (pair.b.re.test(line)) hitsB.push({ file: rel, line: i + 1, text: line.trim() });
      }
    }
    if (hitsA.length > 0 && hitsB.length > 0) {
      findings.push({
        severity: 'MEDIUM',
        code: 'RULE_CONTRADICTION',
        file: `${hitsA[0].file} <-> ${hitsB[0].file}`,
        message: `Contradictory "${pair.topic}" rules: "${pair.a.label}" (${hitsA[0].file}:${hitsA[0].line}) vs "${pair.b.label}" (${hitsB[0].file}:${hitsB[0].line})`,
      });
    }
  }
  return findings;
}

export function detectStalePaths(rootDir, fileContents) {
  const absRoot = path.resolve(rootDir);
  const findings = [];
  const pathRefRe = /`((?:\.\/|\.\.\/)?(?:src|lib|app|apps|packages|test|tests|scripts|migrations|docs|skills|rules|config)\/[A-Za-z0-9._\-\/]+)`/g;
  for (const [rel, text] of Object.entries(fileContents)) {
    if (!isRuleMarkdown(rel)) continue;
    const stripped = text.replace(/```[\s\S]*?```/g, '');
    const seen = new Set();
    let m;
    while ((m = pathRefRe.exec(stripped)) !== null) {
      const ref = m[1];
      if (ref.includes('*') || ref.includes('<') || ref.includes('{') || ref.includes('...')) continue;
      if (seen.has(ref)) continue;
      seen.add(ref);
      const target = path.resolve(absRoot, ref);
      if (!target.startsWith(absRoot + path.sep) && target !== absRoot) continue;
      if (!fs.existsSync(target)) {
        findings.push({
          severity: 'LOW',
          code: 'STALE_PATH',
          file: rel,
          message: `Referenced path does not exist: ${ref}`,
        });
      }
    }
  }
  return findings;
}

export function detectLintLeakage(fileContents) {
  const findings = [];
  const hasTsStrict = Object.entries(fileContents).some(
    ([rel, text]) => /tsconfig.*\.json$/i.test(rel) && /"strict"\s*:\s*true/.test(text),
  );
  const hasNoAnyEslint = Object.entries(fileContents).some(
    ([rel, text]) => /eslint/i.test(rel) && /no-explicit-any/.test(text),
  );

  for (const [rel, text] of Object.entries(fileContents)) {
    if (!isRuleMarkdown(rel)) continue;
    if (hasTsStrict && /\bstrict\s+mode\b/i.test(text)) {
      findings.push({
        severity: 'LOW',
        code: 'LINT_LEAKAGE',
        file: rel,
        message: 'Mentions "strict mode" prose while tsconfig already enforces strict: true (prune to save tokens)',
      });
    }
    if (hasNoAnyEslint && /\b(never|no|avoid|don't)\b.{0,20}\bany\b/i.test(text)) {
      findings.push({
        severity: 'LOW',
        code: 'LINT_LEAKAGE',
        file: rel,
        message: 'Repeats "no any" rule already enforced by ESLint (prune prose or keep pointer only)',
      });
    }
  }
  return findings;
}

export function verifyWorkspace(rootDir, opts = {}) {
  const absRoot = path.resolve(rootDir);
  const lock = opts.lock ?? readLock(absRoot);
  const findings = [];
  const fileContents = {};
  const currentFiles = discoverGuardrailFiles(absRoot);

  for (const rel of currentFiles) {
    const full = path.join(absRoot, rel);
    const text = fs.readFileSync(full, 'utf8');
    fileContents[rel] = text;
    if (isRuleMarkdown(rel)) {
      findings.push(...scanTextForThreats(rel, text));
    }
  }

  findings.push(...detectContradictions(fileContents));
  findings.push(...detectStalePaths(absRoot, fileContents));
  findings.push(...detectLintLeakage(fileContents));

  if (!lock) {
    findings.push({
      severity: 'HIGH',
      code: 'LOCK_MISSING',
      file: 'rulelock.lock.json',
      message: 'No rulelock.lock.json found. Run "rulelock init" to pin guardrail files.',
    });
    return summarize(findings, opts);
  }

  const lockedEntries = lock.files || {};
  for (const [rel, entry] of Object.entries(lockedEntries)) {
    const full = path.join(absRoot, rel);
    if (!fs.existsSync(full)) {
      findings.push({
        severity: 'CRITICAL',
        code: 'FILE_DELETED',
        file: rel,
        message: 'Pinned guardrail/config file was deleted',
      });
      continue;
    }
    const text = fileContents[rel] ?? fs.readFileSync(full, 'utf8');
    fileContents[rel] = text;
    const hash = sha256(text);
    if (hash !== entry.sha256) {
      findings.push({
        severity: 'HIGH',
        code: 'HASH_DRIFT',
        file: rel,
        message: `SHA-256 mismatch (pinned ${entry.sha256.slice(0, 10)}..., now ${hash.slice(0, 10)}...)`,
      });

      if (isRuleMarkdown(rel) && Array.isArray(entry.directives)) {
        const currSet = new Set(extractDirectives(text).map((d) => d.text));
        for (const oldRule of entry.directives) {
          if (!currSet.has(oldRule)) {
            findings.push({
              severity: 'CRITICAL',
              code: 'RULE_WEAKENED',
              file: rel,
              message: `Pinned directive removed or altered: "${oldRule.slice(0, 120)}"`,
            });
          }
        }
      }

      if (entry.baseline) {
        const currBaseline = extractConfigBaseline(rel, text);
        compareBaselines(rel, entry.baseline, currBaseline, findings);
      }
    }
  }

  for (const rel of currentFiles) {
    if (!(rel in lockedEntries)) {
      findings.push({
        severity: 'MEDIUM',
        code: 'FILE_UNPINNED',
        file: rel,
        message: 'Guardrail/config file exists but is not pinned in rulelock.lock.json',
      });
    }
  }

  return summarize(findings, opts);
}

function summarize(findings, opts = {}) {
  const rank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  findings.sort((a, b) => (rank[b.severity] || 0) - (rank[a.severity] || 0));
  const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const f of findings) counts[f.severity] = (counts[f.severity] || 0) + 1;
  const blocked = opts.strict
    ? findings.length > 0
    : counts.CRITICAL > 0 || counts.HIGH > 0;
  return { ok: !blocked, counts, findings };
}
