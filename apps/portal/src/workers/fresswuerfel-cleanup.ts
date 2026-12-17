import { purgeExpired, type RetentionEnv } from '../lib/fresswuerfel/retention.ts';
export default {
  fetch() { return new Response('Nicht gefunden', { status: 404 }); },
  async scheduled(_event: unknown, env: RetentionEnv) {
    if (!env.FRESSWUERFEL_DB || !env.FRESSWUERFEL_SKETCHES) throw new Error('Kampagnenspeicher fehlt');
    await purgeExpired(env.FRESSWUERFEL_DB, env.FRESSWUERFEL_SKETCHES);
  },
};
