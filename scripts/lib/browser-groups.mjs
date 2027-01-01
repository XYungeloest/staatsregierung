// Je Fachgruppe genau eine gleichnamige Spec. Geteilte Komponenten können
// mehrere Gruppen betreffen. Die Anwendung kommt aus der bestehenden Wirkungsanalyse.
export const browserGroups = {
  portal: { site: 'portal', paths: /\/(?:presse|karriere|kontakt|termine|organisation|regierung|ressorts|recht)\/|staatsregierung\/(?!beteiligungen)|legacy-routes|consent|portal-modules|career|press|home\.css|government|ministry|joboffer|eventcard|search-text\.ts$|\/(?:RessortHaushalt|Photo)\.astro$/iu },
  portalsuche: { site: 'portal', paths: /portal-search|\/search[-.]|\/suche[./]|route-inventory|themenfragen/iu },
  kreisreform: { site: 'portal', paths: /kreisreform|topography|datapagination/iu },
  haushalt: { site: 'portal', paths: /haushalt|budget|portal-modules/iu },
  beteiligungen: { site: 'portal', paths: /holding|beteiligung|datapagination/iu },
  mieterschutz: { site: 'portal', paths: /mieterschutz|line-marker|topography/iu },
  dossiers: { site: 'portal', paths: /\/themen\/|dossier|line-marker|sectionnavigation|funding|solidarity|topic|portal-modules|faqaccordion|projecttimeline/iu },
  rechtssuche: { site: 'law', paths: /search|suche|autocomplete/iu },
  norm: { site: 'law', paths: /\/norm\/|norm(?:-page|\.css|aside|body|head|outline|minihead|timeline)|\/shell\.ts|consent/iu },
  werkzeuge: { site: 'law', paths: /\/norm\/|norm(?:-page|\.css|aside|body|head|facts)|unit-hints|\/shell\.ts|copy/iu },
  fassungen: { site: 'law', paths: /\/norm\/|norm(?:-page|\.css|body|outline|head|facts|timeline|section|relation|legalrelation)|version|vergleich|history|fassung|diff/iu },
  verzeichnisse: { site: 'law', paths: /verzeichnis|register|a-z|directory|foerder|NormFundingLink/iu },
  veroeffentlichungen: { site: 'law', paths: /verkuendung|publication|aenderungsdienst|change-service|sitemap|rss|history/iu },
};

export const groupNames = Object.keys(browserGroups);

export function groupForSpec(path) {
  return groupNames.find((name) => path === `tests/details/${name}.spec.ts`);
}

export function groupsForPath(path, sites) {
  const spec = groupForSpec(path);
  if (spec) return [spec];
  // Rein dekorativ, Kern und Layout genügen. Die gemeinsame Zählkomponente
  // wird nur für die Zahl der Einzelpläne eingeschaltet.
  if (path === 'apps/portal/src/components/portal/CardLight.astro') return [];
  if (path === 'packages/shared/src/components/portal/CountUp.astro') return ['haushalt'];
  return sites.flatMap((site) => {
    const available = groupNames.filter((name) => browserGroups[name].site === site);
    // Unbekannte oder entfernte Specs sowie gemeinsame Testhelfer breit prüfen.
    if (path.startsWith('tests/')) return available;
    const matches = available.filter((name) => browserGroups[name].paths.test(path));
    return matches.length ? matches : available;
  });
}
