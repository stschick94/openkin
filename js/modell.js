import { node, parse, serialize, isPointer } from './gedcom.js';
import { comparableYear, kurz } from './datum.js';

const find = (n, tag) => n?.children.find((c) => c.tag === tag);
const all = (n, tag) => n?.children.filter((c) => c.tag === tag) ?? [];
const drop = (n, test) => { n.children = n.children.filter((c) => !test(c)); };
export const BILD = /\.(jpe?g|jfif|png|gif|bmp|webp|tiff?|heic|heif|avif)$/i;
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

// Prüft eingebettete Dateien. Das Ergebnis bleibt gemerkt, weil die Texte groß sein können.
const geprueft = new WeakMap();
function eingebettet(n, muster) {
  if (!n?.value) return '';
  const alt = geprueft.get(n);
  if (alt?.wert === n.value) return alt.ok;
  const ok = muster.test(n.value) ? n.value : '';
  geprueft.set(n, { wert: n.value, ok });
  return ok;
}
const BILDDATEN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const DOKDATEN = /^data:(image\/(jpeg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/;
const kopiere = (n) => ({ ...n, children: n.children.map(kopiere) });

export class Stammbaum {
  constructor(records) {
    this.records = records;
    this.index = new Map(records.filter((r) => r.xref).map((r) => [r.xref, r]));
    this.#repairLinks();
  }

  static leer() {
    return new Stammbaum([
      node('HEAD', '', [
        node('SOUR', 'OPENKIN'),
        node('GEDC', '', [node('VERS', '5.5.1'), node('FORM', 'LINEAGE-LINKED')]),
        node('CHAR', 'UTF-8'),
        node('SUBM', '@U1@'),
      ]),
      { ...node('SUBM', '', [node('NAME', 'Unbekannt')]), xref: '@U1@' },
    ]);
  }

  static ausText(text) { return new Stammbaum(parse(text)); }

  // Teilt sich die Texte mit dem Original. So kosten Zwischenstände auch mit vielen Fotos kaum Speicher.
  kopie() { return new Stammbaum(this.records.map(kopiere)); }

  alsText() {
    const head = this.records.find((r) => r.tag === 'HEAD');
    const char = find(head, 'CHAR');
    if (char) { char.value = 'UTF-8'; char.children = []; } else head.children.push(node('CHAR', 'UTF-8'));
    return serialize(this.records);
  }

  // Manche Programme tragen eine Verbindung nur auf einer Seite ein.
  #repairLinks() {
    const link = (rec, tag, id) => {
      if (!all(rec, tag).some((c) => c.value === id)) rec.children.push(node(tag, id));
    };
    for (const f of this.familien()) {
      for (const c of f.children) {
        const p = this.#rec(c.value, 'INDI');
        if (!p) continue;
        if (c.tag === 'CHIL') link(p, 'FAMC', f.xref);
        if (c.tag === 'HUSB' || c.tag === 'WIFE') link(p, 'FAMS', f.xref);
      }
    }
    for (const p of this.personen()) {
      for (const c of all(p, 'FAMC')) {
        const f = this.#rec(c.value, 'FAM');
        if (f) link(f, 'CHIL', p.xref);
      }
      for (const c of all(p, 'FAMS')) {
        const f = this.#rec(c.value, 'FAM');
        if (f && !this.partnerIds(f.xref).includes(p.xref)) this.#addPartner(f, p.xref);
      }
    }
  }

  #rec(id, tag) {
    const r = this.index.get(id);
    return r?.tag === tag ? r : undefined;
  }

  // Die Person in der Mitte gehört zum gesicherten Stand.
  get mitte() { return find(this.records.find((r) => r.tag === 'HEAD'), '_MITTE')?.value ?? null; }
  set mitte(id) { this.#setValue(this.records.find((r) => r.tag === 'HEAD'), '_MITTE', id ?? ''); }

  // ---------- Lesen ----------
  personen() { return this.records.filter((r) => r.tag === 'INDI' && r.xref); }
  familien() { return this.records.filter((r) => r.tag === 'FAM' && r.xref); }
  hatPerson(id) { return !!this.#rec(id, 'INDI'); }

  person(id) {
    const r = this.#rec(id, 'INDI');
    if (!r) return null;
    const nameNode = find(r, 'NAME');
    const m = /^([^/]*)(?:\/([^/]*)\/?(.*))?$/s.exec(nameNode?.value ?? '') ?? [];
    const vorname = oneLine(m[1] || find(nameNode, 'GIVN')?.value || '');
    const nachname = oneLine(m[2] || find(nameNode, 'SURN')?.value || '');
    // Ahnenblatt schreibt den Namen nach der Heirat in _MARNM, andere Programme in ein eigenes NAME-Feld.
    const ehe = [...all(nameNode, '_MARNM'), ...all(r, '_MARNM'), ...all(r, 'NAME').filter((n) => /^married$/i.test(find(n, 'TYPE')?.value.trim() ?? ''))]
      .map((n) => oneLine(/\/([^/]*)/.exec(n.value)?.[1] || find(n, 'SURN')?.value || n.value)).filter(Boolean).at(-1) ?? '';
    const ehename = ehe === nachname ? '' : ehe;
    const event = (tag) => {
      const e = find(r, tag);
      return { da: !!e, datum: find(e, 'DATE')?.value ?? '', ort: find(e, 'PLAC')?.value ?? '' };
    };
    const texts = (tag) => all(r, tag).map((n) => {
      if (!isPointer(n.value)) return { text: n.value, eigen: true };
      const target = this.index.get(n.value);
      return { text: find(target, 'TITL')?.value || target?.value || '', eigen: false };
    }).filter((t) => t.text);
    const fotoFeld = find(r, '_FOTO');
    const p = {
      id, vorname, nachname, ehename,
      zuletzt: ehename || nachname,
      name: [vorname, ehename || nachname, oneLine(m[3] || '')].filter(Boolean).join(' ') || 'Unbekannt',
      geschlecht: { M: 'M', F: 'F' }[find(r, 'SEX')?.value.trim().toUpperCase()] ?? '',
      geburt: event('BIRT'), taufe: event('CHR').da ? event('CHR') : event('BAPM'), tod: event('DEAT'), begraebnis: event('BURI'),
      beruf: all(r, 'OCCU').map((o) => o.value).filter(Boolean),
      notizen: texts('NOTE'), quellen: texts('SOUR'),
      fragen: all(r, '_FRAGE').map((f) => f.value).filter(Boolean),
      foto: eingebettet(fotoFeld, BILDDATEN),
      dokumente: all(r, '_DOK').map((n, nr) => {
        const daten = eingebettet(n, DOKDATEN);
        return { nr, daten, titel: oneLine(find(n, 'TITL')?.value ?? '') || 'Ohne Titel', pdf: daten.startsWith('data:application/pdf') };
      }).filter((d) => d.daten),
      fotoKi: !!find(fotoFeld, '_KI'),
    };
    p.jahre = [
      kurz(p.geburt.datum) && `* ${kurz(p.geburt.datum)}`,
      p.tod.da && `† ${kurz(p.tod.datum)}`.trim(),
    ].filter(Boolean).join('  ');
    return p;
  }

  partnerIds(famId) {
    return (this.#rec(famId, 'FAM')?.children ?? [])
      .filter((c) => (c.tag === 'HUSB' || c.tag === 'WIFE') && this.hatPerson(c.value)).map((c) => c.value);
  }

  kinderIds(famId) {
    const ids = all(this.#rec(famId, 'FAM'), 'CHIL').map((c) => c.value).filter((id) => this.hatPerson(id));
    return [...new Set(ids)];
  }

  ehe(famId) {
    const m = find(this.#rec(famId, 'FAM'), 'MARR');
    return { da: !!m, datum: find(m, 'DATE')?.value ?? '', ort: find(m, 'PLAC')?.value ?? '' };
  }

  elternFamilie(id) {
    return all(this.#rec(id, 'INDI'), 'FAMC').map((c) => c.value).find((f) => this.#rec(f, 'FAM')) ?? null;
  }

  elternIds(id) {
    const f = this.elternFamilie(id);
    return f ? this.partnerIds(f) : [];
  }

  eigeneFamilien(id) {
    const ids = all(this.#rec(id, 'INDI'), 'FAMS').map((c) => c.value).filter((f) => this.#rec(f, 'FAM'));
    return [...new Set(ids)].map((f) => ({
      id: f, partner: this.partnerIds(f).find((p) => p !== id) ?? null, kinder: this.kinderIds(f), ehe: this.ehe(f),
    }));
  }

  geschwisterIds(id) {
    const f = this.elternFamilie(id);
    return f ? this.kinderIds(f).filter((k) => k !== id) : [];
  }

  // ---------- Ändern ----------
  #neueId(prefix) {
    let n = 1;
    while (this.index.has(`@${prefix}${n}@`)) n++;
    return `@${prefix}${n}@`;
  }

  #neu(tag, prefix) {
    const r = { ...node(tag), xref: this.#neueId(prefix) };
    this.records.push(r);
    this.index.set(r.xref, r);
    return r;
  }

  neuePerson(daten) {
    const id = this.#neu('INDI', 'I').xref;
    this.aendern(id, daten);
    return id;
  }

  #setValue(rec, tag, value) {
    const n = find(rec, tag);
    if (!value) { if (n) rec.children.splice(rec.children.indexOf(n), 1); return; }
    if (n) n.value = value; else rec.children.push(node(tag, value));
  }

  #setEvent(rec, tag, { da = false, datum, ort }) {
    let e = find(rec, tag);
    if (!e && !da && !datum && !ort) return;
    if (!e) { e = node(tag); rec.children.push(e); }
    this.#setValue(e, 'DATE', datum);
    this.#setValue(e, 'PLAC', ort);
    if (e.children.length) { if (e.value === 'Y') e.value = ''; } else if (da) e.value = 'Y';
    else drop(rec, (c) => c === e);
  }

  // Ersetzt nur die eigenen Texte. Verweise und Unterfelder bleiben erhalten.
  #setList(rec, tag, lines) {
    const old = all(rec, tag).filter((n) => !isPointer(n.value));
    const next = lines.map(oneLine).filter(Boolean)
      .map((l) => old.find((n) => oneLine(n.value) === l) ?? node(tag, l));
    if (next.length === old.length && next.every((n, i) => n === old[i])) return;
    drop(rec, (c) => old.includes(c));
    rec.children.push(...new Set(next));
  }

  aendern(id, d) {
    const r = this.#rec(id, 'INDI');
    const alt = this.person(id);
    if (!find(r, 'NAME') || d.vorname !== alt.vorname || d.nachname !== alt.nachname) {
      let n = find(r, 'NAME');
      if (!n) { n = node('NAME'); r.children.unshift(n); }
      const suffix = /\/[^/]*\/(.*)$/s.exec(n.value)?.[1] ?? '';
      const clean = (s) => oneLine(s).replaceAll('/', '-');
      n.value = `${clean(d.vorname)} /${clean(d.nachname)}/${suffix}`.trim();
      if (find(n, 'GIVN')) this.#setValue(n, 'GIVN', clean(d.vorname));
      if (find(n, 'SURN')) this.#setValue(n, 'SURN', clean(d.nachname));
    }
    if (d.ehename !== undefined && oneLine(d.ehename) !== alt.ehename) {
      drop(r, (c) => c.tag === '_MARNM' || (c.tag === 'NAME' && /^married$/i.test(find(c, 'TYPE')?.value.trim() ?? '')));
      const n = find(r, 'NAME');
      drop(n, (c) => c.tag === '_MARNM');
      this.#setValue(n, '_MARNM', oneLine(d.ehename).replaceAll('/', '-'));
    }
    if (d.geschlecht !== alt.geschlecht) this.#setValue(r, 'SEX', d.geschlecht);
    this.#setEvent(r, 'BIRT', d.geburt);
    this.#setEvent(r, 'DEAT', d.tod);
    this.#setValue(r, 'OCCU', d.beruf);
    this.#setList(r, 'SOUR', d.quellen);
    this.#setList(r, '_FRAGE', d.fragen);
    this.#setValue(r, '_FOTO', d.foto);
    if (d.foto) this.#setValue(find(r, '_FOTO'), '_KI', d.fotoKi ? 'Y' : '');
  }

  // Personen ohne Foto, zu denen die Datei Bilddateien nennt. Je Bild stehen alle bekannten Pfade zusammen.
  fehlendeFotos() {
    return this.personen().filter((r) => !find(r, '_FOTO')).map((r) => ({
      id: r.xref,
      bilder: all(r, 'OBJE').map((o) => (isPointer(o.value) ? this.index.get(o.value) : o)).filter(Boolean)
        .map((o) => all(o, 'FILE').flatMap((f) => [f.value, ...all(f, '_ALTPATH').map((a) => a.value)]).filter((p) => BILD.test(p.trim())))
        .filter((pfade) => pfade.length),
    })).filter((p) => p.bilder.length);
  }

  // `nr` zählt die eigenen Notizen der Person. Ohne `nr` entsteht eine neue, ein leerer Text löscht.
  setzeNotiz(id, nr, text) {
    const r = this.#rec(id, 'INDI');
    const alt = nr === null ? null : all(r, 'NOTE').filter((n) => !isPointer(n.value) && n.value)[nr];
    if (alt && text) alt.value = text;
    else if (alt) drop(r, (c) => c === alt);
    else if (text) r.children.push(node('NOTE', text));
  }

  neuesDokument(id, titel, daten) {
    const n = node('_DOK', daten, [node('TITL', oneLine(titel))]);
    if (!eingebettet(n, DOKDATEN)) throw new Error('Dieses Dateiformat geht nicht.');
    this.#rec(id, 'INDI').children.push(n);
  }

  dokumentAendern(id, nr, titel) { this.#setValue(all(this.#rec(id, 'INDI'), '_DOK')[nr], 'TITL', oneLine(titel)); }

  dokumentLoeschen(id, nr) {
    const r = this.#rec(id, 'INDI');
    const n = all(r, '_DOK')[nr];
    drop(r, (c) => c === n);
  }

  // Zeichen in allen eingebetteten Fotos und Dokumenten
  anhangGroesse() {
    return this.personen().reduce((s, r) => s + r.children.reduce((t, c) => t + (c.tag === '_DOK' || c.tag === '_FOTO' ? c.value.length : 0), 0), 0);
  }

  setzeFoto(id, foto) { this.#setValue(this.#rec(id, 'INDI'), '_FOTO', foto); }

  eheAendern(famId, ehe) { this.#setEvent(this.#rec(famId, 'FAM'), 'MARR', ehe); }

  #addPartner(fam, id) {
    const sex = this.person(id).geschlecht;
    let tag = sex === 'F' ? 'WIFE' : 'HUSB';
    if (find(fam, tag)) tag = tag === 'HUSB' ? 'WIFE' : 'HUSB';
    fam.children.push(node(tag, id));
  }

  #verbindePartner(famId, id) {
    this.#addPartner(this.#rec(famId, 'FAM'), id);
    this.#rec(id, 'INDI').children.push(node('FAMS', famId));
  }

  #verbindeKind(famId, id) {
    this.#rec(famId, 'FAM').children.push(node('CHIL', id));
    this.#rec(id, 'INDI').children.push(node('FAMC', famId));
  }

  #istVorfahr(gesucht, von) {
    const seen = new Set();
    const queue = [von];
    while (queue.length) {
      const id = queue.pop();
      if (id === gesucht) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...this.elternIds(id));
    }
    return false;
  }

  // Liefert einen Grund, warum die Verbindung nicht geht, sonst null.
  pruefeVerbindung(art, id, andere, famId) {
    if (id === andere) return 'Eine Person kann nicht mit sich selbst verbunden sein.';
    if (art === 'elternteil') {
      if (this.elternIds(id).length >= 2) return 'Diese Person hat schon zwei Eltern.';
      if (andere && this.elternIds(id).includes(andere)) return 'Diese Person ist schon als Elternteil eingetragen.';
      if (andere && this.#istVorfahr(id, andere)) return 'Ein Nachkomme kann nicht Elternteil sein.';
    }
    if (art === 'kind' && andere) {
      if (this.elternFamilie(andere)) return 'Diese Person hat schon Eltern.';
      const eltern = famId ? this.partnerIds(famId) : [id];
      if (eltern.some((e) => this.#istVorfahr(andere, e))) return 'Ein Vorfahr kann nicht Kind sein.';
    }
    if (art === 'geschwister' && andere) {
      if (this.elternFamilie(andere)) return 'Diese Person hat schon Eltern.';
      if (this.elternIds(id).some((e) => this.#istVorfahr(andere, e))) return 'Ein Vorfahr kann nicht Geschwister sein.';
    }
    if (art === 'partner' && andere && this.eigeneFamilien(id).some((f) => f.partner === andere)) {
      return 'Die beiden sind schon verbunden.';
    }
    return null;
  }

  verbinden(art, id, andere, famId = null) {
    const grund = this.pruefeVerbindung(art, id, andere, famId);
    if (grund) throw new Error(grund);
    if (art === 'elternteil' || art === 'geschwister') {
      let f = this.elternFamilie(id);
      if (!f) { f = this.#neu('FAM', 'F').xref; this.#verbindeKind(f, id); }
      if (art === 'elternteil') this.#verbindePartner(f, andere); else this.#verbindeKind(f, andere);
    } else {
      if (!famId) { famId = this.#neu('FAM', 'F').xref; this.#verbindePartner(famId, id); }
      if (art === 'partner') this.#verbindePartner(famId, andere); else this.#verbindeKind(famId, andere);
    }
  }

  // Löst eine Person aus einer Familie. Die Person selbst bleibt bestehen.
  loesen(famId, id) {
    drop(this.#rec(famId, 'FAM'), (c) => ['HUSB', 'WIFE', 'CHIL'].includes(c.tag) && c.value === id);
    drop(this.#rec(id, 'INDI'), (c) => ['FAMC', 'FAMS'].includes(c.tag) && c.value === famId);
    this.#raeumeFamilieAuf(famId);
  }

  #raeumeFamilieAuf(famId) {
    const f = this.#rec(famId, 'FAM');
    if (!f) return;
    const mitglieder = [...this.partnerIds(famId), ...this.kinderIds(famId)];
    const inhalt = f.children.some((c) => !['HUSB', 'WIFE', 'CHIL', 'CHAN'].includes(c.tag));
    if (mitglieder.length > 1 || (mitglieder.length === 1 && inhalt)) return;
    this.#entferne(famId);
  }

  #entferne(id) {
    this.records = this.records.filter((r) => r.xref !== id);
    this.index.delete(id);
    const clean = (n) => { drop(n, (c) => c.value === id); n.children.forEach(clean); };
    this.records.forEach(clean);
  }

  loeschen(id) {
    const fams = [this.elternFamilie(id), ...this.eigeneFamilien(id).map((f) => f.id)].filter(Boolean);
    this.#entferne(id);
    fams.forEach((f) => this.#raeumeFamilieAuf(f));
  }

  // ---------- Forschen ----------
  hinweise(heute = new Date().getFullYear()) {
    const h = { fragen: [], pruefen: [], eltern: [], geburt: [], tod: [] };
    for (const { xref: id } of this.personen()) {
      const p = this.person(id);
      p.fragen.forEach((text) => h.fragen.push({ id, text }));
      const eltern = this.elternIds(id);
      if (eltern.length < 2) h.eltern.push({ id, text: eltern.length ? 'Ein Elternteil fehlt' : 'Eltern unbekannt' });
      const fehlt = [!p.geburt.datum && 'Datum', !p.geburt.ort && 'Ort'].filter(Boolean);
      if (fehlt.length) h.geburt.push({ id, text: `${fehlt.join(' und ')} der Geburt ${fehlt.length > 1 ? 'fehlen' : 'fehlt'}` });
      const g = comparableYear(p.geburt.datum);
      const t = comparableYear(p.tod.datum);
      if (p.tod.da && !p.tod.datum) h.tod.push({ id, text: 'Todesdatum fehlt' });
      else if (!p.tod.da && !p.begraebnis.da && g && heute - g > 105) h.tod.push({ id, text: `Geboren ${g}, aber kein Tod eingetragen` });
      if (g && t && t < g) h.pruefen.push({ id, text: `Tod (${t}) liegt vor der Geburt (${g})` });
      if (g && t && t - g > 110) h.pruefen.push({ id, text: `Wäre ${t - g} Jahre alt geworden` });
      for (const e of eltern) {
        const el = this.person(e);
        const eg = comparableYear(el.geburt.datum);
        const et = comparableYear(el.tod.datum);
        if (g && eg && g - eg < 13) h.pruefen.push({ id, text: g < eg ? `Geboren ${g}, vor ${el.name} (${eg})` : `${el.name} war bei der Geburt erst ${g - eg}` });
        else if (g && eg && el.geschlecht === 'F' && g - eg > 55) h.pruefen.push({ id, text: `Mutter ${el.name} war bei der Geburt schon ${g - eg}` });
        if (g && et && g > et + (el.geschlecht === 'F' ? 0 : 1)) h.pruefen.push({ id, text: `Geboren ${g}, nach dem Tod von ${el.name} (${et})` });
      }
      for (const f of this.eigeneFamilien(id)) {
        const m = comparableYear(f.ehe.datum);
        if (m && g && m - g < 14) h.pruefen.push({ id, text: `Heirat ${m} passt nicht zur Geburt ${g}` });
        if (m && t && m > t) h.pruefen.push({ id, text: `Heirat ${m} liegt nach dem Tod ${t}` });
      }
    }
    return h;
  }
}
