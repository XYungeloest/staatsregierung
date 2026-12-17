import { HaushaltError, parseIntegerField, sumBy } from './common.mjs';

// Die Tabellen sind Bestandteil der hashgeprüften Ausgabe. Nur diese Zeilen übernehmen,
// insbesondere keinen Saldo aus dem enger abgegrenzten Feld im Finanzmodell ableiten.
function tabellenzeilen(raw, name, titel) {
  const dokument = raw(`dokumente/${name}.md`).toString('utf8');
  const abschnitt = titel ? dokument.split(`## ${titel}\n`)[1]?.split('\n## ')[0] : dokument;
  const zeilen = abschnitt?.split('\n').filter((s) => s.startsWith('|')).map((s) =>
    s.split('|').slice(1, -1).map((text) => text.replaceAll('**', '').trim()));
  if (!zeilen?.length) throw new HaushaltError(`${name}: Tabelle fehlt`);
  return zeilen;
}

function betrag(text, label) {
  if (!/^-?(?:0|[1-9]\d{0,2}(?:\.\d{3})*)$/u.test(text)) throw new HaushaltError(`${label}: ungültiger Betrag`);
  return parseIntegerField(text.replaceAll('.', ''), label);
}

function finanzierungsuebersicht(raw, years, jahre) {
  const [kopf, , ...zeilen] = tabellenzeilen(raw, 'GESAMTPLAN', 'Finanzierungsübersicht');
  const felder = [
    ['Einnahmen ohne Kredite und ohne Entnahmen', 'einnahmen_bereinigt'],
    ['Ausgaben ohne Tilgung und ohne Zuführung', 'ausgaben_bereinigt'],
    ['Finanzierungssaldo (− Defizit, + Überschuss)', 'saldo_vor_finanzierung'],
    ['Nettokreditaufnahme', 'nettokreditaufnahme'],
    ['Entnahme allgemeine Rücklage', 'ruecklagenentnahme'],
    ['Entnahmen aus Zweckrücklagen', 'zweckentnahmen'],
    ['Zuführung Liquiditätsrücklage', 'zufuehrung_liquiditaetsruecklage'],
  ];
  if (kopf.slice(2).join() !== years.join() || zeilen.length !== felder.length) throw new HaushaltError('Unbekannte Finanzierungsübersicht');
  felder.forEach(([label, feld], index) => {
    const [titel, leer, ...werte] = zeilen[index];
    if (!titel.startsWith(label) || leer || werte.length !== years.length) throw new HaushaltError(`Finanzierungsübersicht: ${label} fehlt`);
    years.forEach((jahr, i) => {
      const wert = betrag(werte[i], label);
      if (feld in jahre[jahr] && jahre[jahr][feld] !== wert) throw new HaushaltError(`${label} ${jahr}: Widerspruch zum Gesamtplan`);
      jahre[jahr][feld] = wert;
    });
  });
}

function durchlaufendePosten(raw, years) {
  const [kopf, , ...zeilen] = tabellenzeilen(raw, 'DURCHLAUFENDE_POSTEN');
  const summe = zeilen.pop();
  if (summe?.[1] !== 'Summe' || kopf.slice(3, -1).join() !== years.flatMap((jahr) => [`Einnahmen ${jahr}`, `Ausgaben ${jahr}`]).join()) {
    throw new HaushaltError('Unbekannte Übersicht der durchlaufenden Posten');
  }
  const betraege = (z) => Object.fromEntries(years.map((jahr, i) => {
    const ein = betrag(z[3 + i * 2], z[1]);
    if (z.length !== kopf.length || ein !== betrag(z[4 + i * 2], z[1])) throw new HaushaltError(`Durchlaufender Posten ${z[0]} ist nicht ausgeglichen`);
    return [jahr, ein];
  }));
  const posten = zeilen.map((z) => ({
    ausgabe: z[0].replaceAll(' ', ''), einnahme: z[2].replaceAll(' ', ''), jahre: betraege(z),
    teilbetrag: z.at(-1).includes('Teilbetrag der Bundeszuweisungen im Kapitel 0802'),
  }));
  const soll = betraege(summe);
  for (const jahr of years) {
    if (sumBy(posten, (p) => p.jahre[jahr]) !== soll[jahr]) throw new HaushaltError(`Durchlaufende Posten ${jahr}: Summe weicht ab`);
  }
  return posten;
}

