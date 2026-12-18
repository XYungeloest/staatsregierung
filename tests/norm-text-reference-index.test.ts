import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNormTextLinkReferences, buildNormTextReferenceIndex } from '@ostrecht/shared/lib/norms/references.ts';
import { getNormUrl } from '@ostrecht/shared/lib/norms/routes.ts';
import { fixtureCorpus } from './helpers/fixture-corpus.ts';

test('Der gemeinsame Textindex löst Gleichnamen erst nach Ausschluss der eigenen Vorschrift auf', () => {
  const federal = buildNormTextLinkReferences([], '')[0];
  function norm(slug: string, abbr: string, shortTitle: string) {
    const norm = structuredClone(fixtureCorpus().norms[0]);
    norm.meta.slug = slug;
    Object.assign(norm.meta, { abbr, shortTitle });
    for (const version of norm.versions) Object.assign(version, { abbr, shortTitle });
    return norm;
  }

  const index = buildNormTextReferenceIndex([
    norm('erstes', 'ABC', federal.label),
    norm('zweites', 'ABC', 'Zweites Muster'),
    norm('drittes', 'DDD', 'DDD'),
  ]);
  assert.deepEqual(index.matching('drittes', ['ABC DDD']), []);
  // Dasselbe Kürzel und derselbe Kurztitel einer einzigen Norm bleiben eindeutig.
  assert.deepEqual(index.matching('zweites', ['ABC, ABC, ABCD und DDD']), [
    { label: 'ABC', url: getNormUrl('erstes') }, { label: 'DDD', url: getNormUrl('drittes') },
  ]);
  assert.deepEqual(index.matching('erstes', ['xABC']), []);
  assert.deepEqual(index.matching('erstes', [federal.label]), [federal]);
  assert.deepEqual(index.matching('zweites', [federal.label]), [{ label: federal.label, url: getNormUrl('erstes') }, federal]);
});

test('Beziehungsansicht erhält alle redaktionellen Ziele und zitiert nur die ausgewählte Fassung', async () => {
  const { relationGroups } = await import('../apps/recht/src/lib/norm-relations.ts');
  const { buildDerivedContext, deriveNorm } = await import('@ostrecht/shared/lib/norms/derived.ts');
  const source = structuredClone(fixtureCorpus().norms.find((r) => r.versions.length > 1)!);
  const related = Array.from({ length: 10 }, (_, i) => {
    const target = structuredClone(source);
    target.meta = { ...target.meta, id: 'bearbeitung-' + i, slug: 'bearbeitung-' + i, relatedNorms: [] };
    for (const version of target.versions) Object.assign(version, { abbr: 'Ziel' + i, title: 'Bekanntmachung', shortTitle: 'Bekanntmachung' });
    return target;
  });
  const slugs = related.map((r) => r.meta.slug);
  source.meta.relatedNorms = slugs.slice(0, 8);
  const [first, second] = source.versions;
  first.body = [{ type: 'paragraphText', text: 'Bekanntmachung nach Ziel8 und Ziel0.' }];
  second.body = [{ type: 'paragraphText', text: 'Bekanntmachung nach Ziel9.' }];
  const context = buildDerivedContext({ norms: [source, ...related], publications: [] });
  const derived = deriveNorm(source, context);
  assert.ok(!derived.textReferences.some((r) => r.label === 'Bekanntmachung'));
  const store = { getNormLabels: async (keys: string[]) =>
    new Map(keys.map((slug) => [slug, { title: slug, shortTitle: slug }])) };
  for (const [v, cited] of [[first, slugs[8]], [second, slugs[9]]] as const) {
    const { groups } = await relationGroups(store, source, v, derived);
    assert.deepEqual(groups.find((g) => g.id === 'editorial')?.entries.map((r) => r.slug), slugs.slice(0, 8));
    assert.deepEqual(groups.find((g) => g.id === 'citations')?.entries.map((r) => r.slug), [cited]);
  }
  await assert.rejects(() => relationGroups({ getNormLabels: async () => new Map() }, source, second, derived), /Ziel.*fehlt/u);
});
