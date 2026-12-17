import assert from 'node:assert/strict';
import test from 'node:test';
import { astroWorkerConfig } from '../scripts/lib/cloudflare-config.mjs';
import { workerDeployConfig } from '../scripts/lib/cloudflare-output.mjs';
import { buildStagingConfig } from '../scripts/write-staging-wrangler-config.mjs';

const resources = (name) => ({
  name,
  vars: { APP_ENV: name },
  d1_databases: [{ binding: 'DB', database_name: name, database_id: name + '-id' }],
  r2_buckets: [{ binding: 'FILES', bucket_name: name + '-files' }],
});
const source = {
  ...resources('production'),
  routes: [{ pattern: 'law.example.org', custom_domain: true }],
  assets: { directory: './dist/client', not_found_handling: '404-page' },
  env: { staging: resources('staging') },
};

test('Astro und Wrangler verwenden dieselben Bindungen, Staging erhält eigene Ressourcen', () => {
  const { worker } = astroWorkerConfig(source);
  assert.deepEqual(worker.domains, ['law.example.org']);
  assert.deepEqual(worker.env, {
    APP_ENV: { type: 'text', value: 'production' },
    DB: { type: 'd1', name: 'production', id: 'production-id' },
    FILES: { type: 'r2', name: 'production-files' },
  });
  const generated = workerDeployConfig(source, { mainModule: 'entry.mjs', modules: { 'entry.mjs': { type: 'esm' } } });
  assert.equal(generated.main, 'entry.mjs');
  assert.equal(generated.env, undefined);
  assert.deepEqual(generated.d1_databases, source.d1_databases);
  assert.deepEqual(generated.r2_buckets, source.r2_buckets);
  assert.deepEqual(generated.assets, { directory: '../client', not_found_handling: '404-page', binding: 'ASSETS' });
  const staging = buildStagingConfig(generated, source);
  assert.equal(staging.routes, undefined);
  assert.deepEqual(staging.d1_databases, source.env.staging.d1_databases);
  assert.deepEqual(staging.r2_buckets, source.env.staging.r2_buckets);
});

test('Nicht unterstützte Routen oder Worker-Module brechen den Build ab', () => {
  assert.throws(() => astroWorkerConfig({ ...source, routes: [{ pattern: 'example.org/*' }] }), /Worker-Route/u);
  assert.throws(() => workerDeployConfig(source, { mainModule: 'missing.js', modules: {} }), /Einstiegsmodul/u);
  assert.throws(() => workerDeployConfig(source, {
    mainModule: 'entry.js', modules: { 'entry.js': { type: 'esm' }, 'component.wasm': { type: 'wasm' } },
  }), /Worker-Modul/u);
});
