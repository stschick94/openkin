// Ordnet alle Personen an, auch Geschwister, Cousins und angeheiratete Familien.
// Jede Generation ist eine Reihe. Partner stehen als Block nebeneinander.
import { berechne, W, H } from './layout.js';

const GX = 24;
const SCHRITT = W + GX;
const BLOCK = 28; // zusätzlicher Abstand zwischen zwei Blöcken
const SPUR = 11;
const mittel = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// Rückt Blöcke möglichst nah an ihr Ziel, ohne Reihenfolge und Abstand zu verletzen.
function platziere(reihe, ziel) {
  const haufen = [];
  let versatz = 0;
  reihe.forEach((b, i) => {
    if (i) versatz += (reihe[i - 1].breite + b.breite) / 2 + BLOCK;
    b.versatz = versatz;
    let h = { summe: ziel(b) - versatz, n: 1, bloecke: [b] };
    while (haufen.length && haufen.at(-1).summe / haufen.at(-1).n > h.summe / h.n) {
      const v = haufen.pop();
      h = { summe: v.summe + h.summe, n: v.n + h.n, bloecke: [...v.bloecke, ...h.bloecke] };
    }
    haufen.push(h);
  });
  for (const h of haufen) for (const b of h.bloecke) b.x = h.summe / h.n + b.versatz;
}

