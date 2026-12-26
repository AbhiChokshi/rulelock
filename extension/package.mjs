import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const extDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const repoRoot = path.dirname(extDir);
const coreDir = path.join(extDir, 'core');

fs.rmSync(coreDir, { recursive: true, force: true });
fs.cpSync(path.join(repoRoot, 'bin'), path.join(coreDir, 'bin'), { recursive: true });
fs.cpSync(path.join(repoRoot, 'src'), path.join(coreDir, 'src'), { recursive: true });

try {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  execSync(`${npx} --yes @vscode/vsce package --no-dependencies --allow-missing-repository`, {
    cwd: extDir,
    stdio: 'inherit',
  });
} finally {
  fs.rmSync(coreDir, { recursive: true, force: true });
}
