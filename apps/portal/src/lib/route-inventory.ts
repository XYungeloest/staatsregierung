import { housingUrl, housingTitle, housingSummary, housingChange, municipalities } from './mieterschutz.ts';
import { creditsUrl } from './photos.ts';
import { report, reportUrl } from './verfassungsschutzbericht.ts';
import { jobStatus, PORTAL_REFERENCE_DATE } from '@ostrecht/shared/lib/portal/dates.ts';
import { campaign, campaignPath, campaignSummary } from './fresswuerfel/config.ts';
import { siteConfig, type PortalSectionKey } from '@ostrecht/shared/config/site.ts';
import {
  loadBudgetPages,
  loadCabinetArchiveDetailSlugs,
  loadCabinetArchives,
  loadEvents,
  loadFreestatePages,
  loadGovernmentMembers,
  loadCareerStories,
  loadJobOffers,
  loadMinistries,
  loadPressReleases,
  loadSpeeches,
  loadTopics,
} from '@ostrecht/shared/lib/portal/content.ts';
import {
  getAccessibilityUrl,
  getActionPlanUrl,
  getCabinetUrl,
  getCareerStoryUrl,
  getCareerUrl,
  getContactUrl,
  getCoalitionUrl,
  getEasyLanguageUrl,
  getEducationAndSchoolUrl,
  getEventIndexUrl,
  getEventUrl,
  getFaqUrl,
  getFreestatePageUrl,
  getFreestateUrl,
  getGovernmentMemberUrl,
  getGovernmentMembersUrl,
  getGovernmentUrl,
  getHoldingsUrl,
  getHomeUrl,
  getImprintUrl,
  getJobUrl,
  getKreisreformUrl,
  getLawBridgeUrl,
  getMinisterPresidentUrl,
  getMinistryUrl,
  getPortalSearchUrl,
  getPressReleaseIndexUrl,
  getPressReleaseUrl,
  getPressUrl,
  getPreviousCabinetsUrl,
  getPrivacyUrl,
  getPublicationsUrl,
  getServiceOverviewUrl,
  getServiceUrl,
  getSchoolSystemUrl,
  getSignLanguageUrl,
  getSpeechIndexUrl,
  getSpeechUrl,
  getTopicUrl,
  getTopicsUrl,
} from '@ostrecht/shared/lib/portal/routes.ts';
import { budgetPlans } from './haushalt/legacy-2025-2026.ts';
import { buildHaushaltRoutes } from './haushalt/inventory.ts';

/**
 * Ein Eintrag des Portalinventars.
 *
 * `overview` steuert die Serviceübersicht, `sitemap` die `sitemap.xml`, `search` den Suchindex.
 * Werkzeugseiten (Suche, Fehlerseiten, Datenendpunkte) stehen nicht im Inventar; alles andere
 * steht genau einmal darin.
 */
export interface PortalRoute {
  path: string;
  title: string;
  section: PortalSectionKey;
  description: string;
  /** Einstieg eines Bereichs: steht in der Übersicht an erster Stelle seiner Gruppe. */
  landing?: boolean;
  overview: boolean;
  sitemap: boolean;
  search: boolean;
  lastmod?: string;
  /** Zusätzliche Suchwörter der statischen Seiten (Volltext liefern die Inhaltsquellen). */
  searchText?: string;
}

type StaticRoute = Omit<PortalRoute, 'overview' | 'sitemap' | 'search'> &
  Partial<Pick<PortalRoute, 'overview' | 'sitemap' | 'search'>>;

/**
 * Statische Seiten des Staatsportals mit ihrer Bereichszuordnung. Diese Liste ist die einzige
 * Stelle, an der eine Portalseite „existiert“: `sitemap.xml`, die Serviceübersicht und der
 * Suchindex lesen sie, statt je eigene Listen zu führen (Befund H1 der Designprüfung).
 */
