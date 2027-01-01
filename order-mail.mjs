// Reads a Cardmarket order mail (plain text, HTML or a saved .eml file).
//
// The exact layout is not documented and differs per language, so the parser is
// tolerant about layout and strict about money: a mail only counts as fully
// understood when the article prices add up to the totals in the same mail.
import { roundMoney } from './profit-monitor-core.mjs';
import { CONDITIONS, normalizeLanguage } from './inventory-core.mjs';

const MONEY = '(?:€\\s*)?(\\d{1,3}(?:[.\\s]\\d{3})*,\\d{2}|\\d{1,3}(?:,\\d{3})*\\.\\d{2}|\\d+[.,]\\d{2})\\s*(?:€|EUR)?';
const MONEY_AT_END = new RegExp(`(?:€\\s*|\\s|^|\\()${MONEY}\\)?\\s*$`, 'i');

export function parseMoney(value) {
  const digits = String(value).replace(/[^\d.,]/g, '');
  const decimal = Math.max(digits.lastIndexOf(','), digits.lastIndexOf('.'));
  if (decimal === -1) return Number(digits) || 0;
  return Number(`${digits.slice(0, decimal).replace(/[.,]/g, '')}.${digits.slice(decimal + 1)}`);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', eacute: 'é', ndash: '–', mdash: '—' };

export function htmlToText(html) {
  return String(html)
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\b[^>]*href="([^"]*\/Orders\/\d+[^"]*)"[^>]*>/gi, ' $1 ')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d|\/table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(x?)([0-9a-f]+);/gi, (all, hex, code) => {
      const point = Number.parseInt(code, hex ? 16 : 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : all;
    })
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all);
}

// ── .eml ─────────────────────────────────────────────────────────────────

function decodeBytes(buffer, charset) {
  try { return new TextDecoder(charset || 'utf-8').decode(buffer); } catch { return buffer.toString('utf8'); }
}

const decodeQuotedPrintable = body => Buffer.from(body.replace(/=\r?\n/g, '')
  .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))), 'latin1');

function decodeHeader(value) {
  return value.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, charset, kind, data) =>
    decodeBytes(kind.toLowerCase() === 'b' ? Buffer.from(data, 'base64') : decodeQuotedPrintable(data.replace(/_/g, ' ')), charset));
}

function readPart(raw, depth = 0) {
  const split = raw.search(/\r?\n\r?\n/);
  const head = (split === -1 ? raw : raw.slice(0, split)).replace(/\r?\n[ \t]+/g, ' ');
  const body = split === -1 ? '' : raw.slice(split).replace(/^\r?\n\r?\n/, '');
  const header = name => head.match(new RegExp(`^${name}:\\s*(.*)$`, 'im'))?.[1].trim() || '';
  const type = header('Content-Type') || 'text/plain';
  const result = { header, plain: '', html: '' };
  const boundary = type.match(/boundary="?([^";]+)"?/i)?.[1];
  if (/^multipart\//i.test(type) && boundary && depth < 8) {
    for (const part of body.split(`--${boundary}`).slice(1)) {
      if (part.startsWith('--')) break;
      const child = readPart(part.replace(/^\r?\n/, ''), depth + 1);
      result.plain ||= child.plain;
      result.html ||= child.html;
    }
    return result;
  }
  const encoding = header('Content-Transfer-Encoding').toLowerCase();
  const bytes = encoding === 'base64' ? Buffer.from(body, 'base64')
    : encoding === 'quoted-printable' ? decodeQuotedPrintable(body)
      : Buffer.from(body, 'latin1');
  const decoded = decodeBytes(bytes, type.match(/charset="?([^";\s]+)/i)?.[1]);
  if (/^text\/html/i.test(type)) result.html = decoded;
  else if (/^text\/plain/i.test(type)) result.plain = decoded;
  return result;
}

// `raw` is the file as latin1/binary text, so no byte gets lost before decoding.
export function readEml(raw) {
  const mail = readPart(raw);
  const date = new Date(mail.header('Date'));
  return {
    subject: decodeHeader(mail.header('Subject')),
    receivedAt: Number.isNaN(date.getTime()) ? null : date.toISOString(),
    text: mail.html ? htmlToText(mail.html) : mail.plain,
  };
}

// ── order ────────────────────────────────────────────────────────────────

const LABELS = {
  commission: /commission|commissie|provision|comisi[oó]n|commissione|\bfee\b|gebühr/i,
  shipping: /shipping|shipment|postage|verzend|versand|porto|livraison|envoi|spedizione|env[ií]o/i,
  articles: /article|artikel|\bitems?\b|sub-?tota|warenwert|articoli|art[ií]culos|contents/i,
  total: /\btota[a]?l|gesamt|summe|totale|\bsum\b/i,
};

