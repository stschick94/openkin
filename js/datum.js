// Übersetzt zwischen GEDCOM-Datum ("ABT 12 MAR 1890") und Deutsch ("um 12.03.1890").
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const WORDS = { ABT: 'um', CAL: 'errechnet', EST: 'geschätzt', BEF: 'vor', AFT: 'nach', FROM: 'ab', TO: 'bis', INT: 'gedeutet' };

function simpleToGerman(s) {
  const m = /^(?:(?:(\d{1,2}) )?([A-Z]{3}) )?(\d{3,4}(?:\/\d{2})?)$/i.exec(s.trim());
  if (!m) return null;
  if (!m[2]) return m[3];
  const month = MONTHS.indexOf(m[2].toUpperCase()) + 1;
  if (!month) return null;
  return [m[1]?.padStart(2, '0'), String(month).padStart(2, '0'), m[3]].filter(Boolean).join('.');
}

export function toGerman(raw = '') {
  let s = raw.trim();
  const julian = /^@#DJULIAN@\s*/i.test(s);
  s = s.replace(/^@#D[^@]*@\s*/, '');
  const suffix = julian ? ' (julianisch)' : '';
  let m;
  if ((m = /^BET (.+) AND (.+)$/i.exec(s)) || (m = /^FROM (.+) TO (.+)$/i.exec(s))) {
    const [a, b] = [simpleToGerman(m[1]), simpleToGerman(m[2])];
    if (a && b) return (/^BET/i.test(s) ? `zwischen ${a} und ${b}` : `von ${a} bis ${b}`) + suffix;
  }
  if ((m = /^(ABT|CAL|EST|BEF|AFT|FROM|TO)\.? (.+)$/i.exec(s))) {
    const d = simpleToGerman(m[2]);
    if (d) return `${WORDS[m[1].toUpperCase()]} ${d}${suffix}`;
  }
  if ((m = /^\((.*)\)$/.exec(s))) return m[1];
  return (simpleToGerman(s) ?? s) + suffix;
}

function simpleToGedcom(s) {
  const m = /^(?:(?:(\d{1,2})\.\s*)?(\d{1,2})\.\s*)?(\d{3,4})$/.exec(s.trim());
  if (!m) return null;
  const [d, mo, y] = [Number(m[1] || 0), Number(m[2] || 0), m[3]];
  if (m[2] && (mo < 1 || mo > 12)) return null;
  if (m[1] && (d < 1 || d > new Date(Date.UTC(2000, mo, 0)).getUTCDate())) return null;
  return [d || '', mo ? MONTHS[mo - 1] : '', y].filter(Boolean).join(' ');
}

export function toGedcom(input) {
  let s = input.trim().replace(/\s+/g, ' ');
  if (!s) return '';
  let prefix = '';
  if (/ \(julianisch\)$/i.test(s)) {
    s = s.replace(/ \(julianisch\)$/i, '');
    prefix = '@#DJULIAN@ ';
  }
  let m;
  if ((m = /^(zwischen|von) (.+) (?:und|bis) (.+)$/i.exec(s))) {
    const [a, b] = [simpleToGedcom(m[2]), simpleToGedcom(m[3])];
    if (a && b) return prefix + (/^z/i.test(m[1]) ? `BET ${a} AND ${b}` : `FROM ${a} TO ${b}`);
  }
  const words = { um: 'ABT', ca: 'ABT', 'ca.': 'ABT', etwa: 'ABT', errechnet: 'CAL', geschätzt: 'EST', vor: 'BEF', nach: 'AFT', ab: 'FROM', bis: 'TO' };
  if ((m = /^(\S+) (.+)$/.exec(s)) && words[m[1].toLowerCase()]) {
    const d = simpleToGedcom(m[2]);
    if (d) return `${prefix}${words[m[1].toLowerCase()]} ${d}`;
  }
  const d = simpleToGedcom(s);
  if (d) return prefix + d;
  // Freitext ist erlaubt und steht in GEDCOM in Klammern.
  return `(${input.trim()})`;
}

export const year = (raw = '') => {
  const m = /(?:^|[^\d/])(\d{3,4})(?!\d)/.exec(raw.replace(/^@#D[^@]*@/, ''));
  return m ? Number(m[1]) : null;
};
// Kurzform für die Karten. "um", "vor" und "nach" bleiben sichtbar.
export function kurz(raw = '') {
  const y = year(raw);
  if (!y) return '';
  const s = raw.toUpperCase();
  const vor = /\bBET\b/.test(s) ? 'ca. ' : /\b(ABT|CAL|EST)\b/.test(s) ? 'um ' : /\bBEF\b/.test(s) ? 'vor ' : /\bAFT\b/.test(s) ? 'nach ' : '';
  return vor + y;
}
// "vor 1900" und "nach 1900" taugen nicht für Vergleiche.
export const comparableYear = (raw = '') => (/\b(BEF|AFT|FROM|TO|BET)\b/i.test(raw) ? null : year(raw));