function staticRoutes(): StaticRoute[] {
  return [
    { path: campaignPath, ...campaignSummary(campaign), section: 'topics', searchText: 'Fresswürfel Maskottchen Wettbewerb HO Handelsorganisation Ost Ideen Kostüm' },
    {
      path: getHomeUrl(),
      title: 'Startseite',
      section: 'home',
      landing: true,
      description: 'Einstieg in das Staatsportal mit Suche, Portalwegen und aktuellem Regierungshandeln.',
      searchText: 'Startseite Portal Einstieg Übersicht Freistaat Ostdeutschland Staatsrat',
      overview: false,
    },

    {
      path: getFreestateUrl(),
      title: 'Land & Leute',
      section: 'freestate',
      landing: true,
      description: 'Staatsaufbau, Bezirke, Hoheitszeichen, Verfassung und Geschichte des Freistaates.',
      searchText: 'Freistaat Ostdeutschland Staatsaufbau Bezirke Hoheitszeichen Verfassung Staatsziele Geschichte Hauptstadt Land und Leute',
    },

    {
      path: getGovernmentUrl(),
      title: 'Staatsrat & Behörden',
      section: 'government',
      landing: true,
      description: 'Wer im Staatsrat entscheidet, welche Fachbehörden zu den Geschäftsbereichen gehören und was Staatssekretär:innen tun.',
      searchText: 'Staatsrat Staatsregierung Regierung Exekutive Staatspräsident Kabinett Geschäftsbereiche Regierungshandeln',
    },
    {
      path: getGovernmentMembersUrl(),
      title: 'Mitglieder des Staatsrates',
      section: 'government',
      description: 'Alle Mitglieder des Staatsrates mit Amt, Geschäftsbereich und Zuständigkeit.',
      searchText: 'Mitglieder Staatsrat Staatsräte Ämter Zuständigkeit Ressort Personen',
    },
    {
      path: getMinisterPresidentUrl(),
      title: 'Staatspräsident',
      section: 'government',
      description: 'Amt, Aufgaben und Richtlinienkompetenz des Staatspräsidenten.',
      searchText: 'Staatspräsident Regierungschef Richtlinien der Regierungspolitik Vorsitz Staatsrat',
    },
    {
      path: getCabinetUrl(),
      title: 'Behörde finden',
      section: 'government',
      description: 'Zuständigkeiten und Kontakt der zehn Staatssekretariate und des Büros des Staatspräsidenten.',
      searchText: 'Kabinett Staatssekretariate Ressorts Geschäftsbereiche Leitung Aufgaben Staatsrat',
    },
    {
      path: getHoldingsUrl(),
      title: 'Beteiligungsnavigator',
      section: 'government',
      description: 'Unmittelbare und mittelbare Beteiligungen des Freistaates mit Anteilen und Stand.',
      searchText: 'Beteiligungen Beteiligungsnavigator Unternehmen Anteile Gemeineigentum Sondervermögen Träger',
    },
    {
      path: getCoalitionUrl(),
      title: 'Koalition',
      section: 'topics',
      description: 'Grundlagen und Vorhaben der tragenden Koalition.',
      searchText: 'Koalition Koalitionsvertrag Regierungsbündnis Fraktionen Vorhaben',
    },
    {
      path: getActionPlanUrl(),
      title: '15-Punkte-Plan II',
      section: 'topics',
      description: 'Umsetzungsstand der fünfzehn Vorhaben des Regierungsprogramms.',
      searchText: '15-Punkte-Plan Regierungsprogramm Vorhaben Umsetzung Fortschritt Maßnahmen',
    },
    {
      path: getPreviousCabinetsUrl(),
      title: 'Frühere Staatsregierungen',
      section: 'government',
      description: 'Übersicht der früheren Kabinette des Freistaates.',
      searchText: 'Frühere Kabinette Regierungsarchiv Honecker historische Regierungen',
    },

    {
      path: getTopicsUrl(),
      title: 'Themen und Reformvorhaben',
      section: 'topics',
      landing: true,
      description: 'Alle Vorhaben des Freistaates nach Fachgebiet, mit Status, Zuständigkeit und Rechtsgrundlagen.',
      searchText: 'Themen Projekte Vorhaben Reformen Politikfelder Umsetzungsstand Zuständigkeit',
    },
    {
      path: getEducationAndSchoolUrl(),
      title: 'Bildung und Schule',
      section: 'topics',
      description: 'Von der POS zum Abitur, Schulessen, Klassenfahrten und Ansprechstellen für Familien.',
      searchText: 'Bildung Schule Schulsystem Schularten Bildungswege Abschlüsse zuständige Stelle Volksbildung Wissenschaft',
    },
    {
      path: getSchoolSystemUrl(),
      title: 'Schulsystem des Ostdeutschen Freistaates',
      section: 'topics',
      description:
        'POS von Klasse 1 bis 10, EOS in den Jahrgangsstufen 11 und 12 sowie berufliche und zweite Bildungswege.',
      searchText:
        'Schule Schulsystem Bildung Polytechnische Oberschule POS Erweiterte Oberschule EOS Primarstufe Sekundarstufe Förderschule Berufsschule Berufsfachschule Fachoberschule Berufliches Gymnasium Fachschule Hochschulreife Berufsausbildung Zweiter Bildungsweg Abendoberschule Abendgymnasium Kolleg Studienqualifizierung Fachhochschulreife Realschulabschluss Hauptschulabschluss Ethik Religion Weltanschauung Produktives Lernen Bildungsreform',
    },

    {
      path: getKreisreformUrl(),
      title: 'Kreis- und Bezirksreform 2026',
      section: 'freestate',
      landing: true,
      description: 'Gemeinden, Kreise und Bezirke in der neuen Verwaltungsgliederung suchen und vergleichen.',
      searchText:
        'Kreisreform Gebietsreform Bezirksreform Gemeinde suchen neuer Kreis neuer Bezirk Kreis- und Bezirksneuordnung Verwaltungsgliederung Gesetzgebungsverfahren 2026',
    },

    {
      path: getPressUrl(),
      title: 'Presse & Aktuelles',
      section: 'press',
      landing: true,
      description: 'Pressemitteilungen, Reden und Termine des Staatsrates.',
      searchText: 'Presse Aktuelles Pressemitteilungen Reden Erklärungen Termine Pressestelle',
    },
    {
      path: getPressReleaseIndexUrl(),
      title: 'Pressemitteilungen',
      section: 'press',
      description: 'Alle Pressemitteilungen des Staatsrates nach Datum.',
      searchText: 'Pressemitteilungen Mitteilungen Presseinformationen Meldungen',
    },
    {
      path: getSpeechIndexUrl(),
      title: 'Reden & Erklärungen',
      section: 'press',
      description: 'Regierungserklärungen und Reden in der Volkskammer.',
      searchText: 'Reden Erklärungen Regierungserklärung Volkskammer Plenum Rednerin Redner',
    },
    {
      path: getEventIndexUrl(),
      title: 'Termine',
      section: 'press',
      description: 'Anstehende und vergangene Termine des Staatsrates.',
      searchText: 'Termine Kalender Sitzungen Veranstaltungen Pressekonferenz',
    },

    {
      path: getLawBridgeUrl(),
      title: 'Recht und Gesetzgebung',
      section: 'law',
      landing: true,
      description: 'Vorschriften, Verfassung und Verkündungen in OstRecht finden und Fassungen vergleichen.',
      searchText: 'Recht Gesetze Verordnungen Verwaltungsvorschriften Rechtsportal OstRecht Verkündungen Sachgebiete Rechtsvorschriften Gesetzgebung',
    },

    {
      path: getServiceUrl(),
      title: 'Service',
      section: 'service',
      landing: true,
      description: 'Kontakt, Karriere, Hilfe und barrierearme Zugänge des Staatsportals.',
      searchText: 'Service Kontakt Karriere Hilfe FAQ Barrierefreiheit Leichte Sprache Gebärdensprache',
    },
    {
      path: getServiceOverviewUrl(),
      title: 'Seitenübersicht',
      section: 'service',
      description: 'Alle Seiten des Staatsportals nach Bereichen geordnet.',
      searchText: 'Übersicht Seitenübersicht Sitemap alle Seiten Inhaltsverzeichnis',
    },
    {
      path: getCareerUrl(),
      title: 'Karriere',
      section: 'service',
      description: 'Stellenangebote, Bewerbungsfristen und Einblicke in die Arbeit im öffentlichen Dienst.',
      searchText: 'Karriere Stellen Stellenangebote Bewerbung Ausbildung öffentlicher Dienst Arbeitgeber',
    },
    {
      path: creditsUrl(),
      title: 'Bildnachweise',
      section: 'service',
      description: 'Quellen und Lizenzen der Fotografien aus Wikimedia Commons.',
    },
    {
      path: getContactUrl(),
      title: 'Kontakt',
      section: 'service',
      description: 'Bürgertelefon, Pressestelle und Wegweiser zur zuständigen Behörde.',
      searchText: `Kontakt Anschrift Telefon E-Mail Bürgertelefon Behördennummer ${siteConfig.contact.authorityNumber.number} Zuständigkeit`,
    },
    {
      path: getFaqUrl(),
      title: 'FAQ',
      section: 'service',
      description: 'Häufige Fragen zur Nutzung des Staatsportals und des Rechtsportals.',
      searchText: 'FAQ häufige Fragen Antworten Hilfe Nutzung',
    },
    {
      path: getPublicationsUrl(),
      title: 'Publikationen und Downloads',
      section: 'service',
      description: 'Verkündungen, Presseformate und zentrale Downloadangebote.',
      searchText: 'Publikationen Downloads Verkündungen Presse RSS Kalender Broschüren',
    },
    {
      path: '/service/jahresbeginn-2027/', title: 'Das ändert sich zum Jahresbeginn 2027', section: 'service',
      description: 'Kulturpass, Austausch, Beratung, öffentlicher Dienst und Mieterschutz mit den wichtigsten Terminen.',
      lastmod: '2027-01-01',
    },
    {
      path: housingUrl, title: housingTitle, description: housingSummary, section: 'service',
      searchText: ['Mietpreisbremse Mietenstopp Kappungsgrenze Indexmiete Sperrfrist Erhaltungssatzung Wohnraumversorgung Wohnung',
        housingChange, ...municipalities.map(({ name }) => name)].join(' '),
      lastmod: '2027-01-01',
    },
    {
      path: reportUrl,
      title: report.title,
      section: 'service',
      description: report.description,
      lastmod: report.date,
    },
    {
      path: getEasyLanguageUrl(),
      title: 'Leichte Sprache',
      section: 'service',
      description: 'Kurze Orientierung zu den wichtigsten Portalbereichen in Leichter Sprache.',
      searchText: 'Leichte Sprache einfache Sprache Orientierung Staatsrat Themen Recht Kontakt',
    },
    {
      path: getSignLanguageUrl(),
      title: 'Hinweis zu Gebärdensprache',
      section: 'service',
      description: 'Informationen zum derzeitigen Angebot in Gebärdensprache und zu alternativen Zugängen.',
      searchText: 'Gebärdensprache Video Gebärdenvideo Barrierefreiheit Kontakt',
    },
    {
      path: getAccessibilityUrl(),
      title: 'Barrierefreiheit',
      section: 'service',
      description: 'Stand der Barrierefreiheit, bekannte Einschränkungen und Feedbackweg.',
      searchText: 'Barrierefreiheit Erklärung Zugänglichkeit Feedback Schlichtung Einschränkungen',
    },
    {
      path: getImprintUrl(),
      title: 'Impressum',
      section: 'service',
      description: 'Verantwortlichkeiten und Angaben zum Staatsportal.',
      searchText: 'Impressum Anbieter Verantwortlich Herausgeber Angaben',
    },
    {
      path: getPrivacyUrl(),
      title: 'Datenschutz',
      section: 'service',
      description: 'Datenschutzhinweise zur Webanalyse und zu den Kontaktwegen.',
      searchText: 'Datenschutz Datenschutzerklärung Webanalyse Einwilligung Rechte der betroffenen Personen',
    },
  ];
}

