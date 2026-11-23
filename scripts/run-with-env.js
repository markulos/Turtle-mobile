/**
 * Run a command with .env loaded, without the shell ever parsing the file.
 *
 * `. <(tr -d '\r' < .env)` is what I reached for first and it is wrong for
 * this job: the shell interprets the line, so `KEY= value` (a space after the
 * equals) means "run `value` with KEY empty" — which printed the secret into
 * an error message. Node reads the file, splits on the FIRST `=`, trims both
 * sides, and hands the result to the child as an environment variable. The
 * value is never a shell word, never echoed, and never part of a command line.
 */
const fs = require('fs');
const { spawnSync } = require('child_process');

const [envPath, cmd, ...args] = process.argv.slice(2);

const env = { ...process.env };
for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const i = line.indexOf('=');
  if (i < 0) continue;
  const key = line.slice(0, i).trim();
  let value = line.slice(i + 1).trim();
  // A value the file quoted keeps its quotes otherwise.
  if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
  if (key) env[key] = value;
}

console.error(`[run-with-env] loaded ${Object.keys(env).length - Object.keys(process.env).length} new var(s) from ${envPath}`);
const r = spawnSync(cmd, args, { env, stdio: 'inherit', shell: true });
process.exit(r.status == null ? 1 : r.status);
