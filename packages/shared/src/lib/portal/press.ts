import type { Pressemitteilung } from './schema.ts';

export const PRESS_WINDOW_DAYS = 14;

export function addCalendarDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export const featuredUntil = (date: string) => addCalendarDays(date, PRESS_WINDOW_DAYS - 1);

type PressItem = Pick<Pressemitteilung, 'slug' | 'date' | 'isFeatured' | 'reportingLocation' | 'image' | 'imageAlt' | 'imageCaption'>;

/** Die vollständige Chronologie behält ihre Reihenfolge, auch wenn ein älterer Ortsbericht aufmacht. */
export function selectPress<T extends PressItem>(entries: readonly T[], asOf: string) {
  const published = entries.filter((entry) => entry.date <= asOf)
    .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug, 'de'));
  const fresh = published.filter((entry) => asOf <= featuredUntil(entry.date));
  const featured = fresh.filter((entry) => entry.isFeatured);
  // Bilddatei, Varianten und Nachweis werden zusätzlich durch den Inhaltscheck abgesichert.
  const regional = fresh.filter((entry) => entry.reportingLocation?.trim() && entry.imageAlt.trim()
    && entry.imageCaption?.trim() && entry.image.startsWith('/images/presse/'));
  const story = regional.find((entry) => entry.isFeatured) ?? regional.at(0);
  return { published, featured, story, recent: published.filter((entry) => entry !== story).slice(0, 3) };
}
