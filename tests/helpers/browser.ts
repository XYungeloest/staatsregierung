import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { normalizeSiteTargets } from '../../scripts/lib/site-targets.mjs';
import { currentDocuments, searchWordOf, suggestions, type Suggestion } from './law-runtime.ts';

/**
 * Suchwort und Vorschlag einer Vorschrift mit geltender Fassung. Die Standardsuche zeigt nur
 * geltende Fassungen; die Autovervollständigung führt darüber hinaus künftig geltende
 * Vorschriften, deren Titelwörter dort keinen Treffer ergeben.
 */
export async function currentSearchWord(request: APIRequestContext): Promise<string> {
  for (const entry of await currentDocuments(request)) {
    for (const candidate of [entry.shortTitle, entry.title]) {
      if (!candidate) continue;
      try { return searchWordOf(candidate); } catch { /* nächster Titel */ }
    }
  }
  throw new Error('Keine geltende Vorschrift mit brauchbarem Suchwort');
}

export async function currentSuggestion(request: APIRequestContext, options: { query?: string; match?: (entry: Suggestion) => boolean } = {}): Promise<Suggestion> {
  const { query = '', match = () => true } = options;
  const current = new Set((await currentDocuments(request, query)).map((entry) => entry.slug));
  const entry = (await suggestions(request)).find((candidate) => current.has(candidate.slug) && match(candidate));
  if (!entry) throw new Error(`Kein Vorschlag mit geltender Fassung (${query || 'ohne Filter'})`);
  return entry;
}

type SiteTarget = 'portal' | 'law';
export const selectedSiteTargets = normalizeSiteTargets(process.env.SITE_TARGETS);
export const siteTest = (targets: SiteTarget[]) => targets.some((target) => selectedSiteTargets.includes(target)) ? test : () => {};
/** Portal ohne Einwilligungsbanner und ohne externe Karten- oder Statistikrequests. */
export async function prepareFunctionalPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('ostrecht-portal-analytics-consent', 'rejected');
  });
  await page.route('**://*.tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('**://www.googletagmanager.com/**', (route) => route.abort());
}

/** Rechtssuche im Endzustand: die Trefferseite ist geladen („n Treffer“ oder „Keine Treffer“). */
export async function searchSettled(page: Page): Promise<void> {
  const summary = page.locator('[data-search-summary]');
  await expect(summary).toBeVisible();
  await expect(summary).not.toContainText(/werden geladen/u, { timeout: 30_000 });
  await expect(summary).toContainText(/Treffer/u, { timeout: 30_000 });
}
