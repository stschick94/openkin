import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { decode, parse, serialize } from '../js/gedcom.js';
import { toGerman, toGedcom, comparableYear, kurz } from '../js/datum.js';
import { Stammbaum } from '../js/modell.js';
import { istAhnenblatt, liesAhnenblatt, pruefbericht } from '../js/ahnenblatt.js';
import { berechne, W, H } from '../js/layout.js';
import { ordneZu } from '../js/fotos.js';
import { berechneAlle } from '../js/gesamt.js';

const beispiel = () => Stammbaum.ausText(decode(readFileSync(new URL('../beispiel/beispielfamilie.ged', import.meta.url))));
const id = (b, name) => b.personen().find((p) => b.person(p.xref).name === name).xref;
const daten = (x = {}) => ({ vorname: 'Test', nachname: 'Person', geschlecht: '', beruf: '', geburt: { datum: '', ort: '' }, tod: { datum: '', ort: '' }, notiz: '', quellen: [], fragen: [], foto: '', ...x });

test('unbekannte Felder und lange Texte überstehen Öffnen und Sichern', () => {
  const lang = 'Wörter mit  Leerzeichen und a@b.de 😀 '.repeat(40).trim();
  const text = ['0 HEAD', '1 CHAR UTF-8', '0 @I1@ INDI', '1 NAME Karl /Berg/ jun.', '1 _EIGEN Wert', '2 _TIEF x', '1 OBJE', '2 FILE C:\\Bilder\\karl.jpg', '0 TRLR'].join('\n');
  const r = parse(text);
  r[1].children.push({ tag: 'NOTE', value: `${lang}\n\n  eingerückt`, children: [] });
  const wieder = parse(serialize(r));
  assert.deepEqual(wieder, r);
  assert.ok(serialize(r).split('\r\n').every((l) => l.length <= 255));
});

test('liest UTF-8, Windows-Zeichen und ANSEL', () => {
  const kopf = (c) => `0 HEAD\n1 CHAR ${c}\n0 @I1@ INDI\n1 NAME `;
  assert.match(decode(Buffer.from(kopf('UTF-8') + 'Jürgen Weiß')), /Jürgen Weiß/);
  assert.match(decode(Buffer.from(kopf('ANSI') + 'Jürgen Weiß', 'latin1')), /Jürgen Weiß/);
  assert.match(decode(Buffer.concat([Buffer.from(kopf('ANSEL') + 'J'), Buffer.from([0xe8]), Buffer.from('urgen Wei'), Buffer.from([0xcf])])), /Jürgen Weiß/);
});

test('lehnt fremde Dateien ab', () => assert.throws(() => parse('Hallo Welt'), /keine GEDCOM/));

test('Daten auf Deutsch und zurück', () => {
  for (const [ged, de] of [['12 MAR 1890', '12.03.1890'], ['MAR 1890', '03.1890'], ['ABT 1890', 'um 1890'], ['BEF 1 JAN 1900', 'vor 01.01.1900'],
    ['BET 1890 AND 1895', 'zwischen 1890 und 1895'], ['FROM 1890 TO 1895', 'von 1890 bis 1895'], ['@#DJULIAN@ 5 MAR 1710', '05.03.1710 (julianisch)'], ['(zur Erntezeit)', 'zur Erntezeit']]) {
    assert.equal(toGerman(ged), de);
    assert.equal(toGedcom(de), ged);
  }
  assert.equal(toGedcom('31.02.1900'), '(31.02.1900)');
  assert.equal(kurz('BEF 1900'), 'vor 1900');
  assert.equal(comparableYear('BEF 1900'), null);
  assert.equal(comparableYear('12 MAR 1890'), 1890);
});

test('Beispielfamilie: Beziehungen, zwei Ehen und Hinweise', () => {
  const b = beispiel();
  const heinz = id(b, 'Heinz Otto Lindenau');
  assert.equal(b.eigeneFamilien(heinz).length, 2);
  assert.deepEqual(b.elternIds(heinz).map((e) => b.person(e).name), ['Otto Lindenau', 'Frieda Lindenau']);
  const h = b.hinweise(2026);
  assert.ok(h.fragen.length >= 4);
  assert.ok(h.pruefen.some((x) => /Emma Osterholz/.test(x.text)));
});

test('Bearbeiten ohne Änderung lässt die Datei gleich', () => {
  const b = beispiel();
  const vorher = b.alsText();
  for (const { xref } of b.personen()) {
    const p = b.person(xref);
    b.aendern(xref, { ...p, beruf: p.beruf[0] ?? '', quellen: p.quellen.map((q) => q.text) });
  }
  assert.equal(b.alsText(), vorher);
});