function parseLine(raw) {
  const line = raw.replace(/^[\s•*\-–|]+/, '');
  const start = line.match(/^(\d{1,4})\s*[x×]\s+(.+)$/i);
  if (!start) return null;
  const money = start[2].match(MONEY_AT_END);
  if (!money) return null;
  const quantity = Number.parseInt(start[1], 10);
  if (!quantity) return null;

  const description = start[2].slice(0, money.index).replace(/[\s\-–|,:=@]+$/, '');
  const result = { quantity, price: parseMoney(money[1]), name: '', setName: '', number: '', condition: '', language: '', reverse: null };
  const parts = description.split(/\s+[-–|]\s+|\t+|\s{2,}|,\s+/).map(part => part.trim()).filter(Boolean);
  result.name = parts.shift() || '';
  for (const part of parts) {
    const condition = part.toUpperCase();
    if (CONDITIONS.includes(condition)) result.condition = condition;
    else if (/^reverse( holo)?$/i.test(part)) result.reverse = true;
    else if (normalizeLanguage(part)) result.language = normalizeLanguage(part);
    else if (/^#?[a-z]{0,4}\d{1,3}[a-z]?(\/\d+)?$/i.test(part)) result.number = part.replace(/^#/, '').split('/')[0];
  }
  // "(OBF 125)" is a set code with a number and "(OBF)" a code; "(Base Set)",
  // "(151)" and "(30th Celebration)" are set names, which is what real mails use.
  const bracket = result.name.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (bracket && (/^\d+$/.test(bracket[2]) || !/^[A-Z0-9-]{2,7}(\s+\S*\d\S*)?$/.test(bracket[2]))) {
    result.name = bracket[1].trim();
    result.setName = bracket[2].trim();
  }
  return result.name ? result : null;
}

// Tables often arrive as one cell per line: glue a row back together.
function joinRows(lines) {
  const joined = [];
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    if (/^[\s•*\-–|]*\d{1,4}\s*[x×](\s|$)/i.test(line) && !MONEY_AT_END.test(line)) {
      for (let next = i + 1; next <= i + 8 && next < lines.length; next += 1) {
        if (/^\d{1,4}\s*[x×](\s|$)/i.test(lines[next])) break;
        const candidate = `${line} - ${lines.slice(i + 1, next + 1).join(' - ')}`.replace(/^(\D*\d{1,4}\s*[x×]) - /i, '$1 ');
        if (MONEY_AT_END.test(candidate)) {
          line = candidate;
          i = next;
          break;
        }
      }
    }
    joined.push(line);
  }
  return joined;
}

export function findOrderId(content) {
  return content.match(/\/Orders\/(\d{6,12})/i)?.[1]
    || content.match(/(?:order|bestelling|bestellung|commande|pedido|ordine|shipment|zending|sendung|sale|verkoop|verkauf)[^\d\n]{0,30}#?\s*(\d{6,12})\b/i)?.[1]
    || content.match(/#(\d{6,12})\b/)?.[1]
    || '';
}

export function parseOrderMail({ subject = '', text = '', receivedAt = null }) {
  const body = /<(html|body|table|div|br)\b/i.test(text) ? htmlToText(text) : text;
  const lines = joinRows(body.split(/\r?\n/).map(line => line.replace(/\u00a0/g, ' ').trim()).filter(Boolean));
  const amounts = { commission: null, shipping: null, articles: null, total: null };
  const found = [];
  for (let i = 0; i < lines.length; i += 1) {
    const article = parseLine(lines[i]);
    if (article) { found.push(article); continue; }
    // "Total: 12,00 €", or the amount on the line below its label.
    let money = lines[i].match(MONEY_AT_END);
    if (!money && /:$/.test(lines[i]) && new RegExp(`^${MONEY}$`, 'i').test(lines[i + 1] || '')) money = lines[i + 1].match(MONEY_AT_END);
    if (!money) continue;
    const kind = Object.keys(LABELS).find(key => LABELS[key].test(lines[i]));
    if (kind && amounts[kind] === null) amounts[kind] = parseMoney(money[1]);
  }

  const expected = amounts.articles
    ?? (amounts.total !== null && amounts.shipping !== null ? roundMoney(amounts.total - amounts.shipping) : null);
  const sumUnits = roundMoney(found.reduce((sum, line) => sum + line.price * line.quantity, 0));
  const sumTotals = roundMoney(found.reduce((sum, line) => sum + line.price, 0));
  // "2x … 5,00 €" may be the price each or for both: the total tells which.
  const pricesAreTotals = expected !== null && sumTotals === expected && sumUnits !== expected;
  const addsUp = expected !== null && found.length > 0 && (sumUnits === expected || sumTotals === expected);

  const id = findOrderId(`${subject}\n${body}`);
  const heading = `${subject}\n${lines.slice(0, 6).join('\n')}`;
  const problems = [];
  if (!id) problems.push('Geen ordernummer gevonden');
  if (!found.length) problems.push('Geen kaarten gevonden in de mail');
  else if (expected === null) problems.push('Geen totaalbedrag gevonden om de prijzen mee te controleren');
  else if (!addsUp) problems.push(`Kaartprijzen tellen op tot € ${sumUnits.toFixed(2).replace('.', ',')}, de mail zegt € ${expected.toFixed(2).replace('.', ',')}`);
  if (/\b(your purchase|you bought|je aankoop|jouw aankoop|dein kauf|deine bestellung)\b/i.test(heading)) problems.push('Dit lijkt een aankoop, geen verkoop');

  return {
    id,
    cancelled: /cancel|geannuleerd|annulering|storn|annul/i.test(subject),
    arrived: /\b(arrival|arrived|aangekomen|aankomst|angekommen|ankunft)\b/i.test(subject) || /^\s*status\s*:\s*(arrived|aangekomen|angekommen)\s*$/im.test(body),
    unpaid: /^\s*status\s*:\s*(unpaid|not paid|niet betaald|onbetaald|unbezahlt)/im.test(body),
    buyer: body.match(/(?:^|\n)\s*(?:buyer|koper|käufer|username|gebruikersnaam)\s*:\s*([\w.-]{2,40})/i)?.[1] || '',
    date: receivedAt ? localDay(new Date(receivedAt)) : '',
    shipping: amounts.shipping,
    commission: amounts.commission,
    lines: found.map(({ price, ...line }) => ({
      ...line,
      total: pricesAreTotals ? price : roundMoney(price * line.quantity),
      itemId: null, unitCost: null, problem: '',
    })),
    problems,
  };
}

function localDay(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
