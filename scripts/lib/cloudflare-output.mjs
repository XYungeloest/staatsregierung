import assert from 'node:assert/strict';
import { cp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readBuildOutput } from '@cloudflare/build-output-utils';
import { astroWorkerConfig, readWorkerConfig } from './cloudflare-config.mjs';

/** Aus der Cloudflare-Buildausgabe wird dasselbe geprüfte Wrangler-Artefakt für CI, Vorschau und Deployment. */
export async function prepareWranglerOutput(appRoot, target) {
  const source = readWorkerConfig(join(appRoot, 'wrangler.jsonc'));
  const expected = astroWorkerConfig(source);
  const output = await readBuildOutput(appRoot);
  assert.deepEqual(Object.keys(output.workers), ['default'], 'Genau ein Cloudflare-Worker erwartet');
  assert.equal(output.rootConfig.settings?.accountId, expected.accountId, 'Abweichendes Cloudflare-Konto');
  const { config, assetsDir, bundleDir } = output.workers.default;
  const { manifest, ...worker } = config;
  assert.deepEqual(worker, {
    ...expected.worker,
    env: { ...expected.worker.env, ASSETS: { type: 'assets' } },
  }, 'Cloudflare-Build und Wrangler-Konfiguration weichen voneinander ab');
  assert.ok(assetsDir, 'Cloudflare-Assets fehlen');
  assert.equal(Boolean(bundleDir), target === 'law', 'Nur OstRecht benötigt ein Worker-Bundle');

  const deploy = bundleDir ? workerDeployConfig(source, manifest) : null;
  const client = join(appRoot, 'dist', 'client');
  const server = join(appRoot, 'dist', 'server');
  // Nur die beiden generierten Bäume ersetzen. Die Vorschau-Markierung daneben muss erhalten bleiben.
  for (const dir of [client, server]) await rm(dir, { recursive: true, force: true });
  await cp(assetsDir, client, { recursive: true });
  if (!bundleDir) return;

  await cp(bundleDir, server, { recursive: true });
  await writeFile(join(server, 'wrangler.json'), JSON.stringify(deploy, null, 2) + '\n');
}

export function workerDeployConfig({ $schema, env, ...source }, manifest) {
  assert.ok(manifest?.modules[manifest.mainModule], 'Einstiegsmodul des Workers fehlt');
  for (const [file, { type }] of Object.entries(manifest.modules)) {
    assert.ok(type === 'esm' && /\.m?js$/u.test(file), 'Unbekanntes Worker-Modul: ' + file);
  }
  return {
    ...source,
    main: manifest.mainModule,
    assets: { ...source.assets, directory: '../client', binding: 'ASSETS' },
    no_bundle: true,
    upload_source_maps: true,
    rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }],
  };
}
