export function normalizeSearchValue(value: string): string {
  return value
    .toLocaleLowerCase('de-DE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/ß/gu, 'ss');
}

export function pressCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'Mitteilung' : 'Mitteilungen'} sichtbar`;
}

// Nur der Dateiname des geprüften Originals belegt eine PM-Kennung.
export function pressIdentifiers(pdf?: string): string[] {
  const match = pdf?.match(/^\/assets\/presse\/(PM-\d{8}-(\d+))\.pdf$/u);
  return match ? [match[1], 'PM ' + match[2]] : [];
}

export function pressIdentifierQuery(value: string) {
  const query = normalizeSearchValue(value).trim().replace(/\s+/gu, ' ');
  return /^pm(?:-\d{8}-| )\d+$/u.test(query) ? query : undefined;
}
