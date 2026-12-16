#!/usr/bin/env node
// Löschbetrieb für die gespeicherten Einreichungen des abgeschlossenen Maskottchenwettbewerbs
// (docs/FRESSWUERFEL.md). Nur über einen berechtigten Cloudflare-Zugang; kein öffentlicher Endpunkt.
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const command = args[0];
const option = key => { const i = args.indexOf(key); return i >= 0 ? args[i + 1] : undefined; };
const workerEnv = option('--env') ?? '';
const config = option('--config') ?? 'apps/portal/wrangler.fresswuerfel-cleanup.jsonc';
const usage = 'Aufruf: node scripts/fresswuerfel.mjs list | delete --number FW-… | purge  --remote [--env staging] [--config …] [--bucket …]';
if (!['list', 'delete', 'purge'].includes(command) || !args.includes('--remote')) {
  console.log(usage);
  process.exit(1);
}
const quote = value => `'${String(value).replaceAll("'", "''")}'`;
function wrangler(extra, capture = false) {
  const child = spawnSync(resolve(root, 'node_modules/.bin/wrangler'), extra, { cwd: root, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  if (child.status !== 0) throw new Error(capture ? child.stderr : 'Wrangler fehlgeschlagen');
  return child.stdout;
}
function sql(query, capture = false) {
  return wrangler(['d1', 'execute', 'FRESSWUERFEL_DB', '--config', config, '--env', workerEnv, '--remote', '--command', query, ...(capture ? ['--json'] : [])], capture);
}
function deleteObject(key) {
  if (!/^originals\/[0-9a-f-]{36}$/.test(key) && !/^review\/FW-[0-9a-f-]{36}\.webp$/.test(key)) throw new Error('Ungültiger privater Objektschlüssel');
  const bucket = option('--bucket') ?? (workerEnv === 'staging' ? 'ostrecht-fresswuerfel-skizzen-staging' : 'ostrecht-fresswuerfel-skizzen');
  wrangler(['r2', 'object', 'delete', `${bucket}/${key}`, '--config', config, '--env', workerEnv, '--remote']);
}
function deleteRows(rows) {
  for (const row of rows) {
    if (row.sketch_key) deleteObject(row.sketch_key);
    deleteObject(`review/${row.number}.webp`);
    sql(`DELETE FROM submissions WHERE number = ${quote(row.number)}`);
  }
}
const rowsOf = query => JSON.parse(sql(query, true)).flatMap(r => r.results ?? []);
if (command === 'list') {
  sql('SELECT number, name, description, email, sketch_key, created_at, expires_at FROM submissions WHERE expires_at > ' + Date.now() + ' ORDER BY created_at DESC LIMIT 100');
} else if (command === 'delete') {
  const number = option('--number');
  if (!number) throw new Error('--number fehlt');
  deleteRows(rowsOf(`SELECT number, sketch_key FROM submissions WHERE number = ${quote(number)}`));
} else {
  deleteRows(rowsOf(`SELECT number, sketch_key FROM submissions WHERE expires_at <= ${Date.now()} LIMIT 1000`));
  sql(`DELETE FROM rate_limits WHERE expires_at <= ${Date.now()};`);
}