function ordneGruppe(ids, familien, eltern, kinder) {
  // 1. Generationen: Partner gleich, Kinder eine Reihe tiefer.
  const reihe = new Map([[ids[0], 0]]);
  const offen = [ids[0]];
  const setze = (id, r) => { if (!reihe.has(id)) { reihe.set(id, r); offen.push(id); } };
  for (const id of offen) {
    const r = reihe.get(id);
    for (const f of kinder.get(id) ?? []) { f.partner.forEach((p) => setze(p, r)); f.kinder.forEach((k) => setze(k, r + 1)); }
    for (const f of eltern.get(id) ?? []) { f.partner.forEach((p) => setze(p, r - 1)); f.kinder.forEach((k) => setze(k, r)); }
  }
  // Heiraten zwischen den Generationen: So lange nachrücken, bis Kinder unter den Eltern stehen.
  for (let i = 0, neu = true; neu && i < ids.length; i++) {
    neu = false;
    for (const f of familien) {
      const r = Math.max(...f.partner.map((p) => reihe.get(p)));
      for (const p of f.partner) if (reihe.get(p) < r) { reihe.set(p, r); neu = true; }
      if (f.partner.length) for (const k of f.kinder) if (reihe.get(k) <= r) { reihe.set(k, r + 1); neu = true; }
    }
  }

  // 2. Blöcke aus Partnern. Wer mehrfach verheiratet war, steht zwischen den Partnern.
  const block = new Map();
  const bloecke = [];
  const partnerVon = (id) => [...new Set((kinder.get(id) ?? []).flatMap((f) => f.partner).filter((p) => p !== id))];
  for (const start of [...ids].sort((a, b) => partnerVon(a).length - partnerVon(b).length)) {
    if (block.has(start)) continue;
    const b = { ids: [], x: 0 };
    const nimm = (id) => { if (block.has(id)) return; block.set(id, b); b.ids.push(id); partnerVon(id).forEach(nimm); };
    nimm(start);
    b.breite = b.ids.length * SCHRITT - GX;
    b.reihe = reihe.get(start);
    bloecke.push(b);
  }
  const xVon = (id) => { const b = block.get(id); return b.x - b.breite / 2 + W / 2 + b.ids.indexOf(id) * SCHRITT; };
  const oben = Math.min(...bloecke.map((b) => b.reihe));
  const reihen = [];
  for (const b of bloecke) (reihen[b.reihe - oben] ??= []).push(b);
  for (let i = 0; i < reihen.length; i++) reihen[i] ??= [];

  // 3. Startreihenfolge: Familien der Tiefe nach ablaufen, damit Verwandte beieinander stehen.
  let nr = 0;
  const besuche = (b) => {
    if (b.nr !== undefined) return;
    b.nr = nr++;
    for (const id of b.ids) for (const f of eltern.get(id) ?? []) f.partner.forEach((p) => besuche(block.get(p)));
    for (const id of b.ids) for (const f of kinder.get(id) ?? []) f.kinder.forEach((k) => besuche(block.get(k)));
  };
  besuche(block.get(ids[0]));
  bloecke.forEach(besuche);
  for (const r of reihen) r.sort((a, b) => a.nr - b.nr);

  // 4. Abwechselnd nach Eltern und Kindern ausrichten.
  const anker = (f) => mittel(f.partner.map(xVon));
  const zug = (b, rauf, runter) => {
    const z = [];
    for (const id of b.ids) {
      const eigen = xVon(id) - b.x;
      if (rauf) for (const f of eltern.get(id) ?? []) if (f.partner.length) z.push(anker(f) - eigen);
      if (runter) for (const f of kinder.get(id) ?? []) if (f.kinder.length && f.partner[0] === id) z.push(mittel(f.kinder.map(xVon)) - (anker(f) - b.x));
    }
    return z.length ? mittel(z) : b.x;
  };
  const kanten = familien.filter((f) => f.partner.length && f.kinder.length);
  const kreuzungen = () => {
    const je = new Map();
    for (const f of kanten) for (const k of f.kinder) {
      const r = reihe.get(f.partner[0]);
      if (!je.has(r)) je.set(r, []);
      je.get(r).push([anker(f), xVon(k)]);
    }
    let zahl = 0;
    for (const l of je.values()) for (let i = 0; i < l.length; i++) for (let j = 0; j < i; j++) if ((l[i][0] - l[j][0]) * (l[i][1] - l[j][1]) < 0) zahl++;
    return zahl;
  };
  const packe = () => reihen.forEach((r) => platziere(r, (b) => b.x));
  packe();
  let beste = null;
  const merke = () => {
    const zahl = kreuzungen();
    if (!beste || zahl < beste.zahl) beste = { zahl, reihen: reihen.map((r) => [...r]), ids: new Map(bloecke.map((b) => [b, [...b.ids]])) };
  };
  merke();
  const runden = ids.length > 1500 ? 6 : 30;
  for (let i = 0; i < runden && beste.zahl; i++) {
    const runter = i % 2;
    for (const r of runter ? [...reihen].reverse() : reihen) {
      for (const b of r) {
        b.ziel = zug(b, !runter, runter);
        // Ein Paar tauscht die Seiten, wenn die Eltern andersherum stehen.
        const e = b.ids.map((id) => (eltern.get(id) ?? []).filter((f) => f.partner.length).map(anker)[0]);
        if (b.ids.length === 2 && e[0] !== undefined && e[1] !== undefined && e[0] > e[1]) b.ids.reverse();
      }
      r.sort((a, b) => a.ziel - b.ziel);
      platziere(r, (b) => b.ziel);
    }
    merke();
  }
  beste.reihen.forEach((r, i) => { reihen[i] = r; });
  for (const [b, folge] of beste.ids) b.ids = folge;
  packe();
  for (let i = 0; i < 40; i++) {
    for (const r of i % 2 ? [...reihen].reverse() : reihen) platziere(r, (b) => zug(b, i > 30 || !(i % 2), i > 30 || i % 2));
  }

  // 5. Zwischen zwei Reihen bekommt jede Familie eine eigene Spur, wenn sich Fäden sonst überdecken.
  const spuren = reihen.map(() => []);
  const faeden = familien.map((f) => {
    const [a, b] = f.partner;
    const nr2 = a === undefined ? 0 : kinder.get(a).indexOf(f);
    let ax = a === undefined ? mittel(f.kinder.map(xVon)) : xVon(a) + (b === undefined ? nr2 * 12 : 0);
    // Der Faden startet in der Lücke neben dem weiter außen stehenden Partner.
    if (b !== undefined) ax = Math.max(xVon(a), xVon(b)) - SCHRITT / 2;
    const r = (a === undefined ? reihe.get(f.kinder[0]) - 1 : reihe.get(a)) - oben;
    const xs = [ax, ...f.kinder.map(xVon)];
    const [von, bis] = [Math.min(...xs) - 12, Math.max(...xs) + 12];
    let spur = 0;
    if (f.kinder.length && spuren[r] && bis - von > 25) {
      while (spuren[r][spur]?.some(([v, z]) => v < bis && z > von)) spur++;
      (spuren[r][spur] ??= []).push([von, bis]);
    }
    return { f, a, b, ax, r, spur };
  });
  const ys = [0];
  reihen.forEach((_, i) => { ys[i + 1] = ys[i] + H + 52 + Math.max(1, spuren[i].length) * SPUR; });
  return { reihe, oben, ys, faeden, xVon };
}

