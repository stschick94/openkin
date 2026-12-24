// Sucht zu den Bildpfaden aus der Datei die passenden Bilder auf diesem Gerät.
const teile = (pfad) => pfad.normalize('NFC').toLowerCase().trim().split(/[\\/]+/).filter(Boolean);

// `dateien`: [{ pfad, file }]. Bei gleichen Dateinamen entscheidet der Ordner.
// Bleibt es unklar, wird kein Bild eingetragen: Ein falsches Gesicht ist schlimmer als keins.
export function ordneZu(fehlende, dateien) {
  const nachName = new Map();
  for (const d of dateien) {
    const t = teile(d.pfad);
    if (!nachName.has(t.at(-1))) nachName.set(t.at(-1), []);
    nachName.get(t.at(-1)).push({ ...d, t });
  }
  const suche = (pfad) => {
    const t = teile(pfad);
    const gleich = (d) => { let n = 0; while (n < t.length && n < d.t.length && t.at(-1 - n) === d.t.at(-1 - n)) n++; return n; };
    const treffer = (nachName.get(t.at(-1)) ?? []).map((d) => ({ d, n: gleich(d) })).sort((a, b) => b.n - a.n);
    if (!treffer.length) return null;
    return treffer[1]?.n === treffer[0].n ? 'unklar' : treffer[0].d.file;
  };
  const gefunden = [];
  const offen = [];
  for (const { id, bilder } of fehlende) {
    const funde = bilder.map((pfade) => pfade.map(suche));
    const files = funde.map((f) => f.find((x) => x && x !== 'unklar')).filter(Boolean);
    if (files.length) gefunden.push({ id, files });
    else offen.push({ id, name: bilder[0][0].split(/[\\/]+/).at(-1), unklar: funde.flat().includes('unklar') });
  }
  return { gefunden, offen };
}
