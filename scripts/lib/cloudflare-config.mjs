import { readFileSync } from 'node:fs';
import { parseJsonc } from '../write-staging-wrangler-config.mjs';

export function readWorkerConfig(path) {
  return parseJsonc(readFileSync(path, 'utf8'));
}

/** Vite liest die gleichen Bindungen wie Wrangler. Die Staging-Konfiguration entsteht erst beim Deploy. */
export function astroWorkerConfig(source) {
  const env = Object.fromEntries([
    ...Object.entries(source.vars).map(([key, value]) => [key, { type: 'text', value }]),
    ...(source.d1_databases ?? []).map(({ binding, database_name, database_id }) =>
      [binding, { type: 'd1', name: database_name, id: database_id }]),
    ...(source.r2_buckets ?? []).map(({ binding, bucket_name }) => [binding, { type: 'r2', name: bucket_name }]),
  ]);
  return {
    accountId: source.account_id,
    worker: {
      name: source.name,
      compatibilityDate: source.compatibility_date,
      compatibilityFlags: source.compatibility_flags ?? [],
      workersDev: source.workers_dev,
      previewUrls: source.preview_urls,
      domains: (source.routes ?? []).map(({ pattern, custom_domain }) => {
        if (!custom_domain) throw new Error('Unbekannte Worker-Route: ' + pattern);
        return pattern;
      }),
      assets: { notFoundHandling: source.assets.not_found_handling },
      env,
    },
  };
}
