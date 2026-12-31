import type { HomeContent, ThemenDatum } from '@ostrecht/shared/lib/portal/schema.ts';
import { getHomeUrl, getTopicUrl } from '@ostrecht/shared/lib/portal/routes.ts';

export type SolidarityBand = NonNullable<HomeContent['solidarity']>;

export function activeSolidarity(band: HomeContent['solidarity'], referenceDate: string) {
  return band && band.validFrom <= referenceDate && referenceDate <= band.validUntil ? band : undefined;
}

export function solidarityForPage(band: HomeContent['solidarity'], referenceDate: string, pathname: string) {
  const active = activeSolidarity(band, referenceDate);
  if (!active) return undefined;
  const variant = pathname === getHomeUrl() ? 'home' : pathname === getTopicUrl(active.topicSlug) ? 'topic' : 'bar';
  const agreement = active.agreement && referenceDate >= active.agreement.signed ? active.agreement : undefined;
  return { band: active, variant, agreement, referenceDate } as const;
}

export function agreementStatus(agreement: NonNullable<SolidarityBand['agreement']>, date: string) {
  if (date < agreement.signed) return undefined;
  if (date < agreement.effective) return 'signed';
  return date <= agreement.until ? 'effective' : 'ended';
}

export function flagDates(dates: ThemenDatum[]) {
  return dates.find((entry) => entry.moduleId === 'beflaggung');
}

export function flagPeriod(referenceDate: string, start: string, end: string) {
  if (referenceDate < start) return 'Der angeordnete Zeitraum für die zusätzliche Beflaggung beginnt erst nach der Bekanntgabe.';
  if (referenceDate <= end) return 'Der angeordnete Zeitraum für die zusätzliche Beflaggung läuft.';
  return 'Der angeordnete Zeitraum ist beendet. Die Anordnung ist außer Kraft getreten.';
}
