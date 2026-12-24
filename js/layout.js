// Berechnet, wo jede Person im Baum steht. Vorfahren oben, Nachkommen unten.
// Jede Karte und jeder Faden trägt eine Linie: 'ich' (Hauptperson), null (angeheiratet)
// oder eine Farbnummer. 0 bis 3 sind die Großeltern-Linien, ab 4 die Kinder.
export const W = 176;
export const H = 80;
const GX = 24;
const GY = 64;
const FADEN = 4;
const kinder = (n) => n.fams.flatMap((f) => f.kids);

export function berechne(baum, mitte, { richtung = 'beide', generationen = 4 } = {}) {
  const karten = [];
  const linien = [];
  const faden = (punkte, linie, ehe) => linien.push({ punkte, linie, ehe });

  const vorfahren = (id, tiefe, pfad, stufe, linie) => {
    const eltern = baum.elternIds(id).filter((e) => !pfad.has(e));
    // Eltern teilen sich in 0 und 2, Großeltern in 0 bis 3. Weiter oben bleibt die Farbe.
    const farbe = (e, i) => {
      const zweite = eltern.length > 1 ? i : Number(baum.person(e).geschlecht === 'F');
      return stufe === 0 ? zweite * 2 : stufe === 1 ? linie + zweite : linie;
    };
    const kids = tiefe > 0 ? eltern.map((e, i) => vorfahren(e, tiefe - 1, new Set([...pfad, e]), stufe + 1, farbe(e, i))) : [];
    const sum = kids.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, kids.length - 1);
    return { id, kids, linie, w: Math.max(W, sum), mehr: !kids.length && eltern.length > 0 };
  };
  const setzeVorfahren = (n, left, y, istMitte) => {
    let x = left;
    for (const k of n.kids) { setzeVorfahren(k, x, y - H - GY, false); x += k.w + GX; }
    n.x = n.kids.length ? n.kids.reduce((s, k) => s + k.x, 0) / n.kids.length : left + n.w / 2;
    n.y = y;
    if (!istMitte) karten.push({ id: n.id, x: n.x, y, linie: n.linie, mehrOben: n.mehr });
  };
  const linienVorfahren = (n) => {
    n.kids.forEach((k, i) => {
      const ziel = n.x + (n.kids.length > 1 ? (i ? FADEN : -FADEN) : 0);
      const knick = n.y - GY / 2;
      faden([[k.x, n.y - GY], [k.x, knick], [ziel, knick], [ziel, n.y]], k.linie);
      linienVorfahren(k);
    });
  };

  const nachkommen = (id, tiefe, pfad, linie) => {
    const roh = baum.eigeneFamilien(id).map((f) => ({ ...f, kinder: f.kinder.filter((k) => !pfad.has(k)) }));
    const zahl = roh.reduce((s, f) => s + f.kinder.length, 0);
    let nr = 0;
    const fams = roh.map((f) => ({
      partner: f.partner, mehr: tiefe <= 0 && f.kinder.length > 0,
      kids: tiefe > 0 ? f.kinder.map((k) => nachkommen(k, tiefe - 1, new Set([...pfad, k]),
        // Wo sich die Hauptlinie zum ersten Mal teilt, bekommt jedes Kind eine Farbe.
        linie === 'ich' && zahl > 1 ? 4 + (nr++ % 4) : linie)) : [],
    }));
    const partner = fams.filter((f) => f.partner).length;
    const reihe = W + partner * (W + GX);
    const kids = kinder({ fams });
    const kidsW = kids.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, kids.length - 1);
    return { id, fams, linie, reihe, kidsW, w: Math.max(reihe, kidsW) };
  };
  const setzeNachkommen = (n, left, y) => {
    n.x = left + (n.w - n.reihe) / 2 + W / 2;
    karten.push({ id: n.id, x: n.x, y, linie: n.linie, mehrUnten: n.fams.some((f) => f.mehr) });
    let px = n.x;
    let kx = left + (n.w - n.kidsW) / 2;
    // Erst alle Kinder setzen, damit die Fäden fremden Kindern ausweichen können.
    for (const k of kinder(n)) { setzeNachkommen(k, kx, y + H + GY); kx += k.w + GX; }
    n.fams.forEach((f, i) => {
      let ax = n.x;
      let ay = y + H;
      if (f.partner) {
        faden([[px, y + H / 2], [px + W + GX, y + H / 2]], n.linie, i);
        ax = px + (W + GX) / 2;
        ay = y + H / 2;
        px += W + GX;
        karten.push({ id: f.partner, x: px, y, linie: null });
      }
      if (!f.kids.length) return;
      // Jede Ehe bekommt eine eigene Höhe, damit sich die Fäden nicht überdecken.
      const bus = y + H + GY / 2 + (n.fams.length > 1 ? ((n.fams.length - 1) / 2 - i) * 14 : 0);
      const fremde = kinder(n).filter((k) => !f.kids.includes(k));
      ax += [0, -8, 8].find((d) => fremde.every((k) => Math.abs(k.x - ax - d) > 7)) ?? 0;
      for (const k of f.kids) faden([[ax, ay], [ax, bus], [k.x, bus], [k.x, y + H + GY]], n.linie, i);
    });
  };

  const unten = nachkommen(mitte, richtung === 'vorfahren' ? 0 : generationen, new Set([mitte]), 'ich');
  if (richtung === 'vorfahren') { unten.fams = []; unten.reihe = W; unten.kidsW = 0; unten.w = W; }
  setzeNachkommen(unten, 0, 0);

  const oben = vorfahren(mitte, richtung === 'nachkommen' ? 0 : generationen, new Set([mitte]), 0, 'ich');
  const probe = structuredClone(oben);
  const merke = karten.length;
  setzeVorfahren(probe, 0, 0, true);
  karten.length = merke;
  setzeVorfahren(oben, unten.x - probe.x, 0, true);
  linienVorfahren(oben);
  karten[0].mitte = true;
  karten[0].mehrOben = oben.mehr;

  const xs = karten.map((k) => k.x);
  const ys = karten.map((k) => k.y);
  return {
    karten, linien,
    box: { x: Math.min(...xs) - W / 2, y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + W, h: Math.max(...ys) - Math.min(...ys) + H },
  };
}

// Macht aus rechtwinkligen Punkten einen Pfad mit runden Ecken.
export function rund(punkte, radius = 14) {
  const p = punkte.filter((a, i) => !i || a[0] !== punkte[i - 1][0] || a[1] !== punkte[i - 1][1]);
  const hin = (a, b, r) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) / l) * r, a[1] + ((b[1] - a[1]) / l) * r];
  };
  const halb = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
  let d = `M${p[0].join(' ')}`;
  for (let i = 1; i < p.length - 1; i++) {
    const r = Math.min(radius, halb(p[i - 1], p[i]), halb(p[i], p[i + 1]));
    d += `L${hin(p[i], p[i - 1], r).join(' ')}Q${p[i].join(' ')} ${hin(p[i], p[i + 1], r).join(' ')}`;
  }
  return `${d}L${p.at(-1).join(' ')}`;
}
