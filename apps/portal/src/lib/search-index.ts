import { pressIdentifiers } from '@ostrecht/shared/lib/portal/search-text.ts';
import questions from '../../../../content/portal/themenfragen.json' with { type: 'json' };
import { housingUrl } from './mieterschutz.ts';
import { report, reportUrl } from './verfassungsschutzbericht.ts';
import { applicationAdvice } from './funding.ts';
import { selectHomeNotices } from './home-notices.ts';
import { getMassgeblichePeriode, getVisibleSnapshotPeriods, isPeriodePublic } from './haushalt/perioden.ts';
import { ladeSuchbegriffe, loadKapitel, loadTitelForKapitel } from './haushalt/snapshot.ts';
import { loadFreitextOverlay, publicBezeichnung, formatKapitelnummer, formatTitelnummer } from './haushalt/oeffentlich.ts';
import type { SearchTarget } from './search-ranking.ts';
import { topicView } from './solidarity.ts';
import { publicLegalSources } from './project-status.ts';
import { loadAllNormMetas } from '@ostrecht/shared/lib/norms/loader.ts';
import { jobStatus, isPast, PORTAL_REFERENCE_DATE } from '@ostrecht/shared/lib/portal/dates.ts';
import { councilRoles, isOffice } from './government-directory.ts';
import { loadAllNorms } from '@ostrecht/shared/lib/norms/content.ts';
import { isInheritedAmendment } from '@ostrecht/shared/lib/norms/inventory.ts';
import { getNormOriginInfo } from '@ostrecht/shared/lib/norms/origin.ts';
import { getPublicNormSummary } from '@ostrecht/shared/lib/norms/identity.ts';
import { toDisplayText } from '@ostrecht/shared/lib/norms/presentation.ts';
import { loadAllVerkuendungen, publicationEntryText, publicationSearchNames } from '@ostrecht/shared/lib/norms/publications.ts';
import { getNormUrl, getPublicationUrl } from '@ostrecht/shared/lib/norms/routes.ts';
import { getApplicableVersion } from '@ostrecht/shared/lib/norms/versions.ts';
import { siteConfig, siteUrls, type PortalSectionKey } from '@ostrecht/shared/config/site.ts';
import {
  loadBeteiligungsUebersicht,
  loadBudgetPages,
  loadCabinetPageContent,
  loadCurrentGovernment,
  loadEvents,
  loadFreestatePages,
  loadGovernmentMembers,
  loadJobOffers,
  loadHomeContent,
  loadMinistries,
  loadPages,
  loadPressReleases,
  loadSpeeches,
  loadTopics,
} from '@ostrecht/shared/lib/portal/content.ts';
import { loadLegislativeProcedures } from '@ostrecht/shared/lib/portal/legislation.ts';
import {
  getAccessibilityUrl,
  getBudgetPageUrl,
  getBudgetPeriodPageUrl,
  resolvePortalPath,
  getBudgetChapterUrl,
  getContactUrl,
  getCareerUrl,
  getCabinetUrl,
  getGovernmentUrl,
  getGovernmentMembersUrl,
  getSchoolSystemUrl,
  getEducationAndSchoolUrl,
  getEventUrl,
  getFreestatePageUrl,
  getGovernmentMemberUrl,
  getHoldingsUrl,
  getImprintUrl,
  getJobUrl,
  getKreisreformUrl,
  getMinistryUrl,
  getPressReleaseUrl,
  getPressUrl,
  getPreviousCabinetsUrl,
  getPrivacyUrl,
  getSpeechUrl,
  getTopicUrl,
} from '@ostrecht/shared/lib/portal/routes.ts';
import { buildPortalRouteInventory } from './route-inventory.ts';

