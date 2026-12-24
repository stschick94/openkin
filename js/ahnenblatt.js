// Liest Ahnenblatt-Dateien (.ahn, Kennung "dbk"). Das Format ist nicht veröffentlicht.
// Es enthält GEDCOM-Zeilen als Folge von Feldern: Art (1 Byte), Länge (2 Byte), Inhalt.
import { node } from './gedcom.js';
import { toGedcom } from './datum.js';

// Vor einem Datensatz steht oft eine Marke aus zwei Bytes ohne Länge: 01 03 vor Personen, 01 04 vor Familien.
const [MARKE, EBENE, FELD, KENNUNG, WERT, ART, DATEI] = [0x01, 0xbf, 0xc0, 0xc1, 0xc2, 0xc3, 0xc4];
const [DATEINAME, PFAD] = [0xa1, 0xa3];
// Für alte Ahnenblatt-Versionen stehen hinter jeder Person noch einmal Vater, Mutter, Geschwister, Kinder,
// Ehen und Geschlecht. Dieselben Angaben stehen in den Feldern FAMC, FAMS und SEX.
const doppelt = (art) => (art >= 0x6a && art <= 0x70) || art === 0x7d || (art >= 0x97 && art <= 0x9b);
const kopf = (b) => String.fromCharCode(...b.subarray(0, 200));

export const istAhnenblatt = (b) => /^db[a-z]\0/.test(kopf(b)) && /ahnenblatt/i.test(kopf(b));

function text(b) {
  if (b.length > 3 && b.length % 2 === 0 && b.some((x, i) => i % 2 && i < b.length - 1 && !x && b[i - 1])) return new TextDecoder('utf-16le').decode(b).replace(/\0+$/, '');
  let ende = b.length;
  while (ende && !b[ende - 1]) ende--;
  const t = b.subarray(0, ende);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(t); } catch { return new TextDecoder('windows-1252').decode(t); }
}

