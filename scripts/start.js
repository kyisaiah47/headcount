// One command from a fresh clone: installs what is missing, then opens the app.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Headcount needs Node 22.12 or newer. This is ${process.versions.node}.`);
  process.exit(1);
}
process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const run = (command, args) => {
  const { status } = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (status) process.exit(status);
};

if (!fs.existsSync('node_modules/vite')) run('npm', ['ci', '--no-audit', '--no-fund']);
run('npx', ['vite', ...(process.argv.includes('--no-open') ? [] : ['--open'])]);