// Die nach Funktion, Gruppe oder beidem gegliederten Summen dürfen ausschließlich
// die veröffentlichten Titel abbilden. Auch Nullzeilen und die VE werden abgeglichen.
export function pruefeGliederung(problems, zeilen, titel, schluessel, years, datei) {
  const summen = new Map();
  for (const t of titel) {
    const key = schluessel(t);
    const werte = summen.get(key) ?? {};
    const feld = `${t.seite === 'Einnahme' ? 'einnahmen' : 'ausgaben'}_${t.jahr}`;
    werte[feld] = (werte[feld] ?? 0) + t.betrag_eur;
    const ve = `ve_${t.jahr}`;
    werte[ve] = (werte[ve] ?? 0) + (t.ve_eur ?? 0);
    summen.set(key, werte);
  }
  for (const z of zeilen) {
    const key = schluessel(z);
    const werte = summen.get(key);
    if (!werte) problems.add(`${datei}: unbekannter oder doppelter Schlüssel ${key}`);
    for (const jahr of years) {
      for (const spalte of ['einnahmen', 'ausgaben', 've']) {
        const feld = `${spalte}_${jahr}`;
        problems.equal(parseIntegerField(z[feld], datei), datei, werte?.[feld] ?? 0, 'öffentliche Titel', `${key} ${feld}`);
      }
    }
    summen.delete(key);
  }
  if (summen.size) problems.add(`${datei}: ${summen.size} Schlüssel fehlen`);
}