/**
 * Vollständiges Inventar der öffentlichen Portalseiten: statische Einstiege und die aus den
 * Inhaltsquellen abgeleiteten Detailseiten. Sortiert nach Bereich und Adresse.
 */
export async function buildPortalRouteInventory(): Promise<PortalRoute[]> {
  const [
    members,
    ministries,
    topics,
    pressReleases,
    speeches,
    events,
    budgetPages,
    freestatePages,
    careerStories,
    jobOffers,
    cabinetArchives,
    cabinetArchiveDetailSlugs,
  ] = await Promise.all([
    loadGovernmentMembers(),
    loadMinistries(),
    loadTopics(),
    loadPressReleases(),
    loadSpeeches(),
    loadEvents(),
    loadBudgetPages(),
    loadFreestatePages(),
    loadCareerStories(),
    loadJobOffers(),
    loadCabinetArchives(),
    loadCabinetArchiveDetailSlugs(),
  ]);

  const dynamic: StaticRoute[] = [
    ...freestatePages.map((page) => ({
      path: getFreestatePageUrl(page.slug),
      title: page.title,
      section: 'freestate' as const,
      description: page.body[0] ?? '',
      overview: false,
    })),
    ...members.map((member) => ({
      path: getGovernmentMemberUrl(member.slug),
      title: member.name,
      section: 'government' as const,
      description:
        member.currentOffices.length > 0
          ? member.currentOffices.map((office) => office.title).join('; ')
          : member.amt,
      overview: false,
    })),
    // Archivstände mit Mitgliederverzeichnis: dieselbe Quelle wie Übersicht und Detailseite.
    ...cabinetArchives
      .filter((archive) => cabinetArchiveDetailSlugs.has(archive.slug))
      .map((archive) => ({
        path: `${getPreviousCabinetsUrl()}${archive.slug}/`,
        title: archive.cabinetName,
        section: 'government' as const,
        description: archive.summary,
        searchText: `${archive.cabinetName} Regierungsarchiv frühere Ressorts ${archive.coalition} ${archive.headOfGovernment}`,
        overview: false,
      })),
    ...ministries.map((ministry) => ({
      path: getMinistryUrl(ministry.slug),
      title: ministry.name,
      section: 'government' as const,
      description: ministry.teaser,
      overview: false,
    })),
    ...topics.map((topic) => ({
      path: getTopicUrl(topic.slug),
      title: topic.title,
      section: 'topics' as const,
      description: topic.teaser,
      overview: false,
      lastmod: topic.updatedAt,
    })),
    // Haushaltsbereich: periodenübergreifende Seiten und alle sichtbaren Haushaltsperioden
    // (Sichtbarkeit und Vorschau steuert lib/haushalt/perioden.ts).
    ...buildHaushaltRoutes({ budgetPages, legacyPlans: budgetPlans }),
    ...pressReleases.map((entry) => ({
      path: getPressReleaseUrl(entry.slug),
      title: entry.title,
      section: 'press' as const,
      description: entry.teaser,
      overview: false,
      lastmod: entry.date,
    })),
    ...speeches.map((entry) => ({
      path: getSpeechUrl(entry.slug),
      title: entry.title,
      section: 'press' as const,
      description: entry.teaser,
      overview: false,
      lastmod: entry.date,
    })),
    ...events.map((entry) => ({
      path: getEventUrl(entry.slug),
      title: entry.title,
      section: 'press' as const,
      description: entry.teaser,
      overview: false,
      lastmod: entry.date <= PORTAL_REFERENCE_DATE ? entry.date : undefined,
    })),
    ...careerStories.map((entry) => ({
      path: getCareerStoryUrl(entry.slug),
      title: entry.title,
      section: 'service' as const,
      description: entry.body[0],
      searchText: entry.body.join(' '),
      overview: false,
    })),
    ...jobOffers.map((entry) => ({
      path: getJobUrl(entry.slug),
      title: entry.title,
      section: 'service' as const,
      description: entry.teaser,
      overview: false,
      lastmod: entry.datePosted,
      ...(jobStatus(entry) === 'expired' && { description: `Bewerbungsfrist abgelaufen. ${entry.teaser}` }),
    })),
  ];

  const order = new Map(siteConfig.sections.map((section, index) => [section.key, index]));
  const routes = [...staticRoutes(), ...dynamic].map((route): PortalRoute => ({
    overview: true,
    sitemap: true,
    search: true,
    ...route,
  }));

  return routes.sort(
    (left, right) =>
      (order.get(left.section) ?? 0) - (order.get(right.section) ?? 0) ||
      Number(Boolean(right.landing)) - Number(Boolean(left.landing)) ||
      left.path.localeCompare(right.path, 'de'),
  );
}

/** Inventar nach Bereichen gruppiert, in der Reihenfolge der Bereichsliste. */
export function groupRoutesBySection(routes: PortalRoute[]): Array<{
  key: PortalSectionKey;
  label: string;
  path: string;
  description: string;
  routes: PortalRoute[];
}> {
  return siteConfig.sections
    .map((section) => ({
      key: section.key,
      label: section.label,
      path: section.path,
      description: section.description,
      routes: routes.filter((route) => route.section === section.key),
    }))
    .filter((group) => group.routes.length > 0);
}

/** Werkzeugseiten ohne Inhaltscharakter; sie stehen bewusst in keiner Übersicht. */
export const PORTAL_UTILITY_PATHS = [getPortalSearchUrl(), '/404/', '/500/'] as const;