test('Alle Fotos der Beispielfamilie sind als KI-Bild gekennzeichnet', () => {
  const b = beispiel();
  const mitFoto = b.personen().map((r) => b.person(r.xref)).filter((p) => p.foto);
  assert.equal(mitFoto.length, 20);
  assert.ok(mitFoto.every((p) => p.fotoKi));
});

test('Foto, KI-Kennzeichnung und Mitte gehören zum gesicherten Stand', () => {
  const b = beispiel();
  const wer = id(b, 'Otto Lindenau');
  const foto = `data:image/jpeg;base64,${'QUJD'.repeat(500)}`;
  b.aendern(wer, { ...daten(), foto, fotoKi: true });
  b.mitte = wer;
  const neu = Stammbaum.ausText(b.alsText());
  assert.equal(neu.person(wer).foto, foto);
  assert.equal(neu.person(wer).fotoKi, true);
  assert.equal(neu.mitte, wer);
  neu.aendern(wer, { ...daten(), foto, fotoKi: false });
  assert.equal(neu.person(wer).fotoKi, false);
});

test('Verbindungen anlegen, unmögliche ablehnen, löschen', () => {
  const b = Stammbaum.leer();
  const [kind, vater, mutter, bruder] = ['Kind', 'Vater', 'Mutter', 'Bruder'].map((vorname) => b.neuePerson(daten({ vorname, geschlecht: vorname === 'Mutter' ? 'F' : 'M' })));
  b.verbinden('elternteil', kind, mutter);
  b.verbinden('elternteil', kind, vater);
  b.verbinden('geschwister', kind, bruder);
  assert.deepEqual(b.geschwisterIds(kind), [bruder]);
  assert.equal(b.familien().length, 1);
  assert.throws(() => b.verbinden('elternteil', mutter, kind), /Nachkomme/);
  assert.throws(() => b.verbinden('elternteil', kind, bruder), /zwei Eltern/);
  b.loeschen(vater);
  assert.deepEqual(b.elternIds(kind), [mutter]);
  assert.ok(!b.alsText().includes(vater));
  const neu = Stammbaum.ausText(b.alsText());
  assert.deepEqual(neu.geschwisterIds(kind), [bruder]);
});

test('einseitige Verbindungen werden ergänzt', () => {
  const b = Stammbaum.ausText('0 HEAD\n0 @I1@ INDI\n1 NAME A /B/\n1 SEX M\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME C /B/\n0 @F1@ FAM\n1 CHIL @I2@\n0 TRLR');
  assert.deepEqual(b.elternIds('@I2@'), ['@I1@']);
});

test('im Baum überlappt keine Karte, egal wer in der Mitte steht', () => {
  const b = beispiel();
  for (const { xref } of b.personen()) {
    for (const richtung of ['beide', 'vorfahren', 'nachkommen']) {
      for (const generationen of [2, 8]) {
        const { karten } = berechne(b, xref, { richtung, generationen });
        karten.forEach((k, i) => karten.slice(i + 1).forEach((l) => {
          assert.ok(Math.abs(k.x - l.x) >= W || Math.abs(k.y - l.y) >= H, `${k.id} und ${l.id} bei ${xref}`);
        }));
      }
    }
  }
});

test('Linien verschiedener Ehen liegen nicht übereinander', () => {
  const b = beispiel();
  for (const { xref } of b.personen()) {
    const linien = berechne(b, xref, { generationen: 8 }).linien.filter((l) => l.ehe !== undefined && l.punkte.length > 2);
    for (const a of linien) for (const c of linien) {
      if (a.ehe === c.ehe || a.punkte[3]?.[1] !== c.punkte[3]?.[1]) continue;
      assert.ok(Math.abs(a.punkte[0][0] - c.punkte[3][0]) > 5, `bei ${xref}`);
    }
  }
});

test('ein Kreis in der Datei führt nicht in eine Endlosschleife', () => {
  const b = Stammbaum.ausText('0 HEAD\n0 @I1@ INDI\n1 NAME A\n1 FAMS @F1@\n1 FAMC @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I1@\n0 TRLR');
  assert.equal(berechne(b, '@I1@', { generationen: 8 }).karten.length, 1);
});

