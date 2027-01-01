import { housingUrl } from './mieterschutz.ts';
import { siteConfig } from '@ostrecht/shared/config/site.ts';
import { getBudgetPageUrl, getBudgetUrl, getEducationAndSchoolUrl, getFreestatePageUrl, getKreisreformUrl, getPressUrl, getSiteUrl, getTopicsUrl } from '@ostrecht/shared/lib/portal/routes.ts';

type Area = (typeof siteConfig.mainNavigation)[number]['pathKey'];
interface Link { label: string; href: string }

const children = {
  freestate: [
    { label: 'Regionen, Bevölkerung und Sprachen', href: getFreestatePageUrl('land-und-leute') },
    { label: 'Bezirke und Kreise', href: getFreestatePageUrl('bezirke') },
    { label: 'Kreis und Bezirk finden', href: `${getKreisreformUrl()}#bezirk-suche` },
    { label: 'Staatsaufbau und Verfassung', href: getFreestatePageUrl('staatsaufbau') },
    { label: 'Geschichte', href: getFreestatePageUrl('geschichte') },
    { label: 'Landesfarben und Hoheitszeichen', href: getFreestatePageUrl('landesfarben-und-hoheitszeichen') },
  ],
  government: [
    { label: 'Staatspräsident', href: getSiteUrl('ministerPresident') },
    { label: 'Behörde finden', href: getSiteUrl('cabinet') },
    { label: 'Wer leitet welches Ressort?', href: `${getSiteUrl('government')}#wer` },
    { label: 'Mitglieder im Porträt', href: getSiteUrl('governmentMembers') },
    { label: 'Öffentliche Beteiligungen', href: getSiteUrl('holdings') },
    { label: 'Frühere Staatsregierungen', href: getSiteUrl('previousCabinets') },
  ],
  topics: [
    { label: 'Fachgebiete', href: `${getTopicsUrl()}#alle-themen` },
    { label: 'Aktuelle Vorhaben', href: `${getTopicsUrl()}#aktuell` },
    { label: 'Bildung und Schule', href: getEducationAndSchoolUrl() },
    { label: 'Häufige Fragen zu Reformen', href: `${getTopicsUrl()}#schwerpunkte` },
    { label: 'Politische Grundlagen', href: `${getTopicsUrl()}#grundlagen` },
    { label: 'Kreis und Bezirk finden', href: `${getKreisreformUrl()}#bezirk-suche` },
    { label: 'Recht und Gesetzgebung', href: getSiteUrl('lawBridge') },
  ],
  budget: [
    { label: 'Haushaltsperioden und Einzelpläne', href: `${getBudgetUrl()}#perioden` },
    { label: 'Einnahmen und Ausgaben', href: `${getBudgetUrl()}#kennzahlen` },
    { label: 'Jahresvergleich', href: `${getBudgetUrl()}#eckwerte-titel` },
    { label: 'Sondervermögen', href: getBudgetPageUrl('sondervermoegen') },
    { label: 'Finanzdaten und Downloads', href: `${getBudgetUrl()}#bereiche` },
  ],
  press: [
    { label: 'Pressemitteilungen', href: getSiteUrl('pressReleases') },
    { label: 'Reden & Erklärungen', href: getSiteUrl('pressSpeeches') },
    { label: 'Termine', href: getSiteUrl('pressDates') },
    { label: 'Pressekontakt', href: `${getPressUrl()}#presse-service` },
    { label: 'Pressemitteilungen abonnieren', href: `${getPressUrl()}rss.xml` },
  ],
  service: [
    { label: 'Kontakt', href: getSiteUrl('contact') },
    { label: 'Behörde finden', href: getSiteUrl('cabinet') },
    { label: 'Mieterschutz prüfen', href: housingUrl },
    { label: 'Offene Stellen', href: getSiteUrl('career') },
    { label: 'Publikationen', href: getSiteUrl('publications') },
    { label: 'Häufige Fragen', href: getSiteUrl('faq') },
    { label: 'Barrierefreiheit', href: getSiteUrl('accessibility') },
  ],
} satisfies Record<Area, Link[]>;

export const portalAreas = siteConfig.mainNavigation.map(({ label, pathKey }) => ({
  label, href: getSiteUrl(pathKey), children: children[pathKey],
}));

export function activePortalArea(pathname: string) {
  // Übergreifende Wege wie das Regierungsprogramm behalten ihre eingeführten Adressen.
  if ([getSiteUrl('coalition'), getSiteUrl('actionPlan')].includes(pathname)) return portalAreas.find((area) => area.href === getTopicsUrl());
  return portalAreas.find((area) => area.children.some(({ href }) =>
    !href.includes('#') && pathname.startsWith(href)))
    ?? (pathname.startsWith(getKreisreformUrl()) ? portalAreas.find((area) => area.href === getSiteUrl('freestate'))
      : portalAreas.find((area) => pathname.startsWith(area.href)));
}
