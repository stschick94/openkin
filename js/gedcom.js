// GEDCOM lesen und schreiben. Jede Zeile bleibt als Knoten erhalten, auch
// unbekannte Felder. So geht beim Öffnen und Sichern nichts verloren.
// Knoten: { tag, value, xref?, children: [] }

export const node = (tag, value = '', children = []) => ({ tag, value, children });
export const isPointer = (v) => /^@[^@#\s][^@]*@$/.test(v);

const ANSEL_MARKS = {
  0xe0: '\u0309', 0xe1: '\u0300', 0xe2: '\u0301', 0xe3: '\u0302', 0xe4: '\u0303',
  0xe5: '\u0304', 0xe6: '\u0306', 0xe7: '\u0307', 0xe8: '\u0308', 0xe9: '\u030c',
  0xea: '\u030a', 0xed: '\u0315', 0xee: '\u030b', 0xf0: '\u0327', 0xf1: '\u0328',
  0xf2: '\u0323',
};
const ANSEL_CHARS = {
  0xa1: 'Ł', 0xa2: 'Ø', 0xa3: 'Đ', 0xa4: 'Þ', 0xa5: 'Æ', 0xa6: 'Œ', 0xb1: 'ł',
  0xb2: 'ø', 0xb3: 'đ', 0xb4: 'þ', 0xb5: 'æ', 0xb6: 'œ', 0xb8: 'ı', 0xba: 'ð',
  0xc3: '©', 0xc7: 'ß', 0xcf: 'ß',
};

function decodeAnsel(bytes) {
  let out = '';
  let marks = '';
  for (const b of bytes) {
    if (ANSEL_MARKS[b]) { marks = ANSEL_MARKS[b] + marks; continue; }
    out += (b < 0x80 ? String.fromCharCode(b) : ANSEL_CHARS[b] ?? '\ufffd') + marks;
    marks = '';
  }
  return out.normalize('NFC');
}

export function decode(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const ansi = new TextDecoder('windows-1252').decode(bytes);
    return /^\s*1 CHAR ANSEL/m.test(ansi.slice(0, 5000)) ? decodeAnsel(bytes) : ansi;
  }
}

export function parse(text) {
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|\n|\r/);
  const first = lines.find((l) => l.trim());
  if (!first || !/^\s*0\s+HEAD\b/.test(first)) throw new Error('Das ist keine GEDCOM-Datei.');

  const records = [];
  const stack = [];
  let last = null;
  const unescape = (v) => v.replaceAll('@@', '@');

  for (const line of lines) {
    if (!line.trim()) continue;
    const m = /^\s*(\d{1,2})\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?: (.*))?$/.exec(line);
    const level = m ? Number(m[1]) : NaN;
    if (!m || level > stack.length) {
      // Umgebrochene Zeile ohne gültigen Anfang: gehört zum Text davor.
      if (last) last.value += '\n' + line;
      continue;
    }
    const tag = m[3].toUpperCase();
    const value = unescape(m[4] ?? '');
    if (level > 0 && (tag === 'CONC' || tag === 'CONT')) {
      const parent = stack[level - 1];
      parent.value += (tag === 'CONT' ? '\n' : '') + value;
      last = parent;
      continue;
    }
    const n = node(tag, value);
    if (m[2]) n.xref = m[2];
    if (level === 0) records.push(n);
    else stack[level - 1].children.push(n);
    stack.length = level;
    stack.push(n);
    last = n;
  }
  return records.filter((r) => r.tag !== 'TRLR');
}

const MAX = 200;

function chunks(line) {
  const out = [];
  let rest = line;
  while (rest.length > MAX) {
    let cut = MAX;
    // Nicht an Leerzeichen oder in einem Emoji trennen, das ginge sonst verloren.
    while (cut > 1 && (/\s/.test(rest[cut - 1]) || /\s/.test(rest[cut]) || /[\udc00-\udfff]/.test(rest[cut]))) cut--;
    if (cut === 1) cut = MAX;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out;
}

const escape = (v) => (isPointer(v) || v.startsWith('@#') ? v : v.replaceAll('@', '@@'));

export function serialize(records) {
  const out = [];
  const write = (n, level) => {
    const head = `${level} ${n.xref ? n.xref + ' ' : ''}${n.tag}`;
    n.value.split('\n').forEach((line, i) => {
      chunks(line).forEach((part, j) => {
        const prefix = i === 0 && j === 0 ? head : `${level + 1} ${j ? 'CONC' : 'CONT'}`;
        out.push(part ? `${prefix} ${escape(part)}` : prefix);
      });
    });
    n.children.forEach((c) => write(c, level + 1));
  };
  records.forEach((r) => write(r, 0));
  out.push('0 TRLR');
  return out.join('\r\n') + '\r\n';
}