test('5000 Personen bleiben schnell', () => {
  const z = ['0 HEAD'];
  for (let i = 1; i <= 5000; i++) z.push(`0 @I${i}@ INDI`, `1 NAME P${i} /Test/`);
  for (let i = 2; i <= 5000; i++) z.push(`0 @F${i}@ FAM`, `1 HUSB @I${Math.floor(i / 2)}@`, `1 CHIL @I${i}@`);
  const start = performance.now();
  const b = Stammbaum.ausText(z.join('\n'));
  b.hinweise();
  b.alsText();
  assert.ok(performance.now() - start < 3000);
});

test('der Offline-Speicher kennt alle Programmdateien', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const f of readdirSync(new URL('../js', import.meta.url))) assert.ok(sw.includes(`js/${f}`), f);
});

// Nachgebaute .ahn-Datei: Art, Länge (2 Byte), Inhalt mit Null am Ende.
export function alsAhn(zeilen, codierung = 'latin1') {
  const feld = (art, inhalt) => Buffer.concat([Buffer.from([art, inhalt.length & 255, inhalt.length >> 8]), inhalt]);
  const wort = (t) => Buffer.concat([Buffer.from(t, codierung), Buffer.alloc(codierung === 'utf16le' ? 2 : 1)]);
  return new Uint8Array(Buffer.concat([Buffer.from('dbk\0\x01\x02\0\0\0\0\x0b\0Ahnenblatt\0\x07', 'latin1'), ...zeilen.map(([ebene, tag, wert, xref]) => Buffer.concat([
    feld(0xbf, Buffer.from([ebene])), feld(0xc0, Buffer.from(`${tag}\0`)),
    ...(xref ? [feld(0xc1, Buffer.from(`${xref}\0`))] : []),
    ...(!wert ? [feld(0xc2, Buffer.alloc(0))] : /^@/.test(wert) ? [feld(0xc2, wort(wert))] : [feld(0xc3, Buffer.from([0x83])), feld(0x83, wort(wert))]),
  ]))]));
}
const AHN = [[0, 'HEAD'], [0, 'INDI', '', '@I1@'], [1, 'NAME'], [2, 'GIVN', 'Jürgen'], [2, 'SURN', 'Weiß'], [1, 'SEX', 'M'], [1, 'BIRT'], [2, 'DATE', '12.3.1890'],
  [1, 'NOTE', 'ä'.repeat(700)], [2, 'CONT', 'Zeile 2'], [1, 'FAMS', '@F1@'], [0, 'INDI', '', '@I2@'], [1, 'NAME'], [2, 'GIVN', 'Emil'], [2, 'SURN', 'Weiß'], [1, 'BIRT'], [2, 'DATE', 'ABT 1920'],
  [0, 'FAM', '', '@F1@'], [1, 'HUSB', '@I1@'], [1, 'CHIL', '@I2@'], [0, 'TRLR']];

test('liest Ahnenblatt-Dateien in allen drei Zeichensätzen', () => {
  for (const codierung of ['latin1', 'utf8', 'utf16le']) {
    const bytes = alsAhn(AHN, codierung);
    assert.ok(istAhnenblatt(bytes));
    const { records, unklar } = liesAhnenblatt(bytes);
    assert.equal(unklar, 0, codierung);
    const b = Stammbaum.ausText(new Stammbaum(records).alsText());
    const p = b.person('@I1@');
    assert.equal(p.name, 'Jürgen Weiß');
    assert.equal(p.geburt.datum, '12 MAR 1890');
    assert.equal(p.notizen[0].text, `${'ä'.repeat(700)}\nZeile 2`);
    assert.equal(b.person('@I2@').geburt.datum, 'ABT 1920');
    assert.deepEqual(b.partnerIds('@F1@'), ['@I1@']);
  }
});

test('meldet beschädigte und alte Ahnenblatt-Dateien', () => {
  const ganz = alsAhn(AHN);
  assert.ok(liesAhnenblatt(ganz.subarray(0, ganz.length - 30)).unklar > 0);
  const alt = Buffer.from('dbf\0\0\0\0\0AHNENBLATT\0', 'latin1');
  assert.ok(istAhnenblatt(alt));
  assert.throws(() => liesAhnenblatt(alt), /anderen Ahnenblatt-Version/);
  assert.ok(!istAhnenblatt(Buffer.from('0 HEAD\n1 SOUR AHNENBLATT')));
});