export function berechneAlle(baum, mitte) {
  const alle = baum.personen().map((r) => r.xref);
  const familien = baum.familien().map((r) => ({
    partner: [...new Set(baum.partnerIds(r.xref))].filter((p) => baum.hatPerson(p)),
    kinder: [...new Set(baum.kinderIds(r.xref))].filter((k) => baum.hatPerson(k)),
  })).filter((f) => f.partner.length + f.kinder.length > 1);
  const eltern = new Map();
  const kinder = new Map();
  const rein = (m, id, f) => { if (!m.has(id)) m.set(id, []); m.get(id).push(f); };
  for (const f of familien) { f.partner.forEach((p) => rein(kinder, p, f)); f.kinder.forEach((k) => rein(eltern, k, f)); }

  // Farben: wie in der Ansicht um die Hauptperson. Seitenlinien erben die Farbe ihrer Vorfahren.
  const linie = new Map();
  for (const k of berechne(baum, mitte, { generationen: 12 }).karten) if (k.linie !== null && !linie.has(k.id)) linie.set(k.id, k.linie);
  const offen = [...linie.keys()];
  for (const id of offen) for (const f of kinder.get(id) ?? []) for (const k of f.kinder) if (!linie.has(k)) { linie.set(k, linie.get(id)); offen.push(k); }

  // Familien ohne Verbindung zur Hauptperson bekommen eigene Farben, vom ältesten Paar abwärts.
  let farbNr = 0;
  for (const f of familien) {
    if (!f.partner.length || !f.kinder.length || f.partner.some((p) => linie.has(p) || eltern.has(p))) continue;
    const kette = [f.partner[0]];
    linie.set(f.partner[0], (farbNr++ + 4) % 8);
    for (const id of kette) for (const g of kinder.get(id) ?? []) for (const k of g.kinder) if (!linie.has(k)) { linie.set(k, linie.get(id)); kette.push(k); }
  }

  const karten = [];
  const linien = [];
  const gesehen = new Set();
  let rechts = 0;
  for (const start of [mitte, ...alle]) {
    if (gesehen.has(start)) continue;
    const ids = [start];
    gesehen.add(start);
    const teil = new Set();
    for (const id of ids) for (const f of [...(kinder.get(id) ?? []), ...(eltern.get(id) ?? [])]) {
      teil.add(f);
      for (const x of [...f.partner, ...f.kinder]) if (!gesehen.has(x)) { gesehen.add(x); ids.push(x); }
    }
    const g = ordneGruppe(ids, [...teil], eltern, kinder);
    const dx = rechts - Math.min(...ids.map(g.xVon)) + W / 2;
    const x = (id) => g.xVon(id) + dx;
    const y = (id) => g.ys[g.reihe.get(id) - g.oben];
    for (const id of ids) karten.push({ id, x: x(id), y: y(id), linie: linie.get(id) ?? null, mitte: id === mitte });
    for (const { f, a, b, ax: mitteX, r, spur } of g.faeden) {
      // Steht ein Kind fast genau unter den Eltern, läuft der Faden gerade statt mit einem kleinen Knick.
      const ax = f.kinder.map(g.xVon).find((k) => Math.abs(k - mitteX) < 11) ?? mitteX;
      const farbe = f.partner.map((p) => linie.get(p)).find((l) => l !== undefined) ?? null;
      const ehe = a === undefined ? 0 : kinder.get(a).indexOf(f);
      if (b !== undefined) linien.push({ punkte: [[x(a), y(a) + H / 2], [x(b), y(b) + H / 2]], linie: farbe, ehe, familie: f });
      const bus = g.ys[r] + H + 26 + spur * SPUR;
      const ay = g.ys[r] + (b !== undefined ? H / 2 : a !== undefined ? H : H + 26 + spur * SPUR);
      for (const k of f.kinder) linien.push({ punkte: [[ax + dx, ay], [ax + dx, bus], [x(k), bus], [x(k), y(k)]], linie: farbe, ehe, familie: f });
    }
    rechts = Math.max(...ids.map(x)) + W / 2 + 90;
  }
  const xs = karten.map((k) => k.x);
  const ys = karten.map((k) => k.y);
  return { karten, linien, box: { x: Math.min(...xs) - W / 2, y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + W, h: Math.max(...ys) - Math.min(...ys) + H } };
}