export function liesAnlagen({ raw, csv, requireColumns, years, gesamtplanJahre, titelJson, problems }) {
  const tabelle = (pfad, spalten) => {
    const name = `daten/${pfad}.csv`;
    const daten = csv(name);
    requireColumns(daten, spalten.split(' '), name);
    return daten.records;
  };
  const serie = (pfad, spalten, felder) => tabelle(pfad, spalten).map((r) =>
    Object.fromEntries(felder.split(' ').map((feld) => [feld, parseIntegerField(r[feld], `${pfad} ${feld}`)])));
  const querschnitt = tabelle('haushaltsquerschnitt', ['hauptfunktion', 'funktion', 'gruppe',
    ...years.flatMap((jahr) => [`einnahmen_${jahr}`, `ausgaben_${jahr}`, `ve_${jahr}`])].join(' '));
  pruefeGliederung(problems, querschnitt, titelJson, (r) => `${r.funktion}/${r.gruppe}`, years, 'Haushaltsquerschnitt');
  finanzierungsuebersicht(raw, years, gesamtplanJahre);
  const finanzausgleich = tabelle('finanzausgleich', 'jahr kapitel titel nummer verwendung betrag_eur rechtsgrundlage zweck bemessung herkunft beirat_eur digitalfunk_eur gigabit_eur gigabit_2_eur verbleibend_eur davon_investiv_gemeinden_eur davon_investiv_landkreise_eur davon_investiv_staedte_eur')
    .map((r) => ({
      jahr: parseIntegerField(r.jahr, 'FAG Jahr'), nummer: parseIntegerField(r.nummer, 'FAG Nummer'),
      kapitel: r.kapitel, titel: r.titel, zweck: r.zweck, bemessung: r.bemessung,
      betrag: parseIntegerField(r.betrag_eur, 'FAG Verwendung'),
    }));
  const berlin = serie('einbringung/berlin',
    'jahr alt w2 est ust land gewst umlage grundsteuer real_vor_recht delta_gewst stadt_vergleich stadt_vorsichtig stadt_mehrbetrag_unverplant durchleitung land_auftragskosten netto_landesdeckung delta_freie_einnahmen delta_eigene_ausgaben saldo',
    'jahr est ust land durchleitung');
  const durchlaufend = durchlaufendePosten(raw, years);
  const auftraege = tabelle('einbringung/auftraege', 'jahr bereich vorher brutto land zahlung stadt einnahme');
  for (const z of auftraege) {
    const paar = durchlaufend.find((p) => p.ausgabe === z.zahlung && p.einnahme === z.einnahme);
    const stadt = parseIntegerField(z.stadt, 'Stadtanteil');
    problems.equal(stadt, 'Durchleitung', paar?.jahre[z.jahr], 'Ausgabe', `${z.zahlung} ${z.jahr}`);
    problems.equal(stadt + parseIntegerField(z.land, 'Landesanteil'), 'Aufträge', parseIntegerField(z.brutto, 'Gesamtkosten'), 'brutto', z.vorher);
  }
  const bank = serie('einbringung/bank',
    'jahr abschluss basis bisher_30 erhoehung ausfall steuer ergebnis_vorher bilanzgewinn gesamtdividende einbehalt land dritte risikoaktiva mindestkapital kapital',
    'jahr abschluss bilanzgewinn gesamtdividende einbehalt land dritte');
  for (const z of bank) {
    problems.equal(z.einbehalt + z.gesamtdividende, 'Gewinnverwendung', z.bilanzgewinn, 'Bilanzgewinn', z.jahr);
    problems.equal(z.land + z.dritte, 'Anteile', z.gesamtdividende, 'Ausschüttung', z.jahr);
  }
  const ostticket = tabelle('einbringung/ostticket', 'leistung monat titel menge regelbetrag unterdeckung eingang zahlung haushaltsjahr betrag bekanntgabe')
    .map((z) => {
      const jahr = parseIntegerField(z.haushaltsjahr, 'Zahlungsjahr');
      const leistung = parseIntegerField(z.leistung, 'Leistungsjahr');
      const monat = z.monat === 'Schluss' ? null : parseIntegerField(z.monat, 'Leistungsmonat');
      if (!years.includes(leistung) || !['68201', '68271'].includes(z.titel) || (monat !== null && (monat < 1 || monat > 12)) ||
          jahr !== leistung + Number(monat === null || monat === 12) || !z.zahlung.startsWith(`${jahr}-`)) {
        throw new HaushaltError('Ostticket: unbekannter Titel, Leistungsmonat oder Zahlungstermin');
      }
      return { jahr, leistung, monat, titel: z.titel, betrag: parseIntegerField(z.betrag, 'Ostticket') };
    });
  const wohnen = serie('einbringung/wohnen',
    'jahr land direkt sonstige_land eigen einbehalt betrieb neubau aufbau modernisierung fertig umfassend teilweise leistung vorjahr schluss_folgejahr',
    'jahr direkt eigen einbehalt modernisierung fertig');
  const handel = serie('einbringung/handel',
    'jahr handel mahlzeiten kosten deckung regional davon_wp sonstige_bestandsdeckung ausgleich kapital_und_investition',
    'jahr kosten deckung regional davon_wp sonstige_bestandsdeckung ausgleich kapital_und_investition');
  const wachstum = tabelle('einbringung/wachstum', 'path year nominal_gdp_eur real_gdp_2025_prices_eur employment average_wage_eur labour_income_eur private_consumption_eur taxable_profits_eur real_productivity_per_worker_eur price_index real_growth deflator origin_class status index_2026')
    .map((r) => {
      if (!/^\.\d+$/u.test(r.real_growth) || !/^\d+(?:\.\d+)?$/u.test(r.index_2026)) throw new HaushaltError('Unbekannte Wachstumsangabe');
      return { jahr: parseIntegerField(r.year, 'Wachstumsjahr'), rate: r.real_growth, index: r.index_2026, erwerbstaetige: parseIntegerField(r.employment, 'Erwerbstätige') };
    });
  return { finanzausgleich, berlin, wohnen, handel, wachstum, durchlaufend, ostticket, bank };
}

