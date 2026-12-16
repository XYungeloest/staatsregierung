import source from '../../../../../content/kampagnen/fresswuerfel.json' with { type: 'json' };

// Der Maskottchenwettbewerb ist abgeschlossen; die Seite zeigt nur noch das veröffentlichte Ergebnis.
// Löschfrist und Datenschutzkontakt gelten für die gespeicherten Einreichungen bis zu ihrer Löschung.
export const campaignPath = '/themen/fresswuerfel-maskottchen/';
export interface CampaignResult {
  title: string;
  description: string;
  publishedOn: string;
  explanation?: string;
  image?: { src: string; alt: string; width: number; height: number };
}
export interface Campaign {
  privacyContact: string;
  retentionDays: number;
  result: CampaignResult;
}
export function validateCampaign(value: unknown): Campaign {
  const c = value as Campaign;
  if (!c || Object.keys(c).some(k => !['privacyContact', 'retentionDays', 'result'].includes(k))) throw new Error('Ungültige Kampagnenangaben');
  if (!Number.isInteger(c.retentionDays) || c.retentionDays < 1 || c.retentionDays > 730) throw new Error('Ungültige Löschfrist');
  if (typeof c.privacyContact !== 'string' || !c.privacyContact.trim()) throw new Error('Datenschutzkontakt fehlt');
  const result = c.result;
  if (!result?.title || !result.description || Object.keys(result).some(k => !['title', 'description', 'publishedOn', 'explanation', 'image'].includes(k))) throw new Error('Ungültiges Ergebnis');
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(result.publishedOn ?? '') || new Date(result.publishedOn).toJSON()?.slice(0, 10) !== result.publishedOn) {
    throw new Error('Ungültiges Veröffentlichungsdatum des Ergebnisses');
  }
  const image = result.image;
  if (image && (!/^\/images\/fresswuerfel\/[a-z0-9-]+\.webp$/.test(image.src) || !image.alt?.trim()
    || !Number.isInteger(image.width) || image.width <= 0 || !Number.isInteger(image.height) || image.height <= 0)) {
    throw new Error('Ungültiges Ergebnisbild');
  }
  return c;
}
export const campaign = validateCampaign(source);
export function campaignSummary(c: Campaign) {
  return { title: `${c.result.title} – das Fresswürfel-Maskottchen`, description: c.result.description };
}