/**
 * Der Suchbestand des Staatsportals liegt in zwei Dateien.
 *
 * `/search-index.json` trägt die Portalinhalte mit ihrem sichtbaren Fließtext; die Suchseite lädt
 * sie sofort. `/search-index-recht.json` trägt die Bezeichnungen des Rechtsbestands in schmaler
 * Form und wird erst geladen, wenn der Bereichsfilter das Recht überhaupt einschließt. Vor der
 * Trennung lud jeder erste Suchaufruf 4,68 MB (5.469 Einträge, davon 92,7 Prozent Recht); der
 * Volltext einer Vorschrift bleibt Sache der Rechtssuche, die dafür eine eigene Datenbank hat.
 */
export interface PortalSearchEntry {
  targets?: SearchTarget[];
  titleNumbers?: string[];
  intents?: string[];
  intentContext?: string;
  id: string;
  section: PortalSectionKey;
  type: string;
  typeLabel: string;
  title: string;
  /** Weitere Bezeichnungen derselben Seite, etwa der Bereichsname der Hauptnavigation. */
  aliases?: string[];
  description: string;
  url: string;
  text: string;
  date?: string;
  /** Bereichseinstiege ranken vor Detailseiten desselben Bereichs. */
  landing?: boolean;
}

export interface LawSearchEntry {
  typeLabel: string;
  title: string;
  /** Abkürzung und Kurztitel: eine exakte Eingabe wie „OstSchulG“ trifft hier. */
  aliases?: string[];
  description: string;
  /** Adresse ohne Origin; die Suchseite setzt `origin` aus der Nutzlast davor. */
  url: string;
  text: string;
  date?: string;
}

export interface PortalSearchPayload {
  generatedAt: string;
  entries: PortalSearchEntry[];
}

export interface LawSearchPayload {
  generatedAt: string;
  /** Origin des Rechtsportals; die Einträge tragen nur ihren Pfad. */
  origin: string;
  entries: LawSearchEntry[];
}

const servicePageUrls: Record<string, () => string> = {
  barrierefreiheit: getAccessibilityUrl,
  datenschutz: getPrivacyUrl,
  impressum: getImprintUrl,
  kontakt: getContactUrl,
};

function joinText(values: Array<string | string[] | null | undefined>): string {
  return values.flatMap((value) => (Array.isArray(value) ? value : [value])).filter(Boolean).join(' ');
}

/** Sichtbarer Text einer Portalseite: Fließtext, Teaser, Zwischenüberschriften und Datenfelder. */
function extractPortalSearchText(values: Array<string | string[] | null | undefined>): string {
  return joinText(values).replace(/\s+/gu, ' ').trim();
}

const sectionLabels = new Map(siteConfig.sections.map((section) => [section.key, section.label]));

