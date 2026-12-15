import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// A running IDE can still have the PATH from before the Windows installer ran.
function runCloudflared(args) {
  const options = { stdio: 'inherit' };
  const result = spawnSync('cloudflared', args, options);
  if (process.platform !== 'win32' || result.error?.code !== 'ENOENT') return result;

  for (const root of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
    if (!root) continue;
    const executable = join(root, 'cloudflared', 'cloudflared.exe');
    if (existsSync(executable)) return spawnSync(executable, args, options);
  }
  return result;
}

const args = process.argv[2] === '--version'
  ? ['--version']
  : ['tunnel', '--url', 'http://127.0.0.1:3000'];
const result = runCloudflared(args);
if (result.error) {
  console.error('Could not start cloudflared. Check the installation and PATH, then restart WebStorm.');
}
process.exitCode = result.status ?? 1;
