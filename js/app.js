import { decode } from './gedcom.js';
import { istAhnenblatt, liesAhnenblatt, pruefbericht } from './ahnenblatt.js';
import { toGerman, toGedcom, year } from './datum.js';
import { Stammbaum, BILD } from './modell.js';
import { ordneZu } from './fotos.js';
import { berechne, rund, W, H } from './layout.js';
import { berechneAlle } from './gesamt.js';
import { laden, speichern } from './speicher.js';

const $ = (id) => document.getElementById(id);

// Baut Elemente immer über textContent. Text aus Dateien wird nie als HTML gelesen.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

const z = {
  baum: null, dateiname: 'stammbaum.ged', gesichert: true, mitte: null, wahl: null,
  ansicht: 'baum', richtung: 'alle', nah: false, generationen: 4, suche: '', blick: null, verlauf: [],
};

let statusTimer;
function melde(text, lang = false) {
  clearTimeout(statusTimer);
  $('status').textContent = text;
  if (!lang) statusTimer = setTimeout(() => { $('status').textContent = ''; }, 5000);
}

// ---------- Speichern ----------
let laufend = Promise.resolve();
let wartend = null;
// Während ein Stand geschrieben wird, sammeln sich weitere Änderungen zu einem einzigen Schreibvorgang.
function merken() {
  wartend ??= laufend.then(() => { wartend = null; laufend = schreibe(); return laufend; });
  return wartend;
}
async function schreibe() {
  try {
    await speichern({ text: z.baum.alsText(), dateiname: z.dateiname, gesichert: z.gesichert, mitte: z.mitte });
  } catch (e) {
    melde(e.message === 'KONFLIKT'
      ? 'Nicht gespeichert: Der Stammbaum wurde in einem anderen Fenster geändert. Bitte lade diese Seite neu.'
      : 'Der Browser konnte nicht speichern. Bitte tippe auf „Sichern“.', true);
  }
}

function aendere(tun) {
  const vorher = { baum: z.baum.kopie(), mitte: z.mitte, wahl: z.wahl, gesichert: z.gesichert };
  try {
    tun();
  } catch (e) {
    z.baum = vorher.baum;
    throw e;
  }
  z.verlauf.push(vorher);
  if (z.verlauf.length > 20) z.verlauf.shift();
  z.gesichert = false;
  zeichne();
  merken();
}

function rueckgaengig() {
  const v = z.verlauf.pop();
  if (!v) return;
  Object.assign(z, { baum: v.baum, mitte: v.mitte, wahl: v.wahl, gesichert: v.gesichert });
  zeichne();
  merken();
  melde('Letzte Änderung zurückgenommen.');
}

function uebernimm(baum, dateiname, gesichert, mitte) {
  const personen = baum.personen();
  Object.assign(z, {
    baum, dateiname, gesichert, verlauf: [], blick: null, ansicht: 'baum', suche: '', wahl: null,
    mitte: [mitte, baum.mitte].find((m) => baum.hatPerson(m)) ?? personen[0]?.xref ?? null,
  });
  zeichne();
}

async function darfErsetzen() {
  if (!z.baum?.personen().length || z.gesichert) return true;
  return frage('Stammbaum ersetzen?', 'Du hast Änderungen, die noch in keiner Datei gesichert sind. Sie gehen verloren.', 'Ersetzen');
}

// Dateien aus iCloud kommen manchmal erst beim zweiten Versuch an.
async function liesBytes(file) {
  try { return new Uint8Array(await file.arrayBuffer()); } catch {
    await new Promise((r) => setTimeout(r, 1500));
    return new Uint8Array(await file.arrayBuffer());
  }
}

// Liefert true, wenn der Stammbaum geladen ist.
async function oeffne(file, mitFotos = false) {
  if (!file) return false;
  let bytes;
  try { bytes = await liesBytes(file); } catch {
    await hinweis('Der Browser kann die Datei nicht lesen', 'Der Inhalt ist noch nicht angekommen, über das Format sagt das nichts. Das passiert zum Beispiel, wenn die Datei nur in iCloud oder auf einem Netzlaufwerk liegt, wenn ein anderes Programm sie geöffnet hat oder wenn es ein Ordner ist. Schließe das andere Programm, kopiere die Datei auf den Schreibtisch und öffne die Kopie.');
    return false;
  }
  // Entscheidend ist der Inhalt. Eine .bak-Datei kann GEDCOM oder das Ahnenblatt-Format enthalten.
  const ahn = istAhnenblatt(bytes);
  let baum;
  let unklar = 0;
  try {
    if (ahn) {
      const gelesen = liesAhnenblatt(bytes);
      unklar = gelesen.unklar;
      baum = new Stammbaum(gelesen.records);
    } else baum = Stammbaum.ausText(decode(bytes));
    if (!baum.personen().length) throw new Error('OpenKin findet darin keine Personen.');
  } catch (e) {
    await hinweis('Die Datei lässt sich nicht öffnen', `${e.message} Öffne sie in dem Programm, mit dem du sie erstellt hast, zum Beispiel in Ahnenblatt. Exportiere den Stammbaum dort als GEDCOM (.ged). Diese Datei kannst du dann hier öffnen.`);
    return false;
  }
  if (!await darfErsetzen()) return false;
  uebernimm(baum, file.name.replace(/(\.(ged|bak|ahn))*$/i, '.ged'), true);
  await merken();
  navigator.storage?.persist?.();
  melde(`${baum.personen().length} Personen geladen.`);
  if (ahn) await hinweis('Ahnenblatt-Datei gelesen', `Personen: ${baum.personen().length}, Familien: ${baum.familien().length}. ${unklar ? `Nicht lesbare Stellen: ${unklar}. Dort können Angaben fehlen. ` : ''}Vergleiche die Anzahl mit Ahnenblatt und behalte das Original. „Sichern“ legt eine neue GEDCOM-Datei (.ged) an.`, unklar > 0 && h('details', {}, h('summary', {}, 'Prüfbericht für die Fehlersuche'), h('p', {}, 'Der Bericht beschreibt den Aufbau der Datei. Buchstaben sind durch a ersetzt, Ziffern durch 9. Einzelne Zahlenwerte können sichtbar bleiben, Namen und Texte nicht.'), h('textarea', { readOnly: true, rows: 8, value: pruefbericht(bytes), 'aria-label': 'Prüfbericht', onfocus: (e) => e.target.select() })));
  if (ahn && !mitFotos && z.baum.fehlendeFotos().length) await fragNachFotos();
  return true;
}

const istBild = (f) => f.type.startsWith('image/') || BILD.test(f.name);
const alsBilder = (files) => [...files].filter(istBild).map((file) => ({ file, pfad: file.webkitRelativePath || file.name }));

// Ahnenblatt speichert nur die Pfade der Bilder. Die Bilder selbst muss man einmal dazugeben.
async function fragNachFotos() {
  const zahl = z.baum.fehlendeFotos().length;
  const bilder = await dialog('Fotos dazuladen', h('p', {}, `Bei ${zahl} ${zahl === 1 ? 'Person nennt' : 'Personen nennt'} die Datei ein Foto, enthält es aber nicht. Wähle den Ordner mit deinen Fotos aus oder ziehe ihn später in dieses Fenster. OpenKin ordnet die Bilder über den Dateinamen zu und speichert sie verkleinert im Stammbaum. Die Bilder verlassen dein Gerät nicht.`), (zu) => {
    const waehle = (ordner) => {
      const i = h('input', { type: 'file', multiple: true, webkitdirectory: ordner, accept: ordner ? undefined : 'image/*', onchange: () => zu(alsBilder(i.files)) });
      i.hidden = true;
      document.querySelector('dialog[open]').append(i); // Safari vergisst sonst die Auswahl.
      i.click();
    };
    return [
      h('button', { type: 'button', className: 'wort', onclick: () => zu(null) }, 'Später'),
      h('button', { type: 'button', className: 'wort', onclick: () => waehle(false) }, 'Bilder auswählen'),
      h('button', { type: 'button', className: 'voll', onclick: () => waehle(true) }, 'Ordner auswählen'),
    ];
  });
  if (bilder) await ladeFotos(bilder);
}