// Ganze Stellen und die öffentlich ausgewiesene Überleitung haben unterschiedliche
// Bezugsgrößen. Für VZÄ werden Hundertstel als ganze Zahlen summiert.
export function liesStellenplan({ csv, requireColumns, years }) {
  const plan = csv('daten/stellenplan.csv');
  const wechsel = csv('daten/stellenueberleitung.csv');
  requireColumns(plan, ['kapitel', 'einzelplan', 'art', 'gruppe', 'bezeichnung', 'vermerk', 'herkunft', 'finanzierung', 'veraenderung',
    ...years.flatMap((jahr) => [`stellen_${jahr}`, `satz_${jahr}_eur`, `bedarf_${jahr}_eur`, `halbmonate_${jahr}`])], 'Stellenplan');
  requireColumns(wechsel, 'jahr einzelplan kapitel bereich finanzierung personalgruppe statistik_koepfe_2024 statistik_vzae_2024 fortschreibung_vzae k02_nach_umsetzung_vzae k03_zugang_vzae p06_vzae modell_vzae zuordnung personenkreis sonderstellen regelmittel_eur vergleichsgruppe vergleichssatz_eur referenz neubewertung gruppenmix stellen kw ku halbmonate bestandseffekt zugang ausscheiden wechsel bedarf_vzae besetzungsumfang personen_jahresmittel mittel_eur richtkosten_eur bedarf_eur spielraum_eur herkunft begruendung'.split(' '), 'Stellenüberleitung');
  const kapitel = new Map();
  for (const r of [...plan.records, ...wechsel.records]) {
    if (r.kapitel === '1306' || !/^\d{4}$/u.test(r.kapitel) || r.einzelplan !== r.kapitel.slice(0, 2)) throw new HaushaltError('Stellenplan: unzulässiges Kapitel');
    const eintrag = kapitel.get(r.kapitel) ?? { kapitel: r.kapitel, jahre: {} };
    kapitel.set(r.kapitel, eintrag);
    for (const jahr of years) {
      const z = eintrag.jahre[jahr] ??= { stellen: 0, planstellen: 0, ueberleitung: 0, bedarfHundertstel: 0 };
      if (r.jahr === undefined) {
        const anzahl = parseIntegerField(r[`stellen_${jahr}`], 'Stellenplan');
        z.stellen += anzahl;
        if (r.art === 'Planstelle') z.planstellen += anzahl;
      } else if (r.jahr === String(jahr)) {
        if (!/^\d+(?:\.\d{1,2})?$/u.test(r.bedarf_vzae)) throw new HaushaltError('Stellenüberleitung: VZÄ ungültig');
        z.ueberleitung += parseIntegerField(r.stellen, 'Stellenüberleitung');
        z.bedarfHundertstel += Math.round(Number(r.bedarf_vzae) * 100);
      } else if (!years.includes(Number(r.jahr))) throw new HaushaltError('Stellenüberleitung: unbekanntes Jahr');
    }
  }
  return [...kapitel.values()];
}

export function pruefeBindungen(problems, verpflichtungen, titel, years) {
  const ve = new Map();
  for (const z of verpflichtungen) {
    const key = `${z.kapitel}/${z.titel}`;
    for (const jahr of years) {
      const raten = z.bindungen?.[jahr] ?? {};
      if (Object.keys(raten).join() !== Object.keys(z.faelligkeiten).join()) problems.add(`${key}: Fälligkeitsjahre fehlen`);
      for (const [ziel, wert] of Object.entries(raten)) {
        if (!Number.isSafeInteger(wert) || wert < 0 || (Number(ziel) <= jahr && wert !== 0)) problems.add(`${key}: unzulässige Bindung ${jahr} für ${ziel}`);
      }
      problems.equal(sumBy(Object.values(raten), (x) => x), 'Raten', z.ve[jahr], 'VE', `${key} Bindung ${jahr}`);
      const id = `${key}/${jahr}`;
      ve.set(id, (ve.get(id) ?? 0) + z.ve[jahr]);
    }
    for (const [ziel, wert] of Object.entries(z.faelligkeiten)) {
      problems.equal(sumBy(years, (jahr) => z.bindungen?.[jahr]?.[ziel] ?? 0), 'Raten', wert, 'Fälligkeiten', `${key} ${ziel}`);
    }
  }
  for (const [key, t] of titel) {
    for (const jahr of years) problems.equal(ve.get(`${key}/${jahr}`) ?? 0, 'VE der Anlage', t.jahre[jahr].ve ?? 0, 'Titel', `${key} ${jahr}`);
  }
}

