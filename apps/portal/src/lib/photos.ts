import photos from '../../../../content/portal/fotos.json' with { type: 'json' };
import { resolvePortalPath } from '@ostrecht/shared/lib/portal/routes.ts';
import { campaign } from './fresswuerfel/config.ts';

export const creditsUrl = () => resolvePortalPath('/service/bildnachweise/');
export const creditId = (src: string) => src.split('/').pop()!.split('.')[0];
export const photoCredits = Object.entries(photos);
export function photoInfo(src: string) {
  const photo = photos[src as keyof typeof photos];
  if (!photo) throw new Error(`Kein Bildnachweis für ${src}`);
  return photo;
}

export function preview(src: string, alt: string) {
  const result = campaign.result.image;
  const { width, height } = result?.src === src ? result : photoInfo(src);
  return { url: resolvePortalPath(src), alt, width, height };
}