const gedcomDatum = (d) => (!d || /^[@(]|^(ABT|CAL|EST|BEF|AFT|FROM|TO|BET|INT)\b|\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/i.test(d) ? d : toGedcom(d));

// Gibt { records, unklar, stellen, formen } zurück. `unklar` zählt Stellen, die nicht lesbar waren.
export function liesAhnenblatt(b) {
  if (!kopf(b).startsWith('dbk\0')) throw new Error('Diese Datei stammt aus einer anderen Ahnenblatt-Version, die OpenKin nicht lesen kann.');
  const zeileBei = (i) => b[i] === EBENE && b[i + 1] === 1 && !b[i + 2] && b[i + 4] === FELD;
  const naechste = (i) => { while (i < b.length && !zeileBei(i)) i++; return i; };

  const zeilen = [];
  const stellen = [];
  const formen = new Map();
  const merke = (grund, bei) => stellen.push({ grund, bei });
  let i = naechste(0);
  while (i < b.length) {
    const z = { ebene: b[i + 3], tag: '', wert: '', bei: i };
    let form = '';
    let angekuendigt = 0;
    let neuesFeld = false;
    i += 4;
    while (i < b.length && !zeileBei(i)) {
      if (b[i] === MARKE && (zeileBei(i + 2) || i + 2 >= b.length || b[i + 1] === 3)) { i += 2; continue; }
      const von = i + 3;
      const bis = von + b[i + 1] + b[i + 2] * 256;
      // Ein Inhalt mit einer ganzen Zeile darin heißt: Die Länge ist falsch gelesen.
      if (!(bis <= b.length) || naechste(von) < bis) { merke(`Länge ${z.tag} ${b[i].toString(16)}`, i); i = naechste(i + 1); break; }
      const art = b[i];
      const inhalt = b.subarray(von, bis);
      const stelle = i;
      i = bis;
      if (art !== FELD) form += ` ${art.toString(16)}:${inhalt.length > 8 ? '+' : inhalt.length}`;
      if (art === ART || art === DATEI) { angekuendigt = art; continue; }
      const t = text(inhalt);
      if (art === FELD) z.tag = t.toUpperCase();
      else if (art === KENNUNG) z.xref = `@${t.replaceAll('@', '')}@`;
      else if (angekuendigt === DATEI && (art === DATEINAME || art === PFAD)) z.wert = t || z.wert;
      else if (!angekuendigt && (doppelt(art) || (neuesFeld && art >= 0x65 && art <= 0xb6))) continue;
      // Steuerzeichen bedeuten: Das ist kein Text, sondern etwas Unbekanntes.
      else if (/[\0-\x08\x0e-\x1f]/.test(t) || (t && z.wert)) merke(`Inhalt ${z.tag} ${art.toString(16)}`, stelle);
      else z.wert ||= t.replace(/\r\n?/g, '\n');
      if (art === WERT && t) neuesFeld = true; // Dahinter steht der Wert noch einmal für alte Versionen.
      if (angekuendigt === ART) angekuendigt = 0;
    }
    form = `${z.ebene} ${z.tag}${form}`;
    formen.set(form, (formen.get(form) ?? 0) + 1);
    if (z.tag === 'TRLR') break;
    if (/^\w+$/.test(z.tag)) zeilen.push(z); else merke('Feldname', z.bei);
  }

  const records = [];
  const stapel = [];
  for (const z of zeilen) {
    if (z.ebene > stapel.length) merke(`Ebene ${z.tag}`, z.bei);
    const ebene = Math.min(z.ebene, stapel.length);
    const oben = stapel[ebene - 1];
    if (oben && (z.tag === 'CONC' || z.tag === 'CONT')) { oben.value += (z.tag === 'CONT' ? '\n' : '') + z.wert; continue; }
    // Manche Fassungen speichern die Kennung eines Datensatzes wie einen Wert.
    const eigen = !z.xref && ebene === 0 && /^@[^@]+@$/.test(z.wert);
    const n = node(z.tag, eigen ? '' : z.tag === 'DATE' ? gedcomDatum(z.wert) : z.wert);
    if (z.xref || eigen) n.xref = z.xref ?? z.wert;
    (oben?.children ?? records).push(n);
    stapel.length = ebene;
    stapel.push(n);
  }

  for (const r of records.filter((x) => x.tag === 'INDI')) {
    for (const n of r.children.filter((c) => c.tag === 'NAME' && !c.value)) {
      const teil = (tag) => n.children.find((c) => c.tag === tag)?.value ?? '';
      if (teil('GIVN') || teil('SURN')) n.value = `${teil('GIVN')} /${teil('SURN')}/`.trim();
    }
  }
  const ids = new Set(records.map((r) => r.xref));
  for (const r of records) for (const c of r.children) if (/^(HUSB|WIFE|CHIL|FAMC|FAMS)$/.test(c.tag) && !ids.has(c.value)) merke(`Verweis ${r.tag} ${c.tag}`, null);
  if (!records.some((r) => r.tag === 'HEAD')) records.unshift(node('HEAD', '', [node('GEDC', '', [node('VERS', '5.5.1'), node('FORM', 'LINEAGE-LINKED')])]));
  return { records, unklar: stellen.length, stellen, formen };
}

// Beschreibt den Aufbau der Datei ohne Namen und Texte: Buchstaben werden zu a, Ziffern zu 9.
export function pruefbericht(b) {
  const { records, stellen, formen } = liesAhnenblatt(b);
  const zaehle = (liste) => [...liste.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map())].sort((x, y) => y[1] - x[1]);
  const maske = (von, bis) => {
    let out = '';
    for (let i = Math.max(0, von); i < Math.min(b.length, bis); i++) {
      const feld = b[i] === FELD && !b[i + 2] && /^[A-Z_0-9]{3,15}\0$/.test(String.fromCharCode(...b.subarray(i + 3, i + 3 + b[i + 1])));
      if (feld) { out += ` [${String.fromCharCode(...b.subarray(i + 3, i + 2 + b[i + 1]))}]`; i += 2 + b[i + 1]; continue; }
      const c = String.fromCharCode(b[i]);
      out += /[a-z]/i.test(c) ? ' a' : /\d/.test(c) ? ' 9' : b[i] < 32 || (b[i] >= 0xbf && b[i] <= 0xcf) ? ` ${b[i].toString(16).padStart(2, '0')}` : ' .';
    }
    return out.trim();
  };
  const roh = (tag) => {
    const orte = [];
    for (let i = 5; i < b.length - 5; i++) if ([...tag].every((c, k) => b[i + k] === c.charCodeAt(0)) && !b[i + tag.length]) orte.push(i);
    return orte;
  };
  const anders = ['INDI', 'FAM'].flatMap((t) => roh(t).filter((i) => !(b[i - 3] === FELD && b[i - 7] === EBENE)));
  const gesehen = new Map();
  const beispiele = stellen.filter((x) => x.bei !== null && gesehen.set(x.grund, (gesehen.get(x.grund) ?? 0) + 1).get(x.grund) <= 2).slice(0, 40);
  return [
    `OpenKin Prüfbericht, Größe ${b.length}`,
    `Roh: INDI ${roh('INDI').length}, FAM ${roh('FAM').length}, in anderer Form ${anders.length}`,
    `Datensätze: ${zaehle(records.map((r) => r.tag)).map((x) => x.join(' ')).join(', ')}`,
    '', 'Unklar:', ...zaehle(stellen.map((x) => x.grund)).slice(0, 60).map((x) => x.join(': ')),
    '', 'Aufbau:', ...[...formen].sort((x, y) => y[1] - x[1]).slice(0, 120).map((x) => x.join(': ')),
    '', 'Andere Form:', ...anders.slice(0, 4).map((i) => maske(i - 24, i + 40)),
    '', 'Beispiele:', ...beispiele.map((x) => `${x.grund} | ${maske(x.bei - 16, x.bei)} >> ${maske(x.bei, x.bei + 48)}`),
  ].join('\n');
}
