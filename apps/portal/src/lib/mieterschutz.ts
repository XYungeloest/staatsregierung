import indexation from '../../../../content/normen/ostdeutsche-indexmieten-und-kuendigungsschutzverordnung/versions/2027-03-01.json' with { type: 'json' };
import issue from '../../../../content/verkuendungen/ogvbl-2027-8.json' with { type: 'json' };
import { getServiceUrl } from '@ostrecht/shared/lib/portal/routes.ts';

export const housingUrl = getServiceUrl() + 'mieterschutz/';
export const housingChange = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(indexation.validFrom));
export const housingTitle = 'Mieterschutz vor Ort';
export const housingSummary = 'Mietregeln nach Gemeinde und Zeitraum prüfen. Bei Verdacht auf einen Verstoß erfahren Sie, welche Behörde zuständig ist.';

// Die Nummer des Orts in der Begründung ist das Sprungziel in allen drei Gemeindeanlagen.
// Die Frist ergibt sich aus dem Verweis in § 2 auf die Gruppen des § 1.
const groups = indexation.body.find((part) => part.label === '§ 1')!.children!
  .filter((entry) => entry.type === 'item')
  .flatMap((entry) => entry.text!.replace(/[.,]$/, '').split(/, | und /u)
    .map((name) => ({ name, extended: 'label' in entry && entry.label === '1.' })));
const reasons = issue.entries[0].reasons.filter((part) => part.role === 'c');
export const municipalities = groups.map(({ name, extended }, i) => {
  const part = reasons[i];
  if (!part?.id || part.text !== `${i + 1}. ${name}`) throw new Error(`Gemeindeanlage und Gebiet weichen bei ${name} voneinander ab.`);
  return { name, id: part.id, years: extended ? 15 : 10 };
});

export const instruments = [
  ['beginn', 'Mietbeginn · § 556d BGB'],
  ['index', 'Indexmiete · § 557b BGB'],
  ['kappung', 'Kappungsgrenze · § 558 BGB'],
  ['stopp', 'Mietenstopp · § 558f BGB'],
  ['kuendigung', 'Kündigung nach Umwandlung · § 577a BGB'],
  ['erhaltung', 'Soziale Erhaltungsgebiete · § 172 BauGB'],
  ['bauland', 'Bauland · § 201a BauGB'],
  ['eigentum', 'Wohnungseigentum · § 250 BauGB'],
] as const;
