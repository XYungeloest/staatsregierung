import { validPressCredit, type PressCredit } from '@ostrecht/shared/lib/portal/photo-credits.ts';
import photos from '../../../../content/portal/fotos.json' with { type: 'json' };
import { resolvePortalPath } from '@ostrecht/shared/lib/portal/routes.ts';
import { campaign } from './fresswuerfel/config.ts';

export const creditsUrl = () => resolvePortalPath('/service/bildnachweise/');
export const creditId = (src: string) => src.split('/').pop()!.split('.')[0];
export const photoCredits = Object.entries(photos).map(([src, item]): [string, PressCredit] => {
  if (!validPressCredit(src, item)) throw new Error('Ungültiger Bildnachweis für ' + src);
  return [src, item];
});
const images = new Map(photoCredits);
export function imageInfo(src: string) {
  const item = images.get(src);
  if (!item) throw new Error('Kein Bildnachweis für ' + src);
  return item;
}

export function photoInfo(src: string) {
  const item = imageInfo(src);
  if (item.kind === 'illustration') throw new Error('Foto erforderlich für ' + src);
  return item;
}

export function preview(src: string, alt: string) {
  const result = campaign.result.image;
  const { width, height } = result?.src === src ? result : imageInfo(src);
  return { url: resolvePortalPath(src), alt, width, height };
}
