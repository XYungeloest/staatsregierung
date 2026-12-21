import concerns from '../../../../content/portal/behoerden.json' with { type: 'json' };
import { resolvePortalPath } from '@ostrecht/shared/lib/portal/routes.ts';
import { loadCurrentGovernment, loadCurrentGovernmentMembers, loadOrganizationData } from '@ostrecht/shared/lib/portal/content.ts';
import { isActiveInterval } from '@ostrecht/shared/lib/portal/organization.ts';
import { PORTAL_REFERENCE_DATE } from '@ostrecht/shared/lib/portal/dates.ts';
import type { Ministerium } from '@ostrecht/shared/lib/portal/schema.ts';

export const isOffice = (ministry: Ministerium) => ministry.slug === 'staatskanzlei';

/** Die Erklärung unter #wer liefert auch den Ausschnitt für die Portalsuche. */
export const councilRoles = {
  overview: 'Der Staatsrat ist die Regierung des Freistaates. „Staatsrat“ bezeichnet auch das Amt eines Mitglieds. Ein Staatssekretariat ist eine Fachbehörde.',
  deputies: 'Staatssekretär:innen unterstützen ein Mitglied des Staatsrates bei einzelnen Aufgaben. Das Amt allein verleiht weder die Leitung einer Behörde noch einen Sitz im Staatsrat.',
};

// Die Stellvertretung kann selbst eine Fachbehörde führen. Deshalb nach Person
// gruppieren und die Amtsbezeichnung nur einmal für den Geschäftsbereich lesen.
export async function governmentDirectory(ministries: Ministerium[]) {
  const [government, people, organization] = await Promise.all([
    loadCurrentGovernment(), loadCurrentGovernmentMembers(), loadOrganizationData(),
  ]);
  const active = organization.assignments.filter((a) =>
    a.governmentSlug === government.slug && isActiveInterval(a.validFrom, a.validTo, PORTAL_REFERENCE_DATE));
  const groups = government.memberPersonSlugs.map((slug) => {
    const leader = people.find((person) => person.slug === slug);
    if (!leader) throw new Error(`Aktives Mitglied fehlt: ${slug}`);
    const assignments = active.filter((a) => a.personSlug === slug && a.ministrySlug);
    const title = assignments.find((a) => a.officeSlug === 'staatsratsmitglied')?.title ?? leader.amt;
    const agencies = ministries.filter((m) => !isOffice(m) && assignments.some((a) => a.ministrySlug === m.slug));
    return { leader, title, area: title.replace(/^Staatsr(?:at|ätin) für /u, ''), agencies };
  });
  const assigned = groups.flatMap((group) => group.agencies);
  const office = ministries.find(isOffice);
  if (!office || new Set(assigned).size !== assigned.length || assigned.length + 1 !== ministries.length) {
    throw new Error('Das Büro und alle Staatssekretariate müssen eindeutig zugeordnet sein.');
  }
  return { groups, office };
}

export function agencyGuide(ministries: Ministerium[]) {
  const entries = Object.entries(concerns);
  if (entries.length !== ministries.length) throw new Error('Das Behördenverzeichnis ist unvollständig.');
  return entries.map(([slug, label]) => {
    const agency = ministries.find((m) => m.slug === slug);
    if (!agency || !label.trim()) throw new Error(`Ungültiger Behördeneintrag: ${slug}`);
    return { agency, label };
  });
}

/** Manuell formulierte Hinweise stehen zuerst. Unterschiedliche Fachabschnitte bleiben erhalten. */
export function uniqueAgencyLinks(links: Array<{ label: string; href: string }>) {
  const seen = new Set<string>();
  return links.map(({ label, href }) => ({ label, href: resolvePortalPath(href) })).filter(({ href }) => {
    if (seen.has(href)) return false;
    seen.add(href);
    return true;
  });
}