export async function buildPortalSearchEntries(referenceDate = PORTAL_REFERENCE_DATE): Promise<PortalSearchEntry[]> {
  const [
    government,
    cabinetPage,
    inventory,
    members,
    ministries,
    topics,
    pressReleases,
    speeches,
    events,
    budgetPages,
    freestatePages,
    servicePages,
    holdingsOverview,
    jobOffers,
    legislativeProcedures,
  ] = await Promise.all([
    loadCurrentGovernment(),
    loadCabinetPageContent(),
    buildPortalRouteInventory(),
    loadGovernmentMembers(),
    loadMinistries(),
    loadTopics(referenceDate),
    loadPressReleases(referenceDate),
    loadSpeeches(),
    loadEvents(referenceDate),
    loadBudgetPages(),
    loadFreestatePages(),
    loadPages(),
    loadBeteiligungsUebersicht(),
    loadJobOffers(),
    loadLegislativeProcedures(),
  ]);

  // Der Fließtext je Adresse; das Inventar liefert Titel, Bereich und Kurzbeschreibung.
  const bodyByPath = new Map<string, string>();
  const dateByPath = new Map<string, string>();
  const typeByPath = new Map<string, { type: string; typeLabel: string }>();
  const record = (
    path: string,
    text: string,
    type: { type: string; typeLabel: string },
    date?: string,
  ) => {
    bodyByPath.set(path, text);
    typeByPath.set(path, type);
    if (date) dateByPath.set(path, date);
  };

  record(reportUrl, extractPortalSearchText([
    report.subtitle, report.publisher, report.placeAndDate,
    ...report.sections.flatMap(({ title, blocks, sources }) => [
      title,
      ...blocks.flatMap((block) => typeof block === 'string' ? block
        : 'heading' in block ? block.heading : [...block.headers, ...block.rows.flat()]),
      sources,
    ]),
  ]), { type: 'service', typeLabel: 'Bericht' });
  bodyByPath.set(getGovernmentUrl(), extractPortalSearchText([
    government.title, cabinetPage.politicalContext, councilRoles.overview, councilRoles.deputies,
  ]));
  const { authorityNumber, pressOffice } = siteConfig.contact;
  const targets = new Map<string, SearchTarget[]>([
    [getContactUrl(), [{
      anchor: authorityNumber.anchor, question: `${authorityNumber.label} ${authorityNumber.number}`,
      keywords: [authorityNumber.label, authorityNumber.number], excerpt: authorityNumber.description,
    }]],
    [getPressUrl(), [{
      anchor: 'presse-service', question: 'Pressekontakt', keywords: ['Pressestelle', 'Pressekontakt', 'Presseanfragen'],
      excerpt: `${pressOffice.label} · ${pressOffice.phone} · ${pressOffice.email}`,
    }]],
    [getCareerUrl(), [{
      anchor: 'stellenangebote', question: 'Stellenangebote', keywords: ['Stellenangebote', 'offene Stellen'],
      excerpt: jobOffers.some((job) => jobStatus(job, referenceDate) === 'open')
        ? 'Stellen nach Aufgabe, Ressort, Standort und Beschäftigungsart filtern und Bewerbungsfristen prüfen.'
        : 'Derzeit gibt es keine offenen Stellen. Berufseinblicke und Stellenarchiv bleiben zugänglich.',
    }]],
    [reportUrl, report.sections.map(({ id, search }) => ({ anchor: id, ...search }))],
    [getGovernmentUrl(), [{
      anchor: 'wer', question: 'Wie unterscheiden sich Staatsrat, Staatssekretariat und Staatssekretär:innen?',
      keywords: ['Regierung und Fachbehörde', 'Amtsbezeichnung'],
      excerpt: councilRoles.overview,
    }]],
    [getKreisreformUrl(), [{
      anchor: 'bezirk-suche', question: 'Zu welchem Bezirk gehört die Gemeinde?', keywords: ['Bezirk', 'Gebietssuche', 'Gemeinde suchen'],
      excerpt: 'Gemeinde, Kreis oder Bezirk eingeben und die Zuordnung ohne Karte nachschlagen.',
    }]],
    [getSchoolSystemUrl(), [{
      anchor: 'abschluesse-und-uebergaenge', question: 'Wie kommt mein Kind von der POS zum Abitur?',
      keywords: ['Wege zur EOS', 'Abitur', 'Schulabschluss', 'Abschluss', 'Übergang', 'Wechsel', 'Schulabschlüsse'],
      excerpt: 'Abschlüsse nach Klasse 9 oder 10 der POS, Wechsel an die EOS und Wege zum Abitur.',
    }]],
    [getGovernmentMembersUrl(), [{
      anchor: 'staatssekretaere', question: 'Wer sind die beigeordneten Staatssekretär:innen?',
      keywords: ['Staatssekretär', 'Staatssekretärin', 'Staatssekretäre'],
      excerpt: 'Welche Aufgaben übernehmen die Staatssekretär:innen? Hier finden Sie die Personen und ihre Zuständigkeiten.',
    }]],
  ]);
  // Nummern sind genaue Ziele. Nur ausgewählte Titelfragen ergänzen den Volltext.
  const numbers = new Map<string, string[]>();
  const snapshots = getVisibleSnapshotPeriods();
  for (const { id } of snapshots) {
    for (const { kapitel, einzelplan } of loadKapitel(id)) {
      numbers.set(getBudgetChapterUrl(id, einzelplan, kapitel), loadTitelForKapitel(id, kapitel).map(({ titel }) => titel));
    }
    for (const { portalfrage, woerter, ziele } of ladeSuchbegriffe(id)) {
      if (!portalfrage) continue;
      for (const { kapitel, titel } of ziele) {
        if (typeof kapitel !== 'string' || !titel) throw new Error('Titelfrage ohne eindeutiges Ziel: ' + portalfrage);
        const zeile = loadTitelForKapitel(id, kapitel).find((t) => t.titel === titel);
        if (!zeile) throw new Error('Fehlender Haushaltstitel für ' + portalfrage);
        const path = getBudgetChapterUrl(id, kapitel.slice(0, 2), kapitel);
        const ziel = {
          anchor: 'titel-' + titel, question: portalfrage, keywords: woerter,
          excerpt: [publicBezeichnung(zeile.zweckbestimmung, loadFreitextOverlay(id)),
            'Kapitel ' + formatKapitelnummer(kapitel), 'Titel ' + formatTitelnummer(titel)].join(' · '),
        };
        targets.set(path, [...(targets.get(path) ?? []), ziel]);
      }
    }
  }
  // Frühere Bezeichnungen weisen auf die fachliche Nachfolge. Slugs sind nur Adressen.
  const aliasesByPath = new Map<string, string[]>([
    [getGovernmentUrl(), ['Regierung', 'Staatsrat', 'Staatsregierung', 'Kabinett']],
    [getCabinetUrl(), ['Ministerium', 'Ministerien', 'Behörde', 'Zuständigkeit', 'Staatssekretariat', 'Staatssekretariate']],
    [getGovernmentMembersUrl(), ['Staatssekretär', 'Staatssekretärin', 'Staatssekretäre']],
    [getEducationAndSchoolUrl(), ['Schule', 'Bildung']],
    [getSchoolSystemUrl(), ['POS', 'EOS', 'Abitur', 'Schulabschlüsse', 'Schulabschluss', 'Schulsystem']],
    [getKreisreformUrl(), ['Bezirk', 'Gemeinde', 'Kreis', 'Gebietssuche']],
    [getCareerUrl(), ['Jobs', 'Job', 'Stellen', 'Öffentlicher Dienst', 'Bewerbung', 'Stellenangebote']],
    [getTopicUrl('gute-arbeit'), ['Hilfe für Selbständige', 'Selbständigenhilfe']],
    [getTopicUrl('oeffentliche-wirtschaft-und-strukturwandel'), ['Nahversorgung', 'Dorfladen', 'HO']],
    [getPressReleaseUrl('versorgungsluecken-vor-ort-melden'), ['Letzter Laden', 'Letzter Laden schließt', 'Versorgungslücke', 'Versorgungslücke melden']],
    [getTopicUrl('wohnen-und-vergesellschaftung'), ['Miete', 'Mietpreis', 'Wohnungswirtschaft', 'Mietsenkung']],
    [getTopicUrl('oepnv-und-mobilitaet'), ['Bus', 'Bahn', 'Ost-Ticket', 'Anschluss verpasst']],
    [getTopicUrl('energie-und-klima'), ['Strompreis', 'Heizkosten', 'Wärme']],
  ]);
  for (const member of members) {
    record(
      getGovernmentMemberUrl(member.slug),
      extractPortalSearchText([member.ressort, member.kurzbiografie, member.langbiografie]),
      { type: 'government', typeLabel: !member.current ? 'Regierungsarchiv' :
        government.memberPersonSlugs.includes(member.slug) ? 'Mitglied des Staatsrates' : member.amt },
    );
  }
  for (const ministry of ministries) {
    aliasesByPath.set(getMinistryUrl(ministry.slug), [ministry.kurzname, ...(ministry.suchbegriffe ?? [])]);
    record(
      getMinistryUrl(ministry.slug),
      extractPortalSearchText([ministry.kurzname, ministry.leitung, ministry.aufgaben, ministry.themen]),
      { type: 'ministry', typeLabel: isOffice(ministry) ? 'Büro des Staatspräsidenten' : 'Staatssekretariat' },
    );
  }
  const [{ solidarity, portalAccesses, importantItems }, metas, publications] = await Promise.all([loadHomeContent(), loadAllNormMetas(), loadAllVerkuendungen()]);
  // Ein allgemeines Anliegen kann auch ein Suchwort der zuständigen Stelle sein.
  const culturePass = getTopicUrl('kulturpass');
  const intents = new Map<string, string[]>([
    [housingUrl, ['Miete', 'Mietregeln', 'Mieterschutz', 'Mietenstopp', 'Mietpreisbremse', 'Kappungsgrenze', 'Indexmiete']],
    [culturePass, ['Kulturpass', '18. Geburtstag', 'Kulturpass Antrag', 'Kulturpass Antrag stellen', 'Kulturpass beantragen']],
  ]);
  if (solidarity) intents.set(getTopicUrl(solidarity.topicSlug), ['Kuba']);
  const resolveSource = publicLegalSources(metas, publications);
  const views = topics.map((topic) => topicView(topic, topic.rechtsgrundlagen.map(resolveSource), referenceDate, solidarity));
  // Verlinkte Fakten zu einem anderen Dossier benennen das Angebot selbst,
  // auch wenn der danebenstehende Link bloß eine Folgehandlung beschreibt.
  const topicPaths = new Set(views.map(view => getTopicUrl(view.briefing.slug)));
  for (const { briefing } of views) {
    for (const module of briefing.modules) {
      if (module.type !== 'facts') continue;
      for (const { label, link } of module.items) {
        if (!link) continue;
        const path = resolvePortalPath(link.href);
        if (topicPaths.has(path)) intents.set(path, [...(intents.get(path) ?? []), label]);
      }
    }
  }
  for (const [slug, primary] of Object.entries(questions)) {
    const topic = views.find((v) => v.briefing.slug === slug)?.briefing;
    const original = topics.find((t) => t.slug === slug);
    const entries = 'additionalSections' in primary ? [primary, ...primary.additionalSections] : [primary];
    targets.set(getTopicUrl(slug), entries.flatMap((item) => {
      const section = topic?.modules.find((m) => m.id === item.section);
      if (!section && original?.modules.some((m) => m.id === item.section)) return [];
      if (!topic || !(section || (item.section === 'auswirkungen' && topic.impacts?.length))) {
        throw new Error(`Fehlender Fachabschnitt: ${slug}#${item.section}`);
      }
      return {
        anchor: item.section,
        question: item.question,
        keywords: 'keywords' in item ? item.keywords : [],
        excerpt: 'excerpt' in item ? item.excerpt : (original?.slug === solidarity?.topicSlug
          ? topic.faq.find((q) => q.href === '#' + item.section)?.answer : undefined)
          ?? section?.intro ?? section?.title ?? item.question,
      };
    }));
  }

  // Die Planunterlagen bleiben nach Ablauf des Startseitenhinweises auffindbar.
  // Ohne Jahresangabe führt nur die maßgebliche Periode direkt zum Download.
  const currentBudget = getMassgeblichePeriode({ stichtag: referenceDate });
  const budgetDownloads = currentBudget && getBudgetPeriodPageUrl(currentBudget.id, 'downloads');
  const intentContexts = new Map([[culturePass, referenceDate.slice(0, 4)]]);
  for (const { id, jahre } of snapshots.filter(isPeriodePublic)) {
    const path = getBudgetPeriodPageUrl(id, 'downloads');
    intents.set(path, path === budgetDownloads ? ['Haushaltspläne'] : jahre.map(year => `Haushaltspläne ${year}`));
    intentContexts.set(path, ['herunterladen', ...jahre].join(' '));
  }

  // Nur die benannten Direkteinstiege und gültigen Hinweise der Startseite.
  // Abschnittslinks ergänzen ihr eigenes Ziel, nie eine zweite Trefferkarte.
  const notices = selectHomeNotices(importantItems, referenceDate, government.slug);
  for (const { title, href } of [...portalAccesses, ...notices]) {
    if (!title) continue;
    const [path, anchor] = resolvePortalPath(href).split('#');
    if (path.endsWith('/downloads/') && path !== budgetDownloads) continue;
    if (anchor) {
      const section = targets.get(path)?.find(item => item.anchor === anchor);
      if (section) section.keywords = [...(section.keywords ?? []), title];
    } else {
      intents.set(path, [...(intents.get(path) ?? []), title]);
    }
  }

  for (const { briefing: topic, funding } of views) {
    const path = getTopicUrl(topic.slug);
    if (funding.length) {
      const section = topic.modules.find(module => module.type === 'funding');
      const overview = targets.get(path)?.find(target => target.anchor === section?.id);
      if (overview && funding.every(item => item.year === funding[0].year)) overview.year = funding[0].year;
      const programmes = funding.map(item => ({
        anchor: item.anchor,
        question: item.label,
        subject: item.programme.shortLabel,
        year: item.year,
        keywords: [item.programme.shortLabel, ...(intents.get(path) ?? []), 'Antrag beantragen Aufruf Frist Förderung'],
        excerpt: applicationAdvice([item]),
      }));
      targets.set(path, [...(targets.get(path) ?? []), ...programmes]);
    }
    record(
      getTopicUrl(topic.slug),
      extractPortalSearchText([
        topic.teaser,
        topic.status,
        ministries.find((m) => m.slug === topic.federfuehrendesRessort)?.name,
        topic.beschlossen,
        topic.geltendesRecht ?? [],
        topic.umgesetzt,
        topic.impacts?.flatMap((impact) => [impact.label ?? '', impact.text]) ?? [],
        topic.naechsteSchritte,
        topic.rechtsgrundlagen.map((entry) => entry.label),
        topic.faq.flatMap((entry) => [entry.question, entry.answer]),
        topic.keyDates.flatMap((entry) => [entry.label, entry.note ?? '']),
        // Alle sichtbaren Inhaltsmodule der Themenseite, nicht nur ihre Statusfelder.
        topic.modules.flatMap((entry) => [
          entry.title,
          entry.intro ?? '',
          ...entry.type === 'funding' ? entry.items.flatMap((item) => [
            item.example, item.eligibility, item.amount, item.authority,
            funding.some((entry) => entry.programme === item && entry.state === 'waiting') ? item.condition : '',
            ...item.details.flatMap((detail) => [detail.label, ...detail.paragraphs]),
          ]) : entry.items.flatMap((item) =>
            Object.entries(item)
              // Datumswerte tragen keinen Suchwert, Bezeichnungen und Texte schon.
              .filter(([key, value]) => typeof value === 'string' && !key.toLowerCase().includes('date'))
              .map(([, value]) => value as string),
          ),
        ]),
      ]),
      { type: 'topic', typeLabel: 'Thema' },
      topic.updatedAt,
    );
  }
  for (const release of pressReleases) {
    aliasesByPath.set(getPressReleaseUrl(release.slug), pressIdentifiers(release.originalPdf?.href));
    if (release.spanish) {
      targets.set(getPressReleaseUrl(release.slug), [{
        anchor: 'espanol',
        question: release.spanish.title,
        keywords: ['Carta abierta', 'Español', 'Spanisch'],
        excerpt: release.spanish.body[1] ?? release.spanish.body[0],
      }]);
    }
    record(
      getPressReleaseUrl(release.slug),
      extractPortalSearchText([release.reportingLocation, release.teaser, release.ressort, release.tags, release.body, release.spanish?.title, release.spanish?.body]),
      { type: 'press', typeLabel: release.ressort.startsWith('Staatsministerium') || release.ressort === 'Staatskanzlei'
        ? 'Pressearchiv' : release.format ?? 'Pressemitteilung' },
      release.date,
    );
  }
  for (const speech of speeches) {
    record(
      getSpeechUrl(speech.slug),
      extractPortalSearchText([speech.teaser, speech.sprecher, speech.body]),
      { type: 'speech', typeLabel: 'Rede' },
      speech.date,
    );
  }
  for (const event of events) {
    record(
      getEventUrl(event.slug),
      extractPortalSearchText([event.teaser, event.location, event.body, event.relatedLegislationSlugs]),
      { type: 'event', typeLabel: isPast(event.date, referenceDate) ? 'Terminarchiv' : 'Termin' },
      event.date,
    );
  }
  for (const page of budgetPages) {
    record(getBudgetPageUrl(page.slug), extractPortalSearchText([page.teaser, page.body]), {
      type: 'budget',
      typeLabel: 'Haushalt',
    });
  }
  for (const page of freestatePages) {
    record(getFreestatePageUrl(page.slug), extractPortalSearchText([page.body]), {
      type: 'freestate',
      typeLabel: 'Land & Leute',
    });
  }
  for (const job of jobOffers) {
    aliasesByPath.set(getJobUrl(job.slug), ['Stelle', job.standort, job.slug.replaceAll('-', ' '), ...(job.suchbegriffe ?? [])]);
    record(
      getJobUrl(job.slug),
      extractPortalSearchText([job.teaser, job.arbeitgeber, job.ressort, job.standort, job.arbeitsbereich, job.employmentType, job.payGrade, job.body]),
      { type: 'job', typeLabel: jobStatus(job, referenceDate) === 'open' ? 'Offene Stelle' : 'Stellenarchiv' },
      job.datePosted,
    );
  }
  for (const page of servicePages) {
    const getUrl = servicePageUrls[page.slug];
    if (getUrl) {
      record(getUrl(), extractPortalSearchText([page.body]), { type: 'service', typeLabel: 'Service' });
    }
  }
  bodyByPath.set(
    getHoldingsUrl(),
    extractPortalSearchText([
      holdingsOverview.lead,
      holdingsOverview.introduction,
      holdingsOverview.sections.flatMap((section) => [
        section.title,
        section.intro,
        ...section.items.flatMap((item) => [item.title, item.label ?? '', item.text, item.note ?? '']),
      ]),
      holdingsOverview.changes.flatMap((change) => [change.title, change.label, change.text]),
      holdingsOverview.continuingItems,
      holdingsOverview.unresolvedItems,
    ]),
  );
  dateByPath.set(getHoldingsUrl(), holdingsOverview.asOf);

  const hidden = new Set(views.filter((view) => !view.visible).map(({ briefing }) => getTopicUrl(briefing.slug)));
  const entries = inventory
    .filter((route) => route.search && !hidden.has(route.path))
    .map((route): PortalSearchEntry => {
      const kind = typeByPath.get(route.path) ?? {
        type: route.section,
        typeLabel: route.path.startsWith(getPreviousCabinetsUrl()) ? 'Regierungsarchiv' : sectionLabels.get(route.section) ?? 'Staatsportal',
      };
      const aliases = [...(aliasesByPath.get(route.path) ?? [])];
      if (route.landing) aliases.push(sectionLabels.get(route.section) ?? '');
      return {
        id: route.path,
        targets: targets.get(route.path),
        titleNumbers: numbers.get(route.path),
        intents: intents.get(route.path),
        intentContext: route.path === housingUrl ? route.searchText : intentContexts.get(route.path),
        section: route.section,
        type: kind.type,
        typeLabel: kind.typeLabel,
        title: route.title,
        ...(aliases.length > 0 ? { aliases } : {}),
        description: route.description,
        url: route.path,
        text: extractPortalSearchText([route.searchText, bodyByPath.get(route.path)]),
        ...(route.lastmod ?? dateByPath.get(route.path)
          ? { date: route.lastmod ?? dateByPath.get(route.path) }
          : {}),
        ...(route.landing ? { landing: true } : {}),
      };
    });

  // Gesetzgebungsverfahren haben keine eigene Seite; sie verweisen auf ihr Thema.
  const known = new Set(entries.map((entry) => entry.url));
  for (const procedure of legislativeProcedures) {
    const url =
      procedure.slug === 'kreis-und-bezirksneuordnungsgesetz'
        ? getKreisreformUrl()
        : procedure.relatedTopics[0]
          ? getTopicUrl(procedure.relatedTopics[0])
          : '';
    if (!url || !known.has(url)) continue;
    const target = entries.find((entry) => entry.url === url);
    if (!target) continue;
    target.text = extractPortalSearchText([
      target.text,
      procedure.title,
      procedure.shortTitle,
      procedure.documentNumber,
      procedure.initiator,
      procedure.statusLabel,
      procedure.leadCommittee,
      procedure.proposedCommittee,
      procedure.recommendation?.documentNumber,
    ]);
  }

  return entries.sort((left, right) => left.title.localeCompare(right.title, 'de'));
}