test('Der Prüfbericht verrät keine Namen und Daten', () => {
  const ganz = alsAhn([...AHN.slice(0, 5), [0, 'INDI', 'Geheim\x02Müller 1890', '@I9@'], ...AHN.slice(5)]);
  const bericht = pruefbericht(ganz.subarray(0, ganz.length - 30));
  assert.match(bericht, /Inhalt INDI/);
  assert.doesNotMatch(bericht, /Jürgen|Wei|Emil|Geheim|ller|1890|1920|I9/);
});

test('liest den Aufbau aus Ahnenblatt 2.99 mit Marken und doppelten Angaben', () => {
  const feld = (art, inhalt) => Buffer.concat([Buffer.from([art, inhalt.length & 255, inhalt.length >> 8]), inhalt]);
  const wort = (t) => Buffer.from(`${t}\0`, 'latin1');
  const zeile = (ebene, tag, ...felder) => Buffer.concat([feld(0xbf, Buffer.from([ebene])), feld(0xc0, wort(tag)), ...felder]);
  const wert = (art, t) => Buffer.concat([feld(0xc3, Buffer.from([art])), feld(art, wort(t))]);
  const teile = [Buffer.from('dbk\0\x01\x02\0\0\0\0\x0b\0Ahnenblatt\0\x07', 'latin1'), zeile(0, 'HEAD')];
  // Über 48.899 Bytes: So groß wirkt eine falsch gelesene Marke, sie verschluckte sonst viele Personen.
  for (let n = 1; n <= 600; n++) {
    teile.push(Buffer.from([1, 3]), zeile(0, 'INDI', feld(0xc1, wort(`@I${n}@`)), feld(0xc2, Buffer.alloc(0))), zeile(1, 'NAME', feld(0xc2, Buffer.alloc(0))),
      zeile(2, 'GIVN', feld(0xc2, wort('Jörg Karl')), feld(0x66, wort('Jörg "Karl"'))), zeile(2, 'SURN', wert(0x65, `Weiß${n}`)), zeile(1, 'BIRT'), zeile(2, 'DATE', wert(0x67, '12.03.1890')),
      zeile(1, 'OBJE'), zeile(2, 'FILE', feld(0xc4, Buffer.from([1, 0])), feld(0xa1, wort('bild.jpg')), feld(0xa3, wort('C:\\Bilder\\bild.jpg'))),
      zeile(1, 'SOUR', wert(0x84, 'Kirchenbuch')), feld(0x7d, Buffer.from([1, 0])), feld(0x6a, wort('Vater Weiß')), feld(0x97, Buffer.from([2, 0])), feld(0x6d, wort('')));
  }
  teile.push(Buffer.from([1, 4]), zeile(0, 'FAM', feld(0xc1, wort('@F1@'))), zeile(1, 'HUSB', feld(0xc2, wort('@I1@'))), zeile(1, 'CHIL', feld(0xc2, wort('@I600@'))));
  const { records, stellen } = liesAhnenblatt(new Uint8Array(Buffer.concat(teile)));
  assert.deepEqual(stellen, []);
  const b = new Stammbaum(records);
  assert.equal(b.personen().length, 600);
  const p = b.person('@I600@');
  assert.equal(p.name, 'Jörg Karl Weiß600');
  assert.equal(p.geburt.datum, '12 MAR 1890');
  assert.equal(p.quellen[0].text, 'Kirchenbuch');
  assert.equal(b.personen()[0].children.find((c) => c.tag === 'OBJE').children[0].value, 'C:\\Bilder\\bild.jpg');
});

test('Die Gesamtansicht zeigt jede Person genau einmal und ohne Überlappung', () => {
  const b = beispiel();
  // Dazu eine Person ohne Verbindung und eine Ehe zwischen Cousin und Cousine.
  b.neuePerson(daten());
  for (const { xref } of b.personen()) {
    const { karten, linien } = berechneAlle(b, xref);
    assert.equal(karten.length, b.personen().length);
    assert.equal(new Set(karten.map((k) => k.id)).size, karten.length);
    assert.ok([...karten, ...linien.flatMap((l) => l.punkte.map(([x, y]) => ({ x, y })))].every((k) => Number.isFinite(k.x) && Number.isFinite(k.y)));
    for (let i = 0; i < karten.length; i++) for (let j = 0; j < i; j++) {
      assert.ok(Math.abs(karten[i].x - karten[j].x) >= W || Math.abs(karten[i].y - karten[j].y) >= H, `${karten[i].id} ${karten[j].id}`);
    }
    const y = new Map(karten.map((k) => [k.id, k.y]));
    for (const k of karten) for (const e of b.elternIds(k.id)) assert.ok(y.get(e) < y.get(k.id));
  }
});

