// Löschbetrieb für die gespeicherten Einreichungen des abgeschlossenen Maskottchenwettbewerbs.
// Der tägliche Löschworker läuft, bis die letzte Einreichung ihre Löschfrist erreicht hat (TODO.md).
export interface Statement {
  bind(...values: unknown[]): Statement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}
export interface CampaignDB {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<Array<{ success: boolean }>>;
}
export interface PrivateSketches {
  delete(key: string | string[]): Promise<void>;
}
export interface RetentionEnv {
  FRESSWUERFEL_DB?: CampaignDB;
  FRESSWUERFEL_SKETCHES?: PrivateSketches;
}
export async function purgeExpired(db: CampaignDB, sketches: PrivateSketches, now = Date.now()): Promise<number> {
  let deleted = 0;
  for (;;) {
    const batch = await db.prepare('SELECT request_id, number, sketch_key FROM submissions WHERE expires_at <= ? LIMIT 100').bind(now).all<{ request_id: string; number: string; sketch_key: string | null }>();
    if (!batch.results.length) break;
    const keys = batch.results.flatMap(row => [...(row.sketch_key ? [row.sketch_key] : []), `review/${row.number}.webp`]);
    if (keys.length) await sketches.delete(keys);
    // Erst nach erfolgreicher Objektlöschung die Referenz entfernen: Wiederholung bleibt möglich.
    await db.batch(batch.results.map(row => db.prepare('DELETE FROM submissions WHERE request_id = ? AND expires_at <= ?').bind(row.request_id, now)));
    deleted += batch.results.length;
  }
  await db.prepare('DELETE FROM rate_limits WHERE expires_at <= ?').bind(now).run();
  return deleted;
}
