import type { HomeContent } from '@ostrecht/shared/lib/portal/schema.ts';

export type SolidarityBand = NonNullable<HomeContent['solidarity']>;

export function activeSolidarity(band: HomeContent['solidarity'], referenceDate: string) {
  return band && band.validFrom <= referenceDate && referenceDate <= band.validUntil ? band : undefined;
}

export function flagPeriod(referenceDate: string, start: string, end: string) {
  if (referenceDate < start) return 'Der angeordnete Zeitraum für die zusätzliche Beflaggung beginnt erst nach der Bekanntgabe.';
  if (referenceDate <= end) return 'Der angeordnete Zeitraum für die zusätzliche Beflaggung läuft.';
  return 'Der angeordnete Zeitraum ist beendet. Die Anordnung ist außer Kraft getreten.';
}
