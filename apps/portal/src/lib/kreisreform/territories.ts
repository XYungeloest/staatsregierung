import type { NeuerBezirkProperties, NeuerKreisProperties } from './types.ts';

interface Territories { kreise: NeuerKreisProperties[]; bezirke: NeuerBezirkProperties[] }
let pending: Promise<Territories> | undefined;

// Tabelle und Textsuche brauchen nur die Merkmale. Die Karte lädt ihre Flächen erst auf Wunsch.
export function territories(base: string) {
  return pending ??= fetch(base.replace(/\/?$/u, '/') + 'data/kreisreform/gebiete.json')
    .then(async response => {
      if (!response.ok) throw new Error('Gebietsdaten nicht erreichbar.');
      return await response.json() as Territories;
    }).catch(error => {
      pending = undefined;
      throw error;
    });
}
