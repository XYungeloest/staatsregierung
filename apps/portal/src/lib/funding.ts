import type { FundingProgramme, Themenseite } from '@ostrecht/shared/lib/portal/schema.ts';
import { addCalendarDays } from '@ostrecht/shared/lib/portal/press.ts';
import { siteConfig } from '@ostrecht/shared/config/site.ts';
import type { PublicLegalSource } from './project-status.ts';

type Schedule = Pick<FundingProgramme, 'procedure' | 'deadline' | 'notices'>;
type Interval = { effectiveDate: string; expiryDate: string };

export function applicationPeriod(programme: Schedule, { effectiveDate, expiryDate }: Interval, date: string) {
  const year = Number((date < effectiveDate ? effectiveDate : date > expiryDate ? expiryDate : date).slice(0, 4));
  const notice = programme.notices.find((item) => item.year === year && item.published <= date);
  const regular = year + '-' + programme.deadline;
  const annual = programme.procedure === 'annual-call';
  const afterSixWeeks = notice && annual ? addCalendarDays(notice.published, 42) : undefined;
  const end = annual && !notice ? undefined : afterSixWeeks && afterSixWeeks > regular ? afterSixWeeks : regular;
  const state = date > expiryDate ? 'expired' : end && date > end ? 'closed'
    : date < effectiveDate || !notice ? 'waiting' : 'open';
  return { state, year, notice, regular, end };
}

export function fundingForTopic(topic: Pick<Themenseite, 'modules'>, references: PublicLegalSource[], date: string) {
  const module = topic.modules.find((entry) => entry.type === 'funding');
  if (!module) return [];
  return module.items.flatMap((programme) => {
    const source = references.find((entry) => entry.group === module.id && entry.normSlug === programme.normSlug);
    const { norm, publication } = source ?? {};
    if (!source || !norm?.effectiveDate || !norm.expiryDate || !publication?.pdf
      || !publication.entries.some((entry) => entry.normSlug === norm.slug)) {
      throw new Error('Unvollständige Fördergrundlage für ' + programme.normSlug);
    }
    if (publication.date > date) return [];
    const { effectiveDate, expiryDate } = norm;
    const validDate = (day: string) => Number.isFinite(Date.parse(day)) && addCalendarDays(day, 0) === day;
    if (!validDate('2001-' + programme.deadline) || programme.notices.some(({ published, year }) =>
      !validDate(published) || year < Number(effectiveDate.slice(0, 4)) || year > Number(expiryDate.slice(0, 4)))) {
      throw new Error('Ungültiger Frist- oder Jahresbeleg für ' + programme.normSlug);
    }
    const period = applicationPeriod(programme, { effectiveDate, expiryDate }, date);
    const status = {
      waiting: programme.procedure === 'release' ? 'Mittelfreigabe noch nicht bekannt gegeben' : 'Noch kein Aufruf für ' + period.year,
      open: 'Anträge möglich',
      closed: 'Antragsfrist beendet',
      expired: 'Richtlinie außer Kraft',
    }[period.state];
    const format = siteConfig.date.formatLong;
    const deadline = programme.procedure === 'release' ? 'Spätestens bis einschließlich ' + format(period.regular) + '.'
      : period.end ? 'Frist bis einschließlich ' + format(period.end) + '.'
      : 'Regulär bis ' + format(period.regular) + ', frühestens jedoch sechs Wochen nach Veröffentlichung des Aufrufs.';
    return [{ programme, anchor: `programm-${programme.normSlug}`, label: source.label, effectiveDate, expiryDate, publication, ...period, status, deadline }];
  });
}

export type FundingList = ReturnType<typeof fundingForTopic>;

export function applicationSummary(entries: FundingList) {
  if (!entries.length) return 'Keine veröffentlichten Förderverfahren.';
  if (entries.every((entry) => entry.state === 'waiting')) return 'Noch keine Anträge möglich.';
  if (entries.every((entry) => entry.state === 'expired')) return 'Die Förderprogramme sind beendet. Bewilligte Fälle werden weiter abgewickelt.';
  return entries.map(({ label, status }) => label + ' – ' + status + '.').join(' ');
}

// Die Antragsauskunft ist auch der Auszug für die Seitensuche. Eine ausstehende
// Bekanntgabe betrifft nur das noch wartende Programm und nur dessen Förderjahr.
export function applicationAdvice(entries: FundingList) {
  const advice = entries.map(({ programme, state, status, deadline, year }) => {
    const label = programme.shortLabel;
    if (state === 'expired') return label + ' – Richtlinie außer Kraft. Bewilligte Fälle werden weiter abgewickelt.';
    if (state === 'closed') return label + ' – die Antragsfrist für ' + year + ' ist beendet.';
    if (state === 'open') return label + ' – ' + status + '. ' + deadline;
    return label + ' – ' + status + '.';
  });
  return entries.every(({ state }) => state === 'expired') ? applicationSummary(entries) : advice.join(' ');
}