async function ladeFotos(bilder) {
  const baum = z.baum;
  const { gefunden, offen } = ordneZu(baum.fehlendeFotos(), bilder);
  const fertig = [];
  const kaputt = [];
  const weitere = [];
  for (const { id, files } of gefunden) {
    melde(`Foto ${fertig.length + kaputt.length + 1} von ${gefunden.length} …`, true);
    let foto = '';
    for (const f of new Set(files)) {
      try { if (foto) weitere.push({ id, titel: ohneEndung(f.name), daten: await alsDokument(f) }); else foto = await verkleinere(f); } catch { /* nächstes Bild versuchen */ }
    }
    if (foto) fertig.push({ id, foto }); else kaputt.push({ id, name: files[0].name });
  }
  melde('');
  if (z.baum !== baum) { melde('Der Stammbaum hat sich geändert. Bitte lade die Fotos noch einmal.'); return; }
  const passt = passtNoch(weitere);
  if (fertig.length) aendere(() => {
    fertig.forEach((f) => z.baum.setzeFoto(f.id, f.foto));
    if (passt) weitere.forEach((d) => z.baum.neuesDokument(d.id, d.titel, d.daten));
  });
  const rest = [...offen.map((o) => [o.id, `${o.name}: ${o.unklar ? 'mehrere Bilder mit diesem Namen' : 'nicht dabei'}`]), ...kaputt.map((k) => [k.id, `${k.name}: Der Browser kann das Bild nicht lesen`])];
  await hinweis(fertig.length ? 'Fotos eingetragen' : 'Keine Fotos eingetragen',
    [`${fertig.length} ${fertig.length === 1 ? 'Person hat' : 'Personen haben'} jetzt ein Foto.`, fertig.length && '„Sichern“ legt sie mit in die Datei.', weitere.length && (passt ? `${weitere.length} weitere Bilder stehen bei den Personen unter „Dokumente“.` : 'Weitere Bilder derselben Personen haben keinen Platz mehr.')].filter(Boolean).join(' '),
    rest.length > 0 && h('details', {}, h('summary', {}, `Noch ohne Foto (${rest.length})`), h('ul', {}, rest.map(([id, t]) => h('li', {}, `${z.baum.person(id).name}, ${t}`)))));
}

// ---------- Dokumente und Notizen ----------
const istPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const ohneEndung = (name) => name.replace(/\.[^.]+$/, '');
const MAX_PDF = 15e6;
const MAX_GESAMT = 150e6;
const passtNoch = (neu) => z.baum.anhangGroesse() + neu.reduce((s, d) => s + d.daten.length, 0) <= MAX_GESAMT;

async function alsDokument(file) {
  if (!istPdf(file)) {
    try { return await verkleinere(file, 2000, 0.85); } catch { throw new Error('Der Browser kann dieses Bild nicht lesen.'); }
  }
  if (file.size > MAX_PDF) throw new Error('Das PDF ist größer als 15 MB.');
  const bytes = await liesBytes(file).catch(() => { throw new Error('Der Browser kann die Datei nicht lesen.'); });
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).indexOf('%PDF-') < 0) throw new Error('Das ist kein gültiges PDF.');
  return new Promise((ok, nein) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => nein(new Error('Der Browser kann die Datei nicht lesen.'));
    r.readAsDataURL(new Blob([bytes], { type: 'application/pdf' }));
  });
}

async function haengeAn(id, files) {
  const baum = z.baum;
  const neu = [];
  const fehler = [];
  for (const f of files) {
    melde(`${f.name} wird hinzugefügt …`, true);
    try {
      if (!istBild(f) && !istPdf(f)) throw new Error('Nur Bilder und PDF-Dateien gehen.');
      neu.push({ titel: ohneEndung(f.name), daten: await alsDokument(f) });
    } catch (e) { fehler.push(`${f.name}: ${e.message}`); }
  }
  melde('');
  if (z.baum !== baum || !baum.hatPerson(id)) { melde('Der Stammbaum hat sich geändert. Bitte füge das Dokument noch einmal hinzu.'); return; }
  if (neu.length && !passtNoch(neu)) { await hinweis('Kein Platz mehr', 'Fotos und Dokumente dürfen zusammen etwa 110 MB groß sein. Sonst lässt sich der Stammbaum auf dem iPhone nicht mehr zuverlässig öffnen.'); return; }
  if (neu.length) {
    aendere(() => neu.forEach((d) => z.baum.neuesDokument(id, d.titel, d.daten)));
    melde(`${neu.length === 1 ? 'Dokument' : `${neu.length} Dokumente`} bei ${z.baum.person(id).name} hinzugefügt.`);
  }
  if (fehler.length) await hinweis('Nicht hinzugefügt', '', h('ul', {}, fehler.map((t) => h('li', {}, t))));
}

function waehleDokumente(id) {
  const i = h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf,.pdf', hidden: true, 'aria-label': 'Dokumente wählen', onchange: () => { haengeAn(id, [...i.files]); i.remove(); }, oncancel: () => i.remove() });
  document.body.append(i);
  i.click();
}

