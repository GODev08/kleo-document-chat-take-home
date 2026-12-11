// Starts the dev server in fixture mode: no API key, no database.
// Answers come from a deterministic scripted model and are labelled as such in
// the UI; see lib/fixture-mode.ts. Usage: pnpm demo:fixture [-- --port 3001]
import { spawn } from 'node:child_process';

const child = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', ...process.argv.slice(2)],
  { stdio: 'inherit', env: { ...process.env, KLEO_FIXTURE_MODE: '1' } },
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code) => process.exit(code ?? 0));