test('Der letzte Nachname steht vorn, der Geburtsname bleibt erhalten', () => {
  const b = Stammbaum.ausText('0 HEAD\n0 @I1@ INDI\n1 NAME Gisela /Berg/\n2 _MARNM Holz\n0 @I2@ INDI\n1 NAME Anna /Kamp/\n1 NAME Anna /Voss/\n2 TYPE married\n0 TRLR');
  const namen = (id) => { const p = b.person(id); return [p.name, p.nachname, p.ehename]; };
  assert.deepEqual(namen('@I1@'), ['Gisela Holz', 'Berg', 'Holz']);
  assert.deepEqual(namen('@I2@'), ['Anna Voss', 'Kamp', 'Voss']);
  const p = b.person('@I1@');
  const gleich = { ...daten({ vorname: 'Gisela' }), nachname: p.nachname, ehename: 'Linde' };
  b.aendern('@I1@', gleich);
  b.aendern('@I2@', { ...gleich, vorname: 'Anna', nachname: 'Kamp', ehename: '' });
  const neu = Stammbaum.ausText(b.alsText());
  assert.deepEqual([neu.person('@I1@').name, neu.person('@I1@').nachname, neu.person('@I2@').name], ['Gisela Linde', 'Berg', 'Anna Kamp']);
});

test('Ordnet Fotos über Dateiname und Ordner zu und rät nicht', () => {
  const b = Stammbaum.ausText(['0 HEAD', ...['C:\\Bilder\\Jörg.JPG', 'C:\\Bilder\\a\\1.jpg', '1.jpg', 'D:\\fehlt.png', 'C:\\brief.pdf'].flatMap((f, i) => [`0 @I${i + 1}@ INDI`, '1 OBJE', `2 FILE ${f}`]), '0 TRLR'].join('\n'));
  const dateien = ['Fotos/Jörg.jpg'.normalize('NFD'), 'Fotos/a/1.jpg', 'Fotos/b/1.jpg'].map((pfad) => ({ pfad, file: pfad }));
  const { gefunden, offen } = ordneZu(b.fehlendeFotos(), dateien);
  assert.deepEqual(gefunden.map((g) => [g.id, g.files[0]]), [['@I1@', dateien[0].file], ['@I2@', 'Fotos/a/1.jpg']]);
  assert.deepEqual(offen.map((o) => [o.id, o.unklar]), [['@I3@', true], ['@I4@', false]]);
  b.setzeFoto('@I1@', 'data:image/jpeg;base64,AAAA');
  assert.ok(Stammbaum.ausText(b.alsText()).person('@I1@').foto);
  assert.equal(b.fehlendeFotos().length, 3);
});

test('Notizen und Dokumente überstehen Sichern, Laden und Rückgängig', () => {
  const b = Stammbaum.ausText('0 HEAD\n0 @I1@ INDI\n1 NAME A /B/\n1 NOTE erste\n1 NOTE @N1@\n0 @N1@ NOTE fremd\n0 TRLR');
  const pdf = `data:application/pdf;base64,${'JVBERi0x'.repeat(5000)}`;
  const vorher = b.kopie();
  b.setzeNotiz('@I1@', null, 'zweite\nZeile zwei');
  b.setzeNotiz('@I1@', 0, 'geändert');
  b.neuesDokument('@I1@', 'Taufschein', pdf);
  b.neuesDokument('@I1@', 'Brief', 'data:image/jpeg;base64,AAAA');
  b.dokumentAendern('@I1@', 0, 'Geburtsurkunde');
  for (const x of ['data:text/html;base64,AAAA', 'javascript:alert(1)', 'data:image/svg+xml;base64,AAAA']) assert.throws(() => b.neuesDokument('@I1@', 'x', x));
  const p = Stammbaum.ausText(b.alsText()).person('@I1@');
  assert.deepEqual(p.notizen.map((n) => n.text), ['geändert', 'fremd', 'zweite\nZeile zwei']);
  assert.deepEqual(p.dokumente.map((d) => [d.titel, d.pdf]), [['Geburtsurkunde', true], ['Brief', false]]);
  assert.equal(p.dokumente[0].daten, pdf);
  b.dokumentLoeschen('@I1@', 0);
  b.setzeNotiz('@I1@', 0, '');
  assert.deepEqual([b.person('@I1@').dokumente.length, b.person('@I1@').notizen.length], [1, 2]);
  assert.deepEqual([vorher.person('@I1@').notizen[0].text, vorher.person('@I1@').dokumente.length], ['erste', 0]);
});