async function zeigeDokument(id, d) {
  const datei = new Blob([Uint8Array.from(atob(d.daten.slice(d.daten.indexOf(',') + 1)), (c) => c.charCodeAt(0))], { type: d.pdf ? 'application/pdf' : /^data:([^;]+)/.exec(d.daten)[1] });
  const url = URL.createObjectURL(datei);
  const danach = (tun) => () => { document.querySelector('dialog[open]').close(); aendere(tun); };
  await formular('Dokument', [
    !d.pdf && h('img', { className: 'breit dokument', src: d.daten, alt: d.titel }),
    feld('Titel', 'titel', d.titel, { breit: true }),
    h('div', { className: 'breit reihe' },
      h('a', { className: 'wort', href: url, target: '_blank', rel: 'noopener' }, d.pdf ? 'PDF öffnen' : 'In voller Größe öffnen'),
      h('a', { className: 'wort', href: url, download: `${d.titel.replace(/[\\/:*?"<>|]/g, '-')}.${d.pdf ? 'pdf' : /^data:image\/(\w+)/.exec(d.daten)[1].replace('jpeg', 'jpg')}` }, 'Herunterladen'),
      !d.pdf && h('button', { type: 'button', className: 'wort', onclick: async () => {
        const foto = await verkleinere(datei);
        danach(() => z.baum.setzeFoto(id, foto))();
      } }, 'Als Foto der Person verwenden'),
      h('button', { type: 'button', className: 'wort gefahr', onclick: danach(() => z.baum.dokumentLoeschen(id, d.nr)) }, 'Entfernen')),
  ], 'Speichern', (fd) => {
    const titel = String(fd.get('titel')).trim();
    if (titel !== d.titel) aendere(() => z.baum.dokumentAendern(id, d.nr, titel));
  });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const notiere = (id, nr, text = '') => formular(nr === null ? 'Neue Notiz' : 'Notiz bearbeiten', [
  feld('Notiz', 'text', text, { zeilen: 10, breit: true, hilfe: nr === null ? '' : 'Ein leeres Feld löscht die Notiz.' }),
], 'Speichern', (fd) => {
  const neu = String(fd.get('text')).replace(/\r\n?/g, '\n').trim();
  if (nr === null && !neu) throw new Error('Bitte schreib etwas in das Feld.');
  if (neu !== text.trim()) aendere(() => z.baum.setzeNotiz(id, nr, neu));
});

// Nimmt Stammbaum-Dateien, einzelne Bilder und ganze Ordner an, auch zusammen.
async function nimmAn(eintraege, files) {
  const bilder = [];
  const lies = async (e) => {
    if (e.isFile) {
      if (BILD.test(e.name)) bilder.push({ pfad: e.fullPath, file: await new Promise((ok, nein) => e.file(ok, nein)) });
      return;
    }
    const leser = e.createReader();
    for (let teil; (teil = await new Promise((ok, nein) => leser.readEntries(ok, nein))).length;) for (const kind of teil) await lies(kind);
  };
  const ordner = eintraege.filter((e) => e?.isDirectory);
  const einzeln = [...files].filter((f) => !ordner.some((o) => o.name === f.name));
  const person = z.baum && z.ansicht === 'baum' && z.wahl;
  if (person && einzeln.length && !ordner.length && einzeln.every((f) => istBild(f) || istPdf(f))) { await haengeAn(person, einzeln); return; }
  const daten = einzeln.find((f) => !istBild(f) && !istPdf(f));
  if (daten && !await oeffne(daten, ordner.length > 0 || einzeln.length > 1)) return;
  try { for (const o of ordner) await lies(o); } catch {
    await hinweis('Der Ordner lässt sich nicht lesen', 'Liegt er in iCloud oder auf einem Netzlaufwerk, kopiere ihn auf den Schreibtisch und versuche es noch einmal.');
    return;
  }
  bilder.push(...alsBilder(einzeln));
  if (bilder.length && z.baum?.fehlendeFotos().length) await ladeFotos(bilder);
  else if (bilder.length || einzeln.some(istPdf)) await hinweis('Zu wem gehört das?', z.baum ? 'Tippe zuerst im Baum eine Person an. Ziehe die Datei dann noch einmal in das Fenster.' : 'Öffne zuerst einen Stammbaum und tippe dort eine Person an.');
  else if (ordner.length) await hinweis('Keine Bilder gefunden', 'In diesem Ordner liegen keine Bilder.');
}

async function beispiel() {
  let baum;
  try { baum = await holeBeispiel(); } catch { melde('Die Beispielfamilie konnte nicht geladen werden.'); return; }
  if (!await darfErsetzen()) return;
  uebernimm(baum, 'beispielfamilie.ged', true);
  merken();
}

// "familie-2026-12-24-1103.ged": So bleiben ältere Stände erhalten.
function standName() {
  const n = new Date();
  const zwei = (x) => String(x).padStart(2, '0');
  const stamm = z.dateiname.replace(/\.ged$/i, '').replace(/-\d{4}-\d\d-\d\d-\d{4}$/, '');
  return `${stamm}-${n.getFullYear()}-${zwei(n.getMonth() + 1)}-${zwei(n.getDate())}-${zwei(n.getHours())}${zwei(n.getMinutes())}.ged`;
}

async function sichern() {
  z.baum.mitte = z.mitte;
  const inhalt = '\ufeff' + z.baum.alsText();
  const datei = new File([inhalt], standName(), { type: 'text/plain' });
  // Auf iPhone und iPad führt das Teilen-Menü direkt zu „In Dateien sichern“.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [datei] })) {
    try { await navigator.share({ files: [datei] }); } catch (e) {
      if (e.name === 'AbortError') return;
      ladeHerunter(datei);
    }
  } else ladeHerunter(datei);
  z.gesichert = true;
  zeichneLeiste();
  merken();
  melde(`${datei.name} gesichert. Zum Laden ziehst du die Datei in dieses Fenster.`);
}