export function pruefeAnlagen(problems, { years, manifest, gesamtplan, finanzierung, data, titelEintraege }) {
  const personal = data.get('personal.json');
  const ruecklagen = data.get('ruecklagen.json');
  const titel = new Map([...titelEintraege.values()].map((t) => [`${t.kapitel}/${t.titel}`, t]));
  const betragVon = (nr, jahr) => titel.get(nr)?.jahre[jahr]?.betrag;
  const geheim = [...titel.values()].filter((t) => t.kapitel === '1306');
  if (geheim.map((t) => t.titel).sort().join() !== '42901,54701,68601,89901' ||
      geheim.some((t) => t.funktion !== '043' || t.projekt_id || Object.values(t.jahre).some((j) => j.menge != null || j.satz != null || j.ve))) {
    problems.add('Kapitel 1306 darf ausschließlich vier Sammelpositionen ausweisen');
  }
  for (const gruppe of [personal.stellen.kapitel, personal.stellenplan, personal.kapitelwirkung, finanzierung.verpflichtungen]) {
    if (!gruppe?.length || gruppe.some((z) => z.kapitel === '1306')) problems.add('Anlage fehlt oder enthält Details zu Kapitel 1306');
  }
  if (!['finanzausgleich', 'berlin', 'wohnen', 'handel', 'wachstum', 'durchlaufend', 'ostticket'].every((key) => finanzierung[key]?.length) ||
      !personal.stellenplan || years.some((jahr) => ['berlin', 'wohnen', 'handel', 'wachstum'].some((key) =>
        finanzierung[key].filter((z) => z.jahr === jahr).length !== 1))) {
    problems.add('Öffentliche Haushaltsanlagen fehlen');
    return;
  }
  const paare = finanzierung.durchlaufend;
  if (new Set(paare.map((z) => z.ausgabe)).size !== paare.length ||
      paare.some((z) => z.teilbetrag !== (z.einnahme === '0802/23101') || titel.get(z.ausgabe)?.seite !== 'Ausgabe')) {
    problems.add('Durchlaufende Posten: Ausgabetitel oder Teilbetrag nicht eindeutig');
  }
  pruefeBindungen(problems, finanzierung.verpflichtungen, titel, years);
  for (const row of personal.kapitelwirkung) {
    for (const feld of ['steuerkorrektur', 'abschluss', 'einbringung']) {
      if (!Number.isSafeInteger(row[feld])) problems.add(`Kapitelwirkung ${row.kapitel}: Stufe ${feld} fehlt`);
    }
  }
  for (const z of finanzierung.wohnen) {
    const plan = ruecklagen.wirtschaftsplaene.find((r) => r.id === 'housing' && r.jahr === z.jahr);
    problems.equal(z.direkt + z.eigen, 'Finanzierung', plan?.investitionen, 'Wohnungsinvestitionen', z.jahr);
    problems.equal(z.direkt, 'Direktmittel', plan?.kernhaushalt, 'Wirtschaftsplan', z.jahr);
  }
  for (const jahr of years) {
    const gp = gesamtplan.jahre[jahr];
    const gleich = (ist, soll, feld) => problems.equal(ist, 'Anlage', soll, 'Kontrollwert', `${feld} ${jahr}`);
    gleich(sumBy([...titel.values()], (t) => t.jahre[jahr].ve ?? 0), manifest.kontrollsummen[jahr].ve, 'VE');
    for (const r of personal.stellenplan) {
      const z = r.jahre[jahr];
      gleich(z.stellen, z.ueberleitung, `Stellenüberleitung ${r.kapitel}`);
    }
    for (const nr of ['68201', '68271']) {
      const raten = finanzierung.ostticket.filter((z) => z.titel === nr);
      const monate = raten.filter((z) => z.leistung === jahr).map((z) => z.monat);
      if (monate.length !== 13 || new Set(monate).size !== 13 || !monate.includes(null)) problems.add(`Ostticket ${jahr}: Monatsfolge unvollständig`);
      gleich(sumBy(raten.filter((z) => z.jahr === jahr), (z) => z.betrag), betragVon(`1007/${nr}`, jahr), 'Ostticket nach Zahlungsjahr');
    }
    const zweck = ruecklagen.fonds_gegenposten.filter((z) => z.jahr === jahr);
    for (const nr of new Set(zweck.map((z) => z.einnahmetitel_kernhaushalt))) {
      gleich(sumBy(zweck.filter((r) => r.einnahmetitel_kernhaushalt === nr), (r) => r.betrag), betragVon(`2007/${nr}`, jahr), `Entnahme ${nr}`);
    }
    gleich(sumBy(zweck, (r) => r.betrag), gp.zweckentnahmen, 'Zweckentnahmen');
    gleich(gp.einnahmen_vor_finanzierung + gp.ruecklagenentnahme, gp.einnahmen, 'Einnahmen ohne allgemeine Rücklage');
    gleich(gp.finanzierungssaldo_vor_ueberschussverwendung, gp.einnahmen - gp.zahlungen_ohne_zufuehrung, 'Planüberschuss');
    gleich(gp.einnahmen_bereinigt + gp.zweckentnahmen + gp.ruecklagenentnahme + gp.kredit_brutto, gp.einnahmen, 'Einnahmen');
    gleich(gp.ausgaben_bereinigt + gp.tilgung + gp.zufuehrung_liquiditaetsruecklage, gp.ausgaben, 'Ausgaben');
    gleich(gp.einnahmen_bereinigt - gp.ausgaben_bereinigt, gp.saldo_vor_finanzierung, 'Finanzierungssaldo');
    gleich(gp.nettokreditaufnahme, -gp.nettotilgung, 'Nettokreditaufnahme');
    gleich(gp.saldo_vor_finanzierung + gp.zweckentnahmen + gp.ruecklagenentnahme + gp.nettokreditaufnahme - gp.zufuehrung_liquiditaetsruecklage, -gp.ungedeckt, 'Deckungsbedarf');
    const fag = finanzierung.finanzausgleich.filter((z) => z.jahr === jahr);
    if (fag.length !== 19 || fag.some((r, i) => r.nummer !== i + 1)) problems.add(`FAG ${jahr}: unvollständige Verwendungen`);
    for (const z of fag) gleich(z.betrag, betragVon(`${z.kapitel}/${z.titel}`, jahr), `FAG Nr. ${z.nummer}`);
    for (const z of finanzierung.durchlaufend) {
      gleich(z.jahre[jahr], betragVon(z.ausgabe, jahr), `Durchlauf ${z.ausgabe}`);
      if (titel.get(z.einnahme)?.seite !== 'Einnahme') problems.add(`Einnahmetitel ${z.einnahme} fehlt`);
    }
    const einnahmen = new Set(finanzierung.durchlaufend.map((r) => r.einnahme));
    for (const nr of einnahmen) {
      const paare = finanzierung.durchlaufend.filter((r) => r.einnahme === nr);
      const betrag = sumBy(paare, (r) => r.jahre[jahr]);
      if (nr === '0802/23101' && paare.every((r) => r.teilbetrag)) {
        // Die übrigen Bundeszuweisungen in diesem Titel sind laut Haushaltsvermerk keine Durchläufe.
        problems.check(betrag <= betragVon(nr, jahr), `Durchlauf ${jahr} übersteigt den Ansatz von ${nr}`);
      } else {
        gleich(betrag, betragVon(nr, jahr), `Durchlauf Einnahme ${nr}`);
      }
    }
    const berlin = finanzierung.berlin.find((r) => r.jahr === jahr);
    gleich(berlin.est + berlin.ust, berlin.land, 'Berliner Steueranteile');
    gleich(berlin.land, betragVon('2001/09903', jahr), 'Landesanteil');
    gleich(berlin.durchleitung, betragVon('2003/23301', jahr), 'Durchleitung');
    const unternehmen = ruecklagen.wirtschaftsplaene.filter((r) => r.jahr === jahr);
    gleich(unternehmen.find((r) => r.id === 'bank')?.ausschuettung, betragVon('0604/12101', jahr), 'Gewinnanteil');
    const ho = finanzierung.handel.find((r) => r.jahr === jahr);
    gleich(ho.davon_wp + ho.sonstige_bestandsdeckung, ho.regional, 'Regionalversorgung');
    gleich(ho.kapital_und_investition, sumBy(['0710/83175', '0711/89175', '0712/89175'], (nr) => betragVon(nr, jahr)), 'HO Kapital und Investitionen');
    gleich(ho.kosten - ho.deckung - ho.regional, ho.ausgleich, 'Versorgungsaufträge');
    gleich(ho.ausgleich, betragVon('0705/68275', jahr), 'Zusätzlicher Ausgleich');
  }
}
