import { applicationAdvice, fundingForTopic } from './funding.ts';
import { currentLawStatements, type PublicLegalSource } from './project-status.ts';
import type { HomeContent, ThemenDatum, Themenseite } from '@ostrecht/shared/lib/portal/schema.ts';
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

export function agreementStatus(agreement: NonNullable<SolidarityBand['agreement']>, date: string): 'signed' | 'effective' | 'ended' | undefined {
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

/** Gemeinsame, zeitgebundene Sicht für die Themenseite und ihren Suchindex. */
export function topicView(topic: Themenseite, sources: PublicLegalSource[], date: string, band?: SolidarityBand) {
  const focus = band?.topicSlug === topic.slug ? band : undefined;
  const visible = !focus || topic.keyDates.some((entry) => entry.date <= date);
  const agreement = focus?.agreement;
  const agreementPhase = agreement && agreementStatus(agreement, date);
  const funding = fundingForTopic(topic, sources, date);
  const legalReferences = sources.filter(({ publication }) => !publication || publication.date <= date);
  const modules = topic.modules.filter((module) => {
    if (module.type === 'funding') return funding.length > 0;
    if (focus && module.id === 'vereinbarung') return Boolean(agreementPhase);
    return true;
  });
  const faq = topic.faq.flatMap((item) => {
    if (!focus || !item.href?.startsWith('#')) return [item];
    const section = modules.find(({ id }) => '#' + id === item.href);
    if (!section) return [];
    const answer = section.type === 'funding' ? applicationAdvice(funding) + ' ' + item.answer
      : section.id === 'vereinbarung' && agreementPhase === 'ended'
        ? item.answer + ' Die Laufzeit ist beendet. § 8 Absatz 2 regelt die Abwicklung begonnener Maßnahmen.'
        : item.answer;
    return [{ ...item, answer }];
  });
  const briefing = {
    ...topic, modules, faq,
    ...(focus && {
      updatedAt: date,
      keyDates: topic.keyDates.filter((entry) => modules.some(({ id }) => id === (entry.moduleId ?? entry.target))),
      rechtsgrundlagen: legalReferences,
      naechsteSchritte: [...topic.naechsteSchritte,
        ...(funding.length ? ['Für die Abwicklung bewilligter Fälle müssen die Träger oder Geförderten die Verwendung der Mittel nachweisen.'] : []),
      ],
    }),
    geltendesRecht: topic.rechtsgrundlagen.some((entry) => entry.whileInForce)
      ? [...(topic.geltendesRecht ?? []), ...currentLawStatements(legalReferences, date, agreement)]
      : topic.geltendesRecht,
  };
  return { visible, focus, agreement, agreementPhase, funding, legalReferences, modules, faq, briefing };
}
