interface ImageCredit {
  alt: string;
  source: string;
  width: number;
  height: number;
}

export type PressCredit = ImageCredit & (
  | { kind: 'illustration'; origin: string; usage: string; processing: string }
  | { kind?: 'photo'; author: string; date: string; license: string; licenseUrl: string }
);

export function validPressCredit(path: string, value: unknown): value is PressCredit {
  if (!/^\/images\/presse\/[a-z0-9-]+\.jpe?g$/u.test(path) || !value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  const https = (v: unknown) => typeof v === 'string' && URL.canParse(v) && new URL(v).protocol === 'https:';
  if (!filled(entry.alt) || ![entry.width, entry.height].every((v) => typeof v === 'number' && Number.isInteger(v) && v > 0)) return false;
  if (entry.kind === 'illustration') {
    return entry.source === path && [entry.origin, entry.usage, entry.processing].every(filled)
      && !['license', 'licenseUrl', 'author', 'date'].some((key) => key in entry);
  }
  return (entry.kind === undefined || entry.kind === 'photo')
    && [entry.author, entry.date, entry.license].every(filled) && https(entry.source) && https(entry.licenseUrl);
}
