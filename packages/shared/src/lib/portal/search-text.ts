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
