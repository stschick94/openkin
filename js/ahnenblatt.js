// Liest Ahnenblatt-Dateien (.ahn, Kennung "dbk"). Das Format ist nicht veröffentlicht.
// Es enthält GEDCOM-Zeilen als Folge von Feldern: Art (1 Byte), Länge (2 Byte), Inhalt.
import { node } from './gedcom.js';
import { toGedcom } from './datum.js';

const [EBENE, FELD, KENNUNG, ART] = [0xbf, 0xc0, 0xc1, 0xc3];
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

// Gibt { records, unklar } zurück. `unklar` zählt Stellen, die nicht lesbar waren.
export function liesAhnenblatt(b) {
  if (!kopf(b).startsWith('dbk\0')) throw new Error('Diese Datei stammt aus einer anderen Ahnenblatt-Version, die OpenKin nicht lesen kann.');
  const zeileBei = (i) => b[i] === EBENE && b[i + 1] === 1 && !b[i + 2] && b[i + 4] === FELD;
  const naechste = (i) => { while (i < b.length && !zeileBei(i)) i++; return i; };

  const zeilen = [];
  let unklar = 0;
  let i = naechste(0);
  while (i < b.length) {
    const z = { ebene: b[i + 3], tag: '', wert: '' };
    i += 4;
    while (i < b.length && !zeileBei(i)) {
      const von = i + 3;
      const bis = von + b[i + 1] + b[i + 2] * 256;
      if (!(bis <= b.length)) { unklar++; i = naechste(i + 1); break; }
      const art = b[i];
      const inhalt = b.subarray(von, bis);
      i = bis;
      if (art === ART) continue;
      const t = text(inhalt);
      if (art === FELD) z.tag = t.toUpperCase();
      else if (art === KENNUNG) z.xref = `@${t.replaceAll('@', '')}@`;
      // Steuerzeichen bedeuten: Das ist kein Text, sondern etwas Unbekanntes.
      else if (/[\0-\x08\x0e-\x1f]/.test(t) || (t && z.wert)) unklar++;
      else z.wert ||= t.replace(/\r\n?/g, '\n');
    }
    if (z.tag === 'TRLR') break;
    if (/^\w+$/.test(z.tag)) zeilen.push(z); else unklar++;
  }

  const records = [];
  const stapel = [];
  for (const z of zeilen) {
    if (z.ebene > stapel.length) unklar++;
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
  for (const r of records) unklar += r.children.filter((c) => /^(HUSB|WIFE|CHIL|FAMC|FAMS)$/.test(c.tag) && !ids.has(c.value)).length;
  if (!records.some((r) => r.tag === 'HEAD')) records.unshift(node('HEAD', '', [node('GEDC', '', [node('VERS', '5.5.1'), node('FORM', 'LINEAGE-LINKED')])]));
  return { records, unklar };
}
