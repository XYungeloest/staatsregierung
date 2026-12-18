import { collectVersionTexts, type NormDerivedData } from '@ostrecht/shared/lib/norms/derived.ts';
import { selectMatchingTextLinkReferences } from '@ostrecht/shared/lib/norms/references.ts';
import type { NormRecord, NormVersion } from '@ostrecht/shared/lib/norms/schema.ts';
import type { NormStore } from './runtime/store.ts';

/** Der Textindex umfasst alle Fassungen. Nur Treffer im ausgewählten Wortlaut sind Zitate. */
export async function relationGroups(
  store: Pick<NormStore, 'getNormLabels'>, norm: NormRecord, version: NormVersion, derived: NormDerivedData,
) {
  const texts = collectVersionTexts({ ...norm, versions: [version] });
  const cited = new Set<string>();
  for (const ref of selectMatchingTextLinkReferences(derived.textReferences, texts)) {
    const slug = !ref.external && ref.url.match(/\/norm\/([^/]+)\/$/u)?.[1];
    if (slug) cited.add(slug);
  }
  const editorial = new Set(norm.meta.relatedNorms ?? []);
  const seen = new Set([norm.meta.slug, ...derived.relations.map((entry) => entry.slug)]);
  const labels = await store.getNormLabels([...editorial, ...cited].filter((slug) => !seen.has(slug)));
  function targets(slugs: Set<string>) {
    return [...slugs].flatMap((slug) => {
      if (seen.has(slug)) return [];
      seen.add(slug);
      const label = labels.get(slug);
      if (!label) throw new Error(`${norm.meta.slug}: Ziel der Rechtsbeziehung fehlt: ${slug}`);
      return [{ slug, ...label }];
    });
  }
  // Ein Ziel mit mehreren Bezügen erhält einen Link und alle zutreffenden Kennzeichnungen.
  const groups = [
    { id: 'editorial', title: 'Redaktionelle Verknüpfungen', entries: targets(editorial) },
    { id: 'citations', title: 'Im Wortlaut zitierte Vorschriften', entries: targets(cited) },
    { id: 'recommendations', title: 'Weitere Empfehlungen',
      entries: derived.recommendations.filter((entry) => !seen.has(entry.slug)).slice(0, 5) },
  ].filter((group) => group.entries.length);
  return { groups, editorial, cited };
}
