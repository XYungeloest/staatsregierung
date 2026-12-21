/** Lesende Vorschau. Die verbindliche Datenprüfung bleibt bei content:check. */
import { pathToFileURL } from 'node:url';
import { PORTAL_REFERENCE_DATE, splitEventsByDate, splitJobOffersByDeadline } from '@ostrecht/shared/lib/portal/dates.ts';
import { loadAllJobOffers, loadEvents, loadHomeContent, loadOrganizationData, loadTopics } from '@ostrecht/shared/lib/portal/loader.ts';
import { loadPressReleases } from '@ostrecht/shared/lib/portal/norm-portal-content.ts';
import { isActiveInterval } from '@ostrecht/shared/lib/portal/organization.ts';
import { addCalendarDays, featuredUntil, PRESS_WINDOW_DAYS, selectPress } from '@ostrecht/shared/lib/portal/press.ts';
import { getActiveTopicHighlights, topicDates } from '@ostrecht/shared/lib/portal/topics.ts';
import { selectHomeNotices } from '../apps/portal/src/lib/home-notices.ts';

export function previewDate(args: string[]) {
  if (!args.length) return PORTAL_REFERENCE_DATE;
  if (args.length !== 2 || args[0] !== '--as-of') throw new Error('Aufruf: npm run redaktion:check -- --as-of JJJJ-MM-TT');
  const value = args[1];
  const day = new Date(value + 'T00:00:00Z');
  if (value.startsWith('0000-') || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw new Error(`Kein gültiges Kalenderdatum „${value}“. Bitte JJJJ-MM-TT verwenden.`);
  }
  return value;
}

const age = (date: string, asOf: string) => (Date.parse(asOf) - Date.parse(date)) / 86_400_000;
const longDate = new Intl.DateTimeFormat('de-DE', { dateStyle: 'long', timeZone: 'UTC' });

const months = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2000, i, 1)));