function ladeHerunter(datei) {
  const url = URL.createObjectURL(new Blob([datei], { type: 'application/octet-stream' }));
  const a = h('a', { href: url, download: datei.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------- Dialoge ----------
function dialog(titel, inhalt, knoepfe) {
  return new Promise((ok) => {
    let ergebnis = null;
    const schliessen = (wert) => { ergebnis = wert; d.close(); };
    const d = h('dialog', { 'aria-labelledby': 'dialogtitel' }, h('h2', { id: 'dialogtitel' }, titel), h('div', { className: 'dialoginhalt' }, inhalt), h('div', { className: 'fuss' }, knoepfe(schliessen)));
    d.addEventListener('close', () => { d.remove(); ok(ergebnis); });
    document.body.append(d);
    d.showModal();
  });
}
const frage = (titel, text, ja) => dialog(titel, h('p', {}, text), (zu) => [
  h('button', { type: 'button', className: 'wort', autofocus: true, onclick: () => zu(false) }, 'Abbrechen'),
  h('button', { type: 'button', className: 'voll', onclick: () => zu(true) }, ja),
]);
const hinweis = (titel, text, mehr) => dialog(titel, [h('p', {}, text), mehr], (zu) => [
  h('button', { type: 'button', className: 'voll', autofocus: true, onclick: () => zu(true) }, 'Verstanden'),
]);

// Zeigt ein Formular. `fertig` darf mit einem Fehler abbrechen, dann bleibt es offen.
function formular(titel, felder, knopf, fertig) {
  const fehler = h('p', { className: 'fehler', role: 'alert' });
  let geaendert = false;
  const form = h('form', { noValidate: true, oninput: () => { geaendert = true; } }, h('div', { className: 'felder' }, felder), fehler);
  const p = dialog(titel, form, (zu) => {
    const absenden = (ev) => {
      ev?.preventDefault();
      try { fertig(new FormData(form)); zu(true); } catch (e) { fehler.textContent = e.message; }
    };
    form.addEventListener('submit', absenden);
    return [
      h('button', { type: 'button', className: 'wort', onclick: () => zu(false) }, 'Abbrechen'),
      h('button', { type: 'button', className: 'voll', onclick: absenden }, knopf),
    ];
  });
  form.closest('dialog').addEventListener('cancel', (ev) => {
    if (!geaendert) return;
    ev.preventDefault();
    fehler.textContent = 'Du hast etwas geändert. Tippe auf „Abbrechen“, um es zu verwerfen.';
  });
  return p;
}

const feld = (label, name, value = '', extra = {}) => h('label', { className: extra.breit ? 'breit' : '' }, label,
  extra.zeilen ? h('textarea', { name, value, rows: extra.zeilen }) : h('input', { name, value, autocomplete: 'off', placeholder: extra.platz ?? '', autofocus: extra.fokus }),
  extra.hilfe && h('small', {}, extra.hilfe));
const auswahl = (label, name, optionen, wert, breit = false) => h('label', { className: breit ? 'breit' : '' }, label,
  h('select', { name }, optionen.map(([v, t]) => h('option', { value: v, selected: v === wert }, t))));

// Behält die Schreibweise der Datei, wenn das Datum nicht geändert wurde.
const datumLesen = (eingabe, alt = '') => (eingabe.trim() === toGerman(alt) ? alt : toGedcom(eingabe));

async function verkleinere(file, groesse = 480, guete = 0.8) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const f = Math.min(1, groesse / Math.max(img.naturalWidth, img.naturalHeight));
    const c = h('canvas', { width: Math.round(img.naturalWidth * f), height: Math.round(img.naturalHeight * f) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; // Durchsichtige Stellen würden sonst schwarz.
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', guete);
  } finally { URL.revokeObjectURL(url); }
}

function personFormular(titel, id, vorgabe, fertig) {
  const p = id ? z.baum.person(id) : null;
  let foto = p?.foto ?? '';
  const bild = h('img', { className: 'bild', alt: 'Foto', src: foto || undefined, hidden: !foto });
  const weg = h('button', { type: 'button', className: 'wort', hidden: !foto, onclick: () => zeigeFoto('') }, 'Foto entfernen');
  const ki = h('label', { className: 'haken', hidden: !foto }, h('input', { type: 'checkbox', name: 'ki', checked: p?.fotoKi ?? false }), 'Mit KI erzeugt oder verändert');
  const zeigeFoto = (f) => { foto = f; bild.hidden = weg.hidden = ki.hidden = !f; if (f) bild.src = f; else bild.removeAttribute('src'); };
  const fotoFehler = h('small', { role: 'alert' });
  const nimmFoto = async (file) => {
    if (!file) return;
    fotoFehler.textContent = '';
    try {
      zeigeFoto(await verkleinere(file));
      ki.firstChild.checked = false;
    } catch { fotoFehler.textContent = 'Dieses Bild kann der Browser nicht lesen.'; }
  };
  const wahl = h('input', { type: 'file', accept: 'image/*', onchange: () => nimmFoto(wahl.files[0]) });
  const eigene = (liste) => liste?.filter((t) => t.eigen).map((t) => t.text.replace(/\s+/g, ' ').trim()).join('\n') ?? '';
  const block = (name, ...f) => h('fieldset', { className: 'breit' }, h('legend', {}, name), f);
  const datumHilfe = 'z. B. 12.03.1890, 1890, um 1890, vor 1900';
  return formular(titel, [
    feld('Vornamen', 'vorname', p?.vorname, { fokus: true }),
    feld('Geburtsname', 'nachname', p?.nachname ?? vorgabe.nachname),
    feld('Letzter Nachname, falls anders', 'ehename', p?.ehename, { hilfe: 'Zum Beispiel nach der Heirat. Dieser Name steht im Baum.' }),
    auswahl('Geschlecht', 'geschlecht', [['', 'Unbekannt'], ['F', 'Weiblich'], ['M', 'Männlich']], p?.geschlecht ?? vorgabe.geschlecht ?? ''),
    feld('Beruf', 'beruf', p?.beruf[0]),
    block('Leben', feld('Geboren am', 'gdatum', toGerman(p?.geburt.datum), { hilfe: datumHilfe }),
    feld('Geburtsort', 'gort', p?.geburt.ort),
    feld('Gestorben am', 'tdatum', toGerman(p?.tod.datum)),
    feld('Sterbeort', 'tort', p?.tod.ort),
    h('label', { className: 'haken breit' }, h('input', { type: 'checkbox', name: 'tot', checked: p?.tod.da ?? false }), 'Verstorben, auch wenn das Datum fehlt')),
    h('fieldset', { className: 'breit', ondrop: (e) => { e.preventDefault(); nimmFoto(e.dataTransfer.files[0]); } }, h('legend', {}, 'Foto'),
      h('div', { className: 'breit reihe' }, bild, h('label', {}, 'Bild wählen oder hierher ziehen', wahl, fotoFehler), ki, weg)),
    block('Forschung', feld('Quellen', 'quellen', eigene(p?.quellen), { zeilen: 2, breit: true, hilfe: 'Eine Quelle pro Zeile, z. B. Kirchenbuch Musterdorf 1890, Seite 12' }),
    feld('Offene Fragen', 'fragen', p?.fragen.join('\n'), { zeilen: 2, breit: true, hilfe: 'Eine Frage pro Zeile. Sie erscheinen unter „Forschen“.' })),
  ], 'Speichern', (fd) => {
    const w = (n) => String(fd.get(n) ?? '').trim();
    if (!w('vorname') && !w('nachname')) throw new Error('Bitte gib einen Vornamen oder Nachnamen ein.');
    fertig({
      vorname: w('vorname'), nachname: w('nachname'), ehename: w('ehename'), geschlecht: w('geschlecht'), beruf: w('beruf'),
      geburt: { da: p?.geburt.da, datum: datumLesen(w('gdatum'), p?.geburt.datum), ort: w('gort') },
      tod: { da: fd.has('tot'), datum: datumLesen(w('tdatum'), p?.tod.datum), ort: w('tort') },
      quellen: w('quellen').split('\n'), fragen: w('fragen').split('\n'), foto, fotoKi: fd.has('ki'),
    });
  });
}

const bearbeite = (id) => personFormular('Person bearbeiten', id, {}, (d) => aendere(() => z.baum.aendern(id, d)));

function neuePerson() {
  return personFormular('Neue Person', null, {}, (d) => aendere(() => {
    z.wahl = z.baum.neuePerson(d);
    z.mitte = z.wahl;
    z.blick = null;
  }));
}

const lebt = (p) => !p.tod.da && !p.begraebnis.da;
const beschrifte = (id, baum = z.baum) => {
  const p = baum.person(id);
  return [p.name, p.ehename && p.nachname && `geb. ${p.nachname}`, p.jahre].filter(Boolean).join(', ');
};
const sortiert = () => z.baum.personen().map((r) => z.baum.person(r.xref))
  .sort((a, b) => a.zuletzt.localeCompare(b.zuletzt, 'de') || a.vorname.localeCompare(b.vorname, 'de'));

async function verwandte(art, id) {
  const p = z.baum.person(id);
  const fams = z.baum.eigeneFamilien(id);
  const familien = fams.map((f) => [f.id, f.partner ? `mit ${beschrifte(f.partner)}` : 'anderer Elternteil unbekannt']);
  const titel = { elternteil: 'Elternteil', partner: 'Partner', kind: 'Kind', geschwister: 'Geschwister' }[art];
  const grund = art === 'elternteil' && z.baum.pruefeVerbindung(art, id, null);
  if (grund) { hinweis('Das geht nicht', grund); return; }
  let plan = null;
  await formular(`${titel} für ${p.name}`, [
    auswahl('Wer?', 'wer', [['', 'Neue Person anlegen'], ...sortiert().filter((x) => x.id !== id).map((x) => [x.id, beschrifte(x.id)])], '', true),
    art === 'kind' && fams.length > 0 && auswahl('Aus welcher Beziehung?', 'fam', [...familien, ['', 'anderer Elternteil unbekannt (neu)']], fams[0].id, true),
    art === 'partner' && fams.some((f) => !f.partner) && auswahl('Welche Beziehung?', 'fam',
      [...fams.filter((f) => !f.partner).map((f) => [f.id, `Elternteil von ${f.kinder.map((k) => z.baum.person(k).vorname).join(', ') || 'noch keinen Kindern'}`]), ['', 'Neue Beziehung']], fams.find((f) => !f.partner).id, true),
  ], 'Weiter', (fd) => {
    plan = { wer: fd.get('wer'), fam: fd.get('fam') || null };
    if (plan.wer) aendere(() => z.baum.verbinden(art, id, plan.wer, plan.fam));
  });
  if (!plan || plan.wer) return;
  const eltern = z.baum.elternIds(id).map((e) => z.baum.person(e));
  const vorgabe = {
    elternteil: { nachname: eltern.length ? '' : p.nachname, geschlecht: eltern[0] ? { M: 'F', F: 'M' }[eltern[0].geschlecht] : 'M' },
    partner: { nachname: '', geschlecht: { M: 'F', F: 'M' }[p.geschlecht] },
    kind: { nachname: p.geschlecht === 'M' ? p.zuletzt : z.baum.person(fams.find((f) => f.id === plan.fam)?.partner)?.zuletzt ?? p.zuletzt },
    geschwister: { nachname: p.nachname },
  }[art];
  await personFormular(`${titel} für ${p.name}`, null, vorgabe, (d) => aendere(() => z.baum.verbinden(art, id, z.baum.neuePerson(d), plan.fam)));
}

function heirat(f) {
  formular('Heirat', [
    feld('Datum', 'datum', toGerman(f.ehe.datum), { fokus: true }), feld('Ort', 'ort', f.ehe.ort),
    h('label', { className: 'haken breit' }, h('input', { type: 'checkbox', name: 'da', checked: f.ehe.da }), 'Verheiratet, auch wenn das Datum fehlt'),
  ], 'Speichern', (fd) => aendere(() => z.baum.eheAendern(f.id, { da: fd.has('da'), datum: datumLesen(fd.get('datum'), f.ehe.datum), ort: fd.get('ort').trim() })));
}

async function loesche(id) {
  const p = z.baum.person(id);
  if (!await frage(`${p.name} löschen?`, 'Die Person und ihre Verbindungen verschwinden aus dem Stammbaum. „Rückgängig“ holt sie zurück, solange das Fenster offen ist.', 'Löschen')) return;
  const nachbar = [...z.baum.elternIds(id), ...z.baum.eigeneFamilien(id).flatMap((f) => [f.partner, ...f.kinder])].find(Boolean);
  aendere(() => {
    z.baum.loeschen(id);
    z.wahl = null;
    if (!z.baum.hatPerson(z.mitte)) { z.mitte = nachbar ?? z.baum.personen()[0]?.xref ?? null; z.blick = null; }
  });
}

// ---------- Anzeige ----------
function zeichneLeiste() {
  const da = !!z.baum;
  $('ansichten').hidden = $('sichern').hidden = !da;
  $('rueckgaengig').hidden = !z.verlauf.length;
  $('sichern').textContent = z.gesichert ? 'Sichern' : 'Sichern •';
  $('sichern').title = z.gesichert ? '' : 'Es gibt Änderungen, die noch in keiner Datei stehen.';
  for (const b of $('ansichten').children) {
    if (b.dataset.ansicht === z.ansicht) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}

function zeichne() {
  zeichneLeiste();
  if (!z.baum) zeichneStart();
  else if (!z.baum.personen().length) {
    zeigeStart('Neuer Stammbaum', 'Lege zuerst eine Person an. Danach fügst du Eltern, Partner und Kinder hinzu.',
      [h('button', { type: 'button', className: 'voll', onclick: neuePerson }, 'Erste Person anlegen')]);
  } else ({ baum: zeichneBaum, liste: zeichneListe, forschen: zeichneForschen })[z.ansicht]();
  zeichneDetail();
}

// Acht Fäden laufen paarweise zusammen, bis einer übrig bleibt.
function startbild() {
  const svg = s('svg', { viewBox: '0 0 1200 400', preserveAspectRatio: 'xMidYMax slice', 'aria-hidden': 'true' });
  const farben = [0, 1, 2, 3, 4, 5, 6, 7];
  const x = (stufe, i) => 600 + (i - (8 / 2 ** stufe - 1) / 2) * 46 * 2 ** stufe;
  farben.forEach((f, i) => {
    const p = [[x(0, i), -400]];
    for (let st = 1; st <= 3; st++) {
      const y = st * 105 - 30;
      // Gebündelte Fäden laufen nebeneinander weiter.
      const versatz = ((i % 2 ** st) - (2 ** st - 1) / 2) * 11;
      const ziel = x(st, Math.floor(i / 2 ** st)) + versatz;
      p.push([p.at(-1)[0], y + Math.abs(versatz)], [ziel, y + Math.abs(versatz)]);
    }
    p.push([p.at(-1)[0], 400]);
    svg.append(s('path', { class: `faden l${f}`, d: rund(p, 26)}));
  });
  return svg;
}

function zeigeStart(titel, text, knoepfe, ...mehr) {
  $('inhalt').replaceChildren(h('div', { className: `start ${mehr.length ? '' : 'allein'}` }, startbild(), h('div', { className: 'text' },
    h('h2', {}, titel), h('p', {}, text), h('div', { className: 'reihe' }, knoepfe)), ...mehr));
}

const holeBeispiel = async () => {
  const res = await fetch('beispiel/beispielfamilie.ged');
  if (!res.ok) throw new Error('Beispiel fehlt');
  return Stammbaum.ausText(decode(await res.arrayBuffer()));
};

async function zeichneStart() {
  const waehle = () => $('datei').click();
  const bilder = [h('div'), h('div'), h('div')];
  const funktion = (name, text, bild) => h('section', {}, h('div', {}, h('h3', {}, name), h('p', {}, text)), bild);
  zeigeStart('Stammbaum im Browser bearbeiten',
    'OpenKin zeigt und bearbeitet Stammbäume auf Mac, Windows, iPhone und iPad. Es öffnet Dateien aus Ahnenblatt (.ahn) und GEDCOM-Dateien (.ged).', [
      h('button', { type: 'button', className: 'voll', onclick: waehle }, 'Datei öffnen'),
      h('button', { type: 'button', className: 'wort', onclick: beispiel }, 'Beispielfamilie ansehen'),
      h('button', { type: 'button', className: 'wort', onclick: () => { uebernimm(Stammbaum.leer(), 'stammbaum.ged', true); merken(); } }, 'Neuen Stammbaum anlegen'),
    ], h('div', { className: 'funktionen' },
      funktion('Stammbaum ansehen', 'Alle Personen auf einmal, oder nur Vorfahren und Nachkommen einer Person. Jede Familienlinie hat eine eigene Farbe.', bilder[0]),
      funktion('Personen, Fotos und Dokumente', 'Lebensdaten, Orte, Berufe, Fotos, Notizen und Quellen. Dazu Urkunden als Bild oder PDF.', bilder[1]),
      funktion('Lücken finden', 'OpenKin listet fehlende Angaben, unstimmige Jahreszahlen und offene Fragen auf.', bilder[2]),
      funktion('Stand sichern und laden', '„Sichern“ legt den aktuellen Stand mit allen Fotos und Dokumenten als Datei ab. Zum Weiterarbeiten ziehst du die Datei in dieses Fenster, auch auf einem anderen Gerät.',
        h('button', { type: 'button', className: 'ablage', onclick: waehle }, h('strong', {}, 'Datei hierher ziehen'), 'oder auswählen')),
      h('p', { className: 'leise' }, 'Die Daten bleiben im Browser und gehen an keinen Server. Der Browser kann seinen Speicher löschen, deshalb gehört ein wichtiger Stand in eine Datei.')));
  try {
    // Die Abbildungen entstehen aus der Beispielfamilie, mit demselben Code wie im Programm.
    const b = await holeBeispiel();
    const mitte = b.mitte ?? b.personen()[0].xref;
    const plan = berechne(b, mitte, { generationen: 2 });
    const { x, y, w, h: hoch } = plan.box;
    const g = s('g');
    const svg = s('svg', { viewBox: `${x - 8} ${y - 24} ${w + 16} ${hoch + 48}`, role: 'img', 'aria-label': 'Ausschnitt aus dem Stammbaum der Beispielfamilie' }, g);
    bilder[0].append(svg);
    maleBaum(g, b, plan);
    const mensch = b.personen().map((r) => b.person(r.xref)).find((p) => p.foto && p.beruf.length && p.tod.da) ?? b.person(mitte);
    bilder[1].append(schild(mensch, 'l0'), lebensdaten(mensch));
    const hw = b.hinweise();
    bilder[2].append(h('ul', { className: 'menschen' }, [...hw.pruefen.slice(0, 1), ...hw.fragen.slice(0, 2), ...hw.eltern.slice(0, 1)]
      .map((e) => h('li', {}, h('strong', {}, b.person(e.id).name), h('span', { className: 'leise' }, e.text)))));
  } catch { bilder.forEach((x) => x.remove()); }
}

function gehZu(id) {
  z.wahl = id;
  z.mitte = id;
  z.ansicht = 'baum';
  z.nah = true;
  z.blick = null;
  zeichne();
  merken();
}

const klasse = (linie) => (linie === null ? 'fremd' : linie === 'ich' ? 'ich' : `l${linie}`);
const kuerze = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);

// Erwartet, dass g schon im Dokument steht, sonst lässt sich Text nicht messen.
function maleBaum(g, baum, plan, bedienbar = false) {
  // Kreuzen sich zwei Familien, läuft der obere Faden mit einer Lücke über den unteren.
  let familie;
  for (const l of plan.linien) {
    if (l.familie && l.familie !== familie) for (const m of plan.linien) if (m.familie === l.familie) g.append(s('path', { class: 'luft', d: rund(m.punkte) }));
    familie = l.familie;
    g.append(s('path', { class: `faden ${klasse(l.linie)} ${l.ehe % 2 ? 'weitere' : ''}`, d: rund(l.punkte) }));
  }
  for (const k of plan.karten) {
    const p = baum.person(k.id);
    const titel = [beschrifte(k.id, baum), k.mehrOben && 'hat weitere Vorfahren', k.mehrUnten && 'hat weitere Nachkommen'].filter(Boolean).join(', ');
    const el = s('g', {
      class: `karte ${klasse(k.linie)} ${lebt(p) ? 'lebt' : ''} ${k.id === z.wahl ? 'gewaehlt' : ''} ${k.mitte ? 'mitte' : ''}`, 'data-id': k.id,
      transform: `translate(${k.x - W / 2} ${k.y})`, ...(bedienbar && { tabindex: 0, role: 'button', 'aria-label': titel }),
    }, s('rect', { class: 'wahl', x: -6, y: -6, width: W + 12, height: H + 12 }), s('rect', { class: 'blatt', width: W, height: H }));
    if (p.foto) el.append(s('image', { href: p.foto, x: 1, y: 1, width: 52, height: H - 2, preserveAspectRatio: 'xMidYMid slice' }));
    if (p.foto && p.fotoKi) {
      const t = s('text', { class: 'ki', x: 13, y: H - 5 });
      t.textContent = 'KI';
      el.append(s('rect', { class: 'kigrund', x: 1, y: H - 17, width: 24, height: 16 }), t);
    }
    const text = (kl, y, t) => {
      const e = s('text', { class: kl, x: p.foto ? 62 : 13, y });
      e.textContent = t;
      el.append(e);
    };
    const mitGeb = p.ehename && p.nachname;
    text('vor', mitGeb ? 19 : 26, p.vorname || '?');
    text('nach', mitGeb ? 38 : 47, p.zuletzt || '?');
    if (mitGeb) text('jahre', 54, `geb. ${p.nachname}`);
    text('jahre', mitGeb ? 71 : 66, p.jahre);
    for (const [zeigen, y] of [[k.mehrOben, -14], [k.mehrUnten, H + 9]]) {
      if (zeigen) for (const x of [-10, 0, 10]) el.append(s('rect', { class: 'mehr', x: W / 2 + x - 2.5, y, width: 5, height: 5 }));
    }
    g.append(el);
  }
  // Kürzt erst, wenn der Text wirklich nicht in die Karte passt.
  for (const e of g.querySelectorAll('text:not(.ki)')) {
    const platz = W - Number(e.getAttribute('x')) - 8;
    while (e.textContent.length > 2 && e.getComputedTextLength() > platz) e.textContent = e.textContent.replace(/.…?$/u, '…');
  }
}

function zeichneBaum() {
  const fokus = document.activeElement?.closest?.('.karte')?.dataset.id;
  const alle = z.richtung === 'alle';
  const plan = alle ? berechneAlle(z.baum, z.mitte) : berechne(z.baum, z.mitte, z);
  const g = s('g');
  z.linien = new Map(plan.karten.map((k) => [k.id, k.linie]).reverse());
  const svg = s('svg', { role: 'group', 'aria-label': `Stammbaum von ${z.baum.person(z.mitte).name}` }, g);
  const wahl = (label, optionen, wert, tun) => h('select', { 'aria-label': label, onchange: (e) => { tun(e.target.value); z.blick = null; zeichne(); } },
    optionen.map(([v, t]) => h('option', { value: v, selected: v === wert }, t)));
  const zoomKnopf = (t, label, f) => h('button', { type: 'button', 'aria-label': label, onclick: () => zoom(f, svg.clientWidth / 2, svg.clientHeight / 2) }, t);
  $('inhalt').replaceChildren(h('div', { className: 'baum' }, svg, h('div', { className: 'werkzeug' },
    wahl('Was zeigen?', [['alle', 'Alle Personen'], ['beide', 'Vorfahren und Nachkommen'], ['vorfahren', 'Vorfahren'], ['nachkommen', 'Nachkommen']], z.richtung, (v) => { z.richtung = v; }),
    !alle && wahl('Generationen', [2, 3, 4, 5, 6, 8].map((n) => [n, `${n} Generationen`]), z.generationen, (v) => { z.generationen = Number(v); }),
    h('div', { className: 'zoom' }, zoomKnopf('−', 'Verkleinern', 1 / 1.3), zoomKnopf('+', 'Vergrößern', 1.3)),
    h('button', { type: 'button', className: 'wort', onclick: () => einpassen() }, 'Alles zeigen'),
    h('p', { className: 'legende leise klein' }, 'Farbe: Familienlinie. Gefüllt: kein Tod eingetragen. Grau: angeheiratet.'))));
  maleBaum(g, z.baum, plan, true);

  const setze = () => g.setAttribute('transform', `translate(${z.blick.x} ${z.blick.y}) scale(${z.blick.k})`);
  const hauptkarte = plan.karten.find((k) => k.mitte);
  function einpassen(min = 0.02) {
    z.auto = min < 0.1;
    const [bw, bh] = [svg.clientWidth, svg.clientHeight];
    const b = plan.box;
    const k = Math.max(min, Math.min(1.1, (bw - 40) / b.w, (bh - 120) / b.h));
    const passt = b.w * k <= bw - 20 && b.h * k <= bh - 90;
    // Passt nicht alles, steht die Hauptperson in der Mitte.
    const [cx, cy] = passt ? [b.x + b.w / 2, b.y + b.h / 2] : [hauptkarte.x, hauptkarte.y + H / 2];
    z.blick = { k, x: bw / 2 - cx * k, y: (bh - 50) / 2 - cy * k };
    setze();
  }
  function zoom(f, px, py) {
    z.auto = false;
    const k = Math.min(3, Math.max(0.02, z.blick.k * f));
    const r = k / z.blick.k;
    z.blick = { k, x: px - (px - z.blick.x) * r, y: py - (py - z.blick.y) * r };
    setze();
  }
  if (z.blick) setze(); else requestAnimationFrame(() => { if (!z.blick) { einpassen(z.nah ? 0.7 : alle ? 0.02 : 0.45); z.nah = false; zeigeGewaehlte(); } });

  // Ändert sich die Fenstergröße, bleibt der ganze Baum im Bild, solange niemand gezoomt hat.
  new ResizeObserver(() => { if (z.auto && !z.wahl && z.blick && svg.isConnected) einpassen(); }).observe(svg);

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  const finger = new Map();
  let weg = 0;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    if (!finger.size) weg = 0;
    finger.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  svg.addEventListener('pointermove', (e) => {
    const alt = finger.get(e.pointerId);
    if (!alt || !z.blick) return;
    const neu = { x: e.clientX, y: e.clientY };
    weg += Math.hypot(neu.x - alt.x, neu.y - alt.y);
    if (weg > 6) z.auto = false;
    if (weg > 6 && !svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
    const andere = [...finger].find(([id]) => id !== e.pointerId)?.[1];
    if (andere) {
      const r = svg.getBoundingClientRect();
      const d = (p) => Math.hypot(p.x - andere.x, p.y - andere.y) || 1;
      zoom(d(neu) / d(alt), (neu.x + andere.x) / 2 - r.left, (neu.y + andere.y) / 2 - r.top);
      z.blick.x += (neu.x - alt.x) / 2;
      z.blick.y += (neu.y - alt.y) / 2;
    } else if (weg > 6) {
      z.blick.x += neu.x - alt.x;
      z.blick.y += neu.y - alt.y;
    }
    setze();
    finger.set(e.pointerId, neu);
  });
  for (const typ of ['pointerup', 'pointercancel', 'pointerleave']) {
    svg.addEventListener(typ, (e) => { if (typ !== 'pointerleave' || !svg.hasPointerCapture(e.pointerId)) finger.delete(e.pointerId); });
  }
  const waehle = (id) => {
    z.wahl = id;
    g.querySelectorAll('.karte').forEach((c) => c.classList.toggle('gewaehlt', c.dataset.id === id));
    zeichneDetail();
    zeigeGewaehlte();
  };
  // Verdeckt das Detailfeld die gewählte Person, rückt der Baum nach.
  function zeigeGewaehlte() {
    const k = plan.karten.find((c) => c.id === z.wahl);
    if (!k || !z.blick) return;
    const [x, y] = [z.blick.x + k.x * z.blick.k, z.blick.y + (k.y + H / 2) * z.blick.k];
    const [rx, ry] = [W / 2 * z.blick.k + 8, H / 2 * z.blick.k + 8];
    const unten = svg.clientHeight - svg.parentElement.querySelector('.werkzeug').offsetHeight - 8;
    if (x < rx || x > svg.clientWidth - rx) z.blick.x += svg.clientWidth / 2 - x;
    if (y < ry || y > unten - ry) z.blick.y += unten / 2 - y;
    setze();
  }
  svg.addEventListener('click', (e) => {
    if (weg > 6) return;
    const id = e.target.closest('.karte')?.dataset.id;
    waehle(id ?? null);
  });
  svg.addEventListener('dblclick', (e) => { const id = e.target.closest('.karte')?.dataset.id; if (id) gehZu(id); });
  svg.addEventListener('keydown', (e) => {
    const id = e.target.closest('.karte')?.dataset.id;
    if (id && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); waehle(id); }
  });
  if (fokus) [...g.querySelectorAll('.karte')].find((c) => c.dataset.id === fokus)?.focus({ preventScroll: true });
}

const personZeile = (id, text, name = z.baum.person(id).name) => h('li', {}, h('button', { type: 'button', onclick: () => gehZu(id) }, h('span', {}, name), h('span', { className: 'leise' }, text)));

function zeichneListe() {
  const personen = sortiert();
  const liste = h('div');
  const zahl = h('p', { className: 'leise', role: 'status' });
  const norm = (t) => t.toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const filtern = () => {
    const worte = norm(z.suche).split(/\s+/).filter(Boolean);
    const treffer = personen.filter((p) => {
      const heu = norm([p.name, p.nachname, p.geburt.ort, p.tod.ort, p.beruf.join(' '), year(p.geburt.datum) ?? '', year(p.tod.datum) ?? ''].join(' '));
      return worte.every((w) => heu.includes(w));
    });
    zahl.textContent = `${treffer.length} von ${personen.length} Personen${treffer.length > 500 ? ', die ersten 500 sind zu sehen' : ''}`;
    const namen = Map.groupBy ? Map.groupBy(treffer.slice(0, 500), (p) => p.zuletzt) : treffer.slice(0, 500).reduce((m, p) => m.set(p.zuletzt, [...(m.get(p.zuletzt) ?? []), p]), new Map());
    liste.replaceChildren(...[...namen].map(([name, leute]) => h('section', { className: 'sippe' }, h('h2', {}, name || 'Ohne Nachnamen'),
      h('ul', { className: 'menschen' }, leute.map((p) => personZeile(p.id, [p.ehename && p.nachname && `geb. ${p.nachname}`, p.jahre, p.geburt.ort].filter(Boolean).join(', '), p.vorname || '?'))))));
  };
  $('inhalt').replaceChildren(h('div', { className: 'seite' },
    h('div', { className: 'suche' },
      h('input', { type: 'search', value: z.suche, placeholder: 'Name, Ort, Beruf oder Jahr', 'aria-label': 'Personen suchen', oninput: (e) => { z.suche = e.target.value; filtern(); } }),
      h('button', { type: 'button', className: 'wort', onclick: neuePerson }, 'Neue Person')),
    zahl, liste));
  filtern();
}

function zeichneForschen() {
  const hw = z.baum.hinweise();
  const block = (titel, eintraege, offen = false) => eintraege.length > 0 && h('details', { open: offen }, h('summary', {}, `${titel} (${eintraege.length})`),
    h('ul', { className: 'menschen' }, eintraege.slice(0, 300).map((e) => personZeile(e.id, e.text))),
    eintraege.length > 300 && h('p', { className: 'leise klein' }, 'Die ersten 300 sind zu sehen.'));
  const seite = (name, url, text) => h('li', {}, h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, name), `: ${text}`);
  const fotos = z.baum.fehlendeFotos().length;
  $('inhalt').replaceChildren(h('div', { className: 'seite' },
    fotos > 0 && h('p', {}, `Fotos fehlen bei ${fotos} ${fotos === 1 ? 'Person' : 'Personen'}. `, h('button', { type: 'button', className: 'wort', onclick: fragNachFotos }, 'Fotos dazuladen')),
    hw.fragen.length
      ? h('ul', { className: 'fragen' }, hw.fragen.map((f) => h('li', {}, h('button', { type: 'button', onclick: () => gehZu(f.id) }, h('strong', {}, f.text), h('span', { className: 'leise' }, beschrifte(f.id))))))
      : h('p', {}, 'Noch keine offenen Fragen. Du kannst sie bei jeder Person unter „Bearbeiten“ notieren.'),
    h('div', {}, block('Bitte prüfen', hw.pruefen, true), block('Eltern fehlen', hw.eltern), block('Geburt unvollständig', hw.geburt), block('Tod unklar', hw.tod)),
    h('div', {}, h('h2', {}, 'Hier kannst du suchen'), h('p', { className: 'leise klein' }, 'Die Links öffnen fremde Seiten. OpenKin gibt dabei keine Namen weiter.'),
      h('ul', {},
        seite('FamilySearch', 'https://www.familysearch.org/', 'Urkunden und Stammbäume aus aller Welt'),
        seite('GEDBAS', 'https://gedbas.genealogy.net/', 'Stammbäume deutscher Familienforscher'),
        seite('Matricula', 'https://data.matricula-online.eu/', 'Kirchenbücher, vor allem katholische'),
        seite('Archion', 'https://www.archion.de/', 'Evangelische Kirchenbücher, kostenpflichtig'),
        seite('Volksbund', 'https://www.volksbund.de/', 'Gefallene und Vermisste der Weltkriege')))));
}

async function loeseVerbindung(p, verbindungen) {
  await formular('Verbindung lösen', [
    auswahl(`${p.name} ist nicht verwandt mit`, 'wer', verbindungen.map((v, i) => [String(i), `${beschrifte(v.id)} (${v.art})`]), '0', true),
    h('p', { className: 'breit' }, 'Beide Personen bleiben erhalten.'),
  ], 'Lösen', (fd) => { const v = verbindungen[fd.get('wer')]; aendere(() => z.baum.loesen(v.fam, v.raus)); });
}

const ereignis = (e) => [toGerman(e.datum), e.ort].filter(Boolean).join(', ') || 'ohne Datum';
const schild = (p, farbe, ...mehr) => h('div', { className: `schild ${farbe}` },
  p.foto && h('figure', {}, h('img', { src: p.foto, alt: `${p.fotoKi ? 'KI-Bild' : 'Foto'} von ${p.name}` }), p.fotoKi && h('figcaption', {}, 'KI-Bild')),
  h('div', {}, h('h2', {}, `${p.vorname || '?'} `, h('strong', {}, p.zuletzt || '?')), p.ehename && p.nachname && h('p', {}, `geb. ${p.nachname}`), p.beruf.length > 0 && h('p', {}, p.beruf.join(', '))), ...mehr);
// Die Zeichen * ~ † ▭ ⚭ sind in der Familienforschung üblich.
const lebensdaten = (p) => h('dl', { className: 'leben' }, [['*', 'Geboren', p.geburt], ['~', 'Getauft', p.taufe], ['†', 'Gestorben', p.tod], ['▭', 'Begraben', p.begraebnis]]
  .filter(([, , e]) => e.da).flatMap(([zeichen, name, e]) => [h('dt', { title: name }, h('span', { 'aria-label': name, role: 'img' }, zeichen)), h('dd', {}, ereignis(e))]));

function zeichneDetail() {
  const box = $('detail');
  const p = z.baum && z.ansicht === 'baum' && z.wahl ? z.baum.person(z.wahl) : null;
  box.hidden = !p;
  if (!p) return;
  const { id } = p;
  const eltern = z.baum.elternIds(id);
  const elternFam = z.baum.elternFamilie(id);
  const fams = z.baum.eigeneFamilien(id);
  const knopf = (t, tun, kl = 'wort') => h('button', { type: 'button', className: kl, onclick: tun }, t);
  const leute = (ids) => h('ul', { className: 'menschen' }, ids.map((i) => personZeile(i, z.baum.person(i).jahre)));
  const gruppe = (titel, ...kids) => h('section', {}, h('h3', {}, titel), ...kids.filter(Boolean));
  const texte = (titel, liste) => (liste.length ? gruppe(titel, ...liste.map((t) => h('p', { className: 'text' }, t))) : null);
  const verbindungen = [
    ...eltern.map((e) => ({ id: e, art: 'Elternteil', fam: elternFam, raus: id })),
    ...fams.flatMap((f) => [...(f.partner ? [{ id: f.partner, art: 'Partner', fam: f.id, raus: f.partner }] : []), ...f.kinder.map((k) => ({ id: k, art: 'Kind', fam: f.id, raus: k }))]),
  ];
  const geschwister = z.baum.geschwisterIds(id);
  const eigene = p.notizen.filter((n) => n.eigen);
  box.replaceChildren(...[
    schild(p, klasse(z.linien?.get(id) ?? null), h('button', { type: 'button', 'aria-label': 'Schließen', onclick: () => { z.wahl = null; zeichne(); } }, '×')),
    lebensdaten(p),
    h('section', { className: 'reihe' }, knopf('Bearbeiten', () => bearbeite(id), 'voll'), id !== z.mitte && knopf('In die Mitte', () => gehZu(id))),
    gruppe('Eltern', leute(eltern), eltern.length < 2 && knopf('Elternteil hinzufügen', () => verwandte('elternteil', id))),
    ...fams.map((f) => gruppe(f.partner ? 'Partner und Kinder' : 'Kinder', leute([f.partner, ...f.kinder].filter(Boolean)),
      f.partner && knopf(f.ehe.da ? `⚭ ${ereignis(f.ehe)}` : 'Heirat eintragen', () => heirat(f)))),
    h('section', { className: 'reihe' }, knopf('Partner hinzufügen', () => verwandte('partner', id)), knopf('Kind hinzufügen', () => verwandte('kind', id))),
    gruppe('Geschwister', leute(geschwister), knopf('Geschwister hinzufügen', () => verwandte('geschwister', id))),
    gruppe('Notizen', ...p.notizen.map((n) => (n.eigen
      ? h('button', { type: 'button', className: 'text notiz', title: 'Notiz bearbeiten', onclick: () => notiere(id, eigene.indexOf(n), n.text) }, n.text)
      : h('p', { className: 'text' }, n.text))), knopf('Notiz hinzufügen', () => notiere(id, null))),
    gruppe('Dokumente', p.dokumente.length > 0 && h('ul', { className: 'dokumente' }, p.dokumente.map((d) => h('li', {}, h('button', { type: 'button', onclick: () => zeigeDokument(id, d) },
      d.pdf ? h('span', { className: 'pdf' }, 'PDF') : h('img', { src: d.daten, alt: '', loading: 'lazy' }), h('span', {}, d.titel))))),
    knopf('Bild oder PDF hinzufügen', () => waehleDokumente(id))),
    texte('Offene Fragen', p.fragen), texte('Quellen', p.quellen.map((q) => q.text)),
    h('section', { className: 'reihe' }, verbindungen.length > 0 && knopf('Verbindung lösen', () => loeseVerbindung(p, verbindungen)), knopf('Person löschen', () => loesche(id), 'wort gefahr')),
  ].filter(Boolean));
}

// ---------- Start ----------
$('oeffnen').addEventListener('click', () => $('datei').click());
$('datei').addEventListener('change', async () => { const f = $('datei').files[0]; if (f) await nimmAn([], [f]); $('datei').value = ''; });
$('sichern').addEventListener('click', sichern);
$('rueckgaengig').addEventListener('click', rueckgaengig);
$('ansichten').addEventListener('click', (e) => {
  const a = e.target.dataset.ansicht;
  if (a) { z.ansicht = a; z.blick = null; zeichne(); }
});
const mitDatei = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragover', (e) => {
  if (!mitDatei(e)) return;
  e.preventDefault();
  const person = z.baum && z.ansicht === 'baum' && z.wahl;
  const anhang = person && [...e.dataTransfer.items].every((i) => /^(image\/|application\/pdf)/.test(i.type));
  const text = anhang ? `Loslassen, um das Dokument bei ${z.baum.person(person).name} hinzuzufügen` : 'Loslassen, um einen Stand oder Fotos zu laden';
  if ($('ziehen').textContent !== text) $('ziehen').textContent = text;
  $('ziehen').hidden = !!document.querySelector('dialog[open]');
});
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('ziehen').hidden = true; });
addEventListener('drop', (e) => {
  if (!mitDatei(e)) return;
  e.preventDefault();
  $('ziehen').hidden = true;
  // Während ein Formular offen ist, soll ein Fehlwurf nicht den Stammbaum ersetzen.
  if (!document.querySelector('dialog[open]')) {
    // Die Einträge gibt es nur während des Ereignisses.
    const eintraege = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    nimmAn(eintraege, [...e.dataTransfer.files]);
  }
});

try {
  const alt = await laden();
  if (alt) uebernimm(Stammbaum.ausText(alt.text), alt.dateiname, alt.gesichert, alt.mitte); else zeichne();
} catch {
  zeichne();
  melde('Der Browser-Speicher ist nicht lesbar. Vielleicht bist du im privaten Modus.', true);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
