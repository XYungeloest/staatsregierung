import katalog from '../../../../content/haushalt/2027-2028/verkuendung.json' with { type: 'json' };
import { getLawUrl } from './portal/routes.ts';
import { getPublicationUrl } from './norms/routes.ts';

export const haushaltsplan = katalog;
export const ausgabeUrl = getPublicationUrl(katalog.publication);
export const planUrl = ausgabeUrl + '#haushaltsplan';
export function dokumentLinks(id: string) {
  return {
    html: ausgabeUrl + id + '/',
    pdf: getLawUrl('/assets/recht/' + katalog.publication + '/' + id + '.pdf'),
  };
}