export async function buildPortalSearchPayload(): Promise<PortalSearchPayload> {
  return { generatedAt: new Date().toISOString(), entries: await buildPortalSearchEntries() };
}

/**
 * Schmaler Rechtsindex: Bezeichnung, Abkürzung, Sachgebiete und Fundstelle einer Vorschrift –
 * genug, um sie im Staatsportal zu finden und zu benennen. Der Volltext bleibt in der
 * Rechtssuche, die ihn aus der Laufzeitdatenbank liest.
 */
export async function buildLawSearchEntries(): Promise<LawSearchEntry[]> {
  const [norms, publications, topics] = await Promise.all([loadAllNorms(), loadAllVerkuendungen(), loadTopics()]);
  const entries: LawSearchEntry[] = [
    // Dieselbe Grundmenge wie Verzeichnisse, A–Z und Standardsuche des Rechtsportals: ohne die
    // aus dem sächsischen Rechtsstand übernommenen Änderungsvorschriften. Sie sind historische
    // Änderungsträger und bleiben über die Rechtssuche erreichbar, auf die die Trefferliste
    // ausdrücklich verweist.
    ...norms
      .filter((norm) => !isInheritedAmendment({ type: norm.meta.type, originKind: getNormOriginInfo(norm, norms).kind }))
      .map((norm) => {
        const aliases = [toDisplayText(norm.meta.abbr ?? ''), toDisplayText(norm.meta.shortTitle ?? '')]
          .map((value) => value.trim())
          .filter(Boolean);
        const validFrom = getApplicableVersion(norm)?.validFrom;
        return {
          typeLabel: 'Recht',
          title: toDisplayText(norm.meta.title),
          ...(aliases.length > 0 ? { aliases: [...new Set(aliases)] } : {}),
          // Abgeleitete Formeln bleiben unveröffentlicht; die Suche zeigt dann keinen Anrisstext.
          description: toDisplayText(getPublicNormSummary(norm.meta) ?? ''),
          url: getNormPath(norm.meta.slug),
          text: joinText([
            toDisplayText(norm.meta.responsibleMinistry ?? norm.meta.ministry),
            norm.meta.subjects.map(toDisplayText),
            norm.meta.keywords.map(toDisplayText),
          ]),
          ...(validFrom ? { date: validFrom } : {}),
        };
      }),
    ...publications.map((publication) => ({
      typeLabel: 'Verkündung',
      title: toDisplayText(publication.title),
      aliases: publicationSearchNames(topics, publication.slug),
      description: `${publication.publication} ${publication.year} Nr. ${publication.issue}`,
      url: getPublicationPath(publication.slug),
      text: joinText([publication.publication, publication.place, publication.publisher,
        publication.entries.map(publicationEntryText)]),
      date: publication.date,
    })),
  ];

  return entries.sort((left, right) => left.title.localeCompare(right.title, 'de'));
}

function toPath(url: string): string {
  return url.startsWith('http') ? new URL(url).pathname : url;
}

function getNormPath(slug: string): string {
  return toPath(getNormUrl(slug));
}

function getPublicationPath(slug: string): string {
  return toPath(getPublicationUrl(slug));
}

export async function buildLawSearchPayload(): Promise<LawSearchPayload> {
  return {
    generatedAt: new Date().toISOString(),
    origin: siteUrls.law,
    entries: await buildLawSearchEntries(),
  };
}