export async function editorialReport(asOf: string) {
  const [press, jobs, events, home, topics, organization] = await Promise.all([
    loadPressReleases(), loadAllJobOffers(), loadEvents(), loadHomeContent(), loadTopics(), loadOrganizationData(),
  ]);
  const limit = addCalendarDays(asOf, 14);
  const summary: string[] = [];
  const checks: string[] = [];
  const gaps: string[] = [];
  const errors: string[] = [];
  const { published, featured, story } = selectPress(press, asOf);
  const newest = published[0];
  if (newest) {
    const days = age(newest.date, asOf);
    summary.push(`${newest.date} · Jüngste Meldung ${newest.slug} · Alter in Tagen: ${days}`);
    if (days >= PRESS_WINDOW_DAYS) gaps.push(`${asOf} · presse/mitteilungen · Seit ${days} Tagen keine neue Meldung. Bei den Behörden nach einem berichtenswerten Anlass fragen.`);
  } else gaps.push(`${asOf} · presse/mitteilungen · Keine veröffentlichte Meldung. Veröffentlichungsplan prüfen.`);

  if (story) {
    const end = featuredUntil(story.date);
    const next = selectPress(press, addCalendarDays(end, 1)).story;
    summary.push(`${story.date} · Vor Ort: ${story.slug} (${story.isFeatured ? 'redaktionell markiert' : 'jüngster geeigneter Ortsbericht'}, Foto, ${story.reportingLocation}) bis einschließlich ${end}`);
    if (!next) gaps.push(`${end} · ${story.slug} · Kein Nachfolger ab ${addCalendarDays(end, 1)}. Neuen Ortsbericht prüfen oder die Fläche den Themen überlassen.`);
    else summary.push(`Danach folgt ${next.slug}.`);
  } else gaps.push(`${asOf} · Vor Ort entfällt. Kein frischer Ortsbericht mit Bild. Themen ohne Aufmacher prüfen.`);
  for (const item of featured) {
    checks.push(`${featuredUntil(item.date)} · ${item.slug} · Presseauswahl endet. Nachfolge über dem Archiv prüfen.`);
  }
  if (!featured.length) summary.push(`${asOf} · presse/mitteilungen · Keine Hervorhebung über dem Archiv.`);
  const { current, expired } = splitJobOffersByDeadline(jobs, asOf);
  summary.push(`${asOf} · Karriere: ${current.length} offen, ${expired.length} im Archiv. Startseite: ${current[0]?.slug ?? 'Einblicke in die Arbeit (/service/karriere/#einblicke)'}`);
  if (!current.length) gaps.push(`${asOf} · service/karriere · Keine laufende Ausschreibung. Berufseinblicke${expired.length ? ' und Stellenarchiv' : ''} prüfen.`);
  const byEnd = current.toSorted((a, b) => a.applicationDeadline.localeCompare(b.applicationDeadline));
  if (!byEnd.some((job) => job.applicationDeadline <= limit)) {
    summary.push(`${asOf} · service/karriere · Keine Bewerbungsfrist bis einschließlich ${limit}.`);
  }
  for (const job of byEnd) {
    const line = `${job.applicationDeadline} · ${job.slug}`;
    if (job.applicationDeadline <= limit) checks.push(`${line} · Bewerbungsschluss innerhalb von 14 Tagen. Kontakt und Übergang ins Archiv prüfen.`);
    else summary.push(`${line} · Bewerbung offen`);
  }
  for (const job of jobs) {
    if (job.datePosted > job.applicationDeadline) errors.push(`${job.datePosted} · ${job.slug} · Veröffentlichung nach Fristende. Daten berichtigen.`);
  }
  if (!current.length && expired.length) {
    summary.push(`${expired[0].applicationDeadline} · Letzte abgelaufene Anzeige: ${expired[0].slug}`);
  }
  const last = byEnd.at(-1);
  if (last) {
    const following = addCalendarDays(last.applicationDeadline, 1);
    summary.push(`${last.applicationDeadline} · Letzte offene Anzeige: ${last.slug}`);
    if (!splitJobOffersByDeadline(jobs, following).current.length) {
      gaps.push(`${following} · service/karriere · Lücke nach ${last.slug}. Einblicke in die Arbeit und Stellenarchiv als Einstieg prüfen.`);
    }
  }

  const government = organization.governments.find((g) => isActiveInterval(g.validFrom, g.validTo, asOf));
  const notices = selectHomeNotices(home.importantItems, asOf, government?.slug ?? '');
  const active = getActiveTopicHighlights(topics, asOf);
  summary.push(`${asOf} · Hinweise: ${notices.map((i) => i.id).join(', ') || 'keine'}`);
  summary.push(`${asOf} · Reformthemen: ${active.slice(0, 3).map((topic) => topic.slug).join(', ') || 'keine'}`);
  for (const n of notices) {
    if (n.validUntil) checks.push(`${n.validUntil} · home.json/${n.id} · Hinweis endet. Ziel und gegebenenfalls Ersatz prüfen.`);
  }
  if (!active.length) gaps.push(`${asOf} · content/themen · Hervorhebung fehlt. Vor Fortschreibung ein aktuelles Thema auswählen.`);
  for (const topic of active) {
    if (!topic.highlightUntil) continue;
    const after = addCalendarDays(topic.highlightUntil, 1);
    checks.push(`${topic.highlightUntil} · ${topic.slug} · Themenfenster endet. Aktualität und Nachfolge prüfen.`);
    if (!getActiveTopicHighlights(topics, after).length) gaps.push(`${after} · content/themen · Kein Folgethema. Hervorhebung vor dem nächsten Stichtag klären.`);
  }
  for (const topic of topics) {
    const copy = [topic.teaser, topic.hero, ...topic.beschlossen, ...(topic.geltendesRecht ?? []),
      ...topic.umgesetzt, ...topic.naechsteSchritte, ...topic.faq.map((f) => f.answer),
      ...(topic.impacts ?? []).map((impact) => impact.text),
      ...topic.modules.flatMap((m) => m.items.flatMap((item) => Object.values(item)))];
    const dates = topicDates(topic);
    const known = new Set(dates.map((item) => item.endDate ?? item.date));
    for (const event of dates) {
      const date = event.endDate ?? event.date;
      if (date > limit) continue;
      const day = longDate.format(new Date(date));
      const wording = [...copy, event.note].some((line) => typeof line === 'string'
        && line.includes(day) && !/seit (?:dem )?$/iu.test(line.slice(0, line.indexOf(day)))
        && /(?<!\p{L})(wird|werden|soll|sollen|beginnt|endet|tritt|müssen|ändern|vorgesehen)(?!\p{L})/iu.test(line));
      if (date < topic.updatedAt && !wording) continue;
      const reason = date < asOf && wording ? 'Mögliche Zukunftsform im Text prüfen' : 'Zeitangabe prüfen';
      checks.push(`${date} · ${topic.slug} · ${event.label}. ${reason} und tatsächlichen Stand belegen.`);
    }
    // Auch Ankündigungen außerhalb der Zeitleiste können inzwischen überholt sein.
    for (const line of copy) {
      if (typeof line !== 'string') continue;
      for (const match of line.matchAll(/\b(?:ab|zum|bis(?: zum)?|am) (\d{1,2})\. (\p{L}+) (\d{4})\b/giu)) {
        const month = months.indexOf(match[2]) + 1;
        if (!month) continue;
        const date = [match[3], String(month).padStart(2, '0'), match[1].padStart(2, '0')].join('-');
        if (date <= topic.updatedAt || date > limit || known.has(date)) continue;
        checks.push(`${date} · ${topic.slug} · „${match[0]}“ im Text. Zeitbezug und tatsächlichen Stand prüfen.`);
        known.add(date);
      }
    }
  }
  for (const event of splitEventsByDate(events, asOf).past) {
    const reports = published.filter((p) => p.eventSlug === event.slug);
    if (reports.length) summary.push(`${event.date} · ${event.slug} → ${reports.map((p) => p.slug).join(', ')}`);
    else if (age(event.date, asOf) <= 60) checks.push(`${event.date} · ${event.slug} · Kein verknüpfter Bericht. Erst Durchführung erfragen, dann gegebenenfalls nachberichten.`);
  }
  const groups = [
    ['Datenwidersprüche', errors], ['Jetzt prüfen', checks.filter((entry) => entry.slice(0, 10) <= asOf)],
    ['Nachfolge und Lücken', gaps], ['Demnächst prüfen', checks.filter((entry) => entry.slice(0, 10) > asOf)],
    ['Auswahl, Fristen und verknüpfte Berichte', summary],
  ] as const;
  const lines = groups.flatMap(([label, items]) => ['', label, ...(items.length ? new Set(items.sort()) : ['Keine'])]);
  return { lines, hasErrors: errors.length > 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const date = previewDate(process.argv.slice(2));
    const report = await editorialReport(date);
    console.log([`Redaktionscheck · ${date} · ${process.argv.length > 2 ? 'Vorschau' : 'Projektstichtag'}`, ...report.lines].join('\n'));
    if (report.hasErrors) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
