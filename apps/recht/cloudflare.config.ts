import { astroWorkerConfig, readWorkerConfig } from '../../scripts/lib/cloudflare-config.mjs';

export default astroWorkerConfig(readWorkerConfig(new URL('./wrangler.jsonc', import.meta.url)));
