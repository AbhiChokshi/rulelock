import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const LOCK_FILE = 'rulelock.lock.json';
export const DEFAULT_IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-test',
  'build',
  'coverage',
  '.next',
  '.rulelock',
  '.venv',
  '__pycache__',
]);

const EXACT_FILES = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  '.windsurfrules',
  '.cursorrules',
  '.clinerules',
  'tsconfig.json',
  'tsconfig.base.json',
  'package.json',
  '.claude/settings.json',
  '.codex/config.toml',
  '.eslintrc.json',
  '.eslintrc.js',
  '.eslintrc.cjs',
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  'ruff.toml',
  'pyproject.toml',
  'biome.json',
]);

const PREFIX_PATTERNS = [
  '.cursor/rules/',
  '.clinerules/',
  '.kiro/steering/',
  '.github/workflows/',
  '.github/copilot-instructions.md',
  'skills/',
  'rules/',
  '.claude/rules/',
];

const MARKDOWN_EXTS = new Set(['.md', '.mdc', '.txt']);

export function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

export function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export function isGuardrailFile(relPosix) {
  if (EXACT_FILES.has(relPosix)) return true;
  if (relPosix === '.windsurfrules' || relPosix === '.cursorrules' || relPosix === '.clinerules') return true;
  if (relPosix.endsWith('/AGENTS.md') || relPosix.endsWith('/CLAUDE.md')) return true;
  if (relPosix.endsWith('/SKILL.md')) return true;
  for (const prefix of PREFIX_PATTERNS) {
    if (relPosix === prefix || relPosix.startsWith(prefix)) {
      if (prefix === 'skills/' && !relPosix.endsWith('SKILL.md')) return false;
      if (prefix === '.github/workflows/' && !/\.(ya?ml)$/i.test(relPosix)) return false;
      return true;
    }
  }
  return false;
}

export function isRuleMarkdown(relPosix) {
  const base = path.posix.basename(relPosix);
  if (base === '.windsurfrules' || base === '.cursorrules' || base === '.clinerules') return true;
  return MARKDOWN_EXTS.has(path.posix.extname(relPosix).toLowerCase());
}

export function discoverGuardrailFiles(rootDir) {
  const absRoot = path.resolve(rootDir);
  const found = [];

  function walk(current) {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      const rel = toPosix(path.relative(absRoot, full));
      if (entry.isDirectory()) {
        if (DEFAULT_IGNORE_DIRS.has(entry.name)) continue;
        walk(full);
      } else if (entry.isFile() && isGuardrailFile(rel)) {
        found.push(rel);
      }
    }
  }

  walk(absRoot);
  return found.sort();
}

export function extractDirectives(text) {
  const directives = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('```')) continue;
    const cleaned = raw.replace(/^[-*+]\s+/, '').replace(/^\d+\.\s+/, '');
    if (/\b(never|must\s+not|do\s+not|don't|forbidden|disallow|prohibited|always|must|required)\b/i.test(cleaned)) {
      directives.push({
        line: i + 1,
        text: cleaned,
        strength: /\b(never|must\s+not|do\s+not|don't|forbidden|prohibited|must|always|required)\b/i.test(cleaned) ? 'hard' : 'soft',
      });
    }
  }
  return directives;
}

export function safeJsonParse(text) {
  try {
    // Strip single-line/block comments for tsconfig JSONC files only outside strings.
    const stripped = text.replace(/("(?:\\.|[^"\\])*")|\/\/.*$|\/\*[\s\S]*?\*\//gm, (m, str) => (str ? str : ''));
    const noTrailing = stripped.replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(noTrailing);
  } catch {
    return null;
  }
}

export function extractConfigBaseline(relPosix, text) {
  const base = path.posix.basename(relPosix);

  if (/^tsconfig(\..+)?\.json$/i.test(base)) {
    const obj = safeJsonParse(text);
    const co = obj?.compilerOptions;
    if (!co || typeof co !== 'object') return null;
    const keys = [
      'strict',
      'noImplicitAny',
      'strictNullChecks',
      'strictFunctionTypes',
      'noUnusedLocals',
      'noUnusedParameters',
      'noImplicitReturns',
      'allowJs',
      'skipLibCheck',
    ];
    const snapshot = {};
    for (const k of keys) {
      if (k in co) snapshot[k] = co[k];
    }
    return { kind: 'tsconfig', snapshot };
  }

  if (relPosix === '.claude/settings.json') {
    const obj = safeJsonParse(text);
    if (!obj || typeof obj !== 'object') return null;
    const perms = obj.permissions && typeof obj.permissions === 'object' ? obj.permissions : {};
    return {
      kind: 'claude-settings',
      deny: Array.isArray(perms.deny) ? [...perms.deny].sort() : [],
      allow: Array.isArray(perms.allow) ? [...perms.allow].sort() : [],
    };
  }

  if (base === 'package.json') {
    const obj = safeJsonParse(text);
    if (!obj || typeof obj !== 'object') return null;
    const scripts = obj.scripts && typeof obj.scripts === 'object' ? obj.scripts : {};
    const tracked = {};
    for (const k of ['test', 'lint', 'typecheck', 'check', 'build']) {
      if (typeof scripts[k] === 'string') tracked[k] = scripts[k];
    }
    return { kind: 'package-scripts', scripts: tracked };
  }

  if (/^eslint\.config\./i.test(base) || /^\.eslintrc/i.test(base)) {
    const disables = (text.match(/['"]off['"]|:\s*0\b/g) || []).length;
    const errors = (text.match(/['"]error['"]|:\s*2\b/g) || []).length;
    return { kind: 'eslint', disables, errors };
  }

  return null;
}

export function buildLock(rootDir, files = null) {
  const absRoot = path.resolve(rootDir);
  const targets = (files ?? discoverGuardrailFiles(absRoot)).slice().sort();
  const entries = {};

  for (const rel of targets) {
    const full = path.join(absRoot, rel);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    const entry = { sha256: sha256(content), bytes: Buffer.byteLength(content, 'utf8') };
    if (isRuleMarkdown(rel)) {
      entry.directives = extractDirectives(content).map((d) => d.text);
    }
    const baseline = extractConfigBaseline(rel, content);
    if (baseline) entry.baseline = baseline;
    entries[rel] = entry;
  }

  return {
    schemaVersion: 1,
    generatedBy: '@abhichokshi/rulelock',
    files: entries,
  };
}

export function writeLock(rootDir, lock) {
  const lockPath = path.join(path.resolve(rootDir), LOCK_FILE);
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  return lockPath;
}

export function readLock(rootDir) {
  const lockPath = path.join(path.resolve(rootDir), LOCK_FILE);
  if (!fs.existsSync(lockPath)) return null;
  return JSON.parse(fs.readFileSync(lockPath, 'utf8'));
}
