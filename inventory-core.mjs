// Inventory logic without any I/O: merging a Cardmarket stock import, matching
// order lines to stock, valuation, price advice and net profit per order.
import {
  TYPE_BUY,
  TYPE_SELL,
  computeProfitByCard,
  extractSetCode,
  getSetName,
  inferCardName,
  normalizeCardKey,
  normalizeLanguage,
  normalizeTransaction,
  orderLineName,
  getGradeNumber,
  parseCardReference,
  roundMoney,
  splitMultiLineDescription,
} from './profit-monitor-core.mjs';
import { tradeCosts } from './result-core.mjs';

export const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];

export const DEFAULT_SETTINGS = Object.freeze({
  adviceMinimum: 0.5,       // smaller differences in euros give no price advice
  commissionPercent: 5,     // used when the mail does not state the commission
  packagingAuto: true,      // packaging per order follows from the packaging purchases
  packagingCost: 0,         // per order, when not automatic or not known yet
  bookSurplus: true,        // book surplus (shipping income minus postage) and commission with each order
  payOnArrivalAbove: 25,    // cards worth more than this count as sold on arrival, others once shipped
  bookTabId: '',            // workspace tab for booked orders ('' = first open tab)
  lowPercent: 10,           // advice: this much below trend counts as too cheap
  highPercent: 25,          // advice: this much above trend counts as expensive
});

export { normalizeLanguage };

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const wholeNumber = value => {
  const number = Number.parseInt(value, 10);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
};
// null = unknown. Zero is a real value (a free card), so they must stay apart.
export const moneyOrNull = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? roundMoney(number) : null;
};
const isoDay = value => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : '');

export function normalizeItem(raw = {}) {
  const url = String(raw.url ?? '');
  return {
    id: String(raw.id ?? ''),
    articleId: text(raw.articleId, 24).replace(/\D/g, ''),
    idProduct: wholeNumber(raw.idProduct) || null,
    name: text(raw.name),
    setName: text(raw.setName),
    category: text(raw.category, 40) || 'Singles',
    language: normalizeLanguage(raw.language) || text(raw.language, 30),
    condition: CONDITIONS.includes(String(raw.condition).toUpperCase()) ? String(raw.condition).toUpperCase() : '',
    reverse: raw.reverse === true,
    firstEdition: raw.firstEdition === true,
    signed: raw.signed === true,
    altered: raw.altered === true,
    comment: text(raw.comment, 300),
    price: moneyOrNull(raw.price),
    quantity: wholeNumber(raw.quantity),
    cost: moneyOrNull(raw.cost),
    manualValue: moneyOrNull(raw.manualValue),
    acquiredAt: isoDay(raw.acquiredAt),
    addedAt: isoDay(raw.addedAt),
    removedAt: raw.removedAt ? String(raw.removedAt) : null,
    source: raw.source === 'manual' ? 'manual' : 'cardmarket',
    url: /^https:\/\/www\.cardmarket\.com\//.test(url) ? url.slice(0, 400) : '',
  };
}

function articleSignature(item) {
  return [item.category, item.idProduct || normalizeCardKey(item.name), item.language, item.condition,
    item.reverse, item.firstEdition, item.signed, item.altered, item.comment.toLowerCase()].join('|');
}

// Cardmarket is the truth for price and quantity; what only this app knows
// (purchase price, dates, own valuation) survives every import.
// `complete` means every offer of `category` is in `rows`: only then are
// offers that are no longer listed set to zero.
export function mergeStockImport(items, rows, { category, complete, now = new Date().toISOString(), makeId }) {
  const next = items.map(item => ({ ...item }));
  const incoming = rows.map(row => normalizeItem({ ...row, category, source: 'cardmarket' }))
    .filter(row => row.name && row.quantity > 0);
  const result = { added: 0, updated: 0, removed: 0, unchanged: 0, received: incoming.length };
  const pool = next.filter(item => item.source === 'cardmarket' && item.category === category);
  const matched = new Set();
  const pairs = new Map();

  for (const row of incoming) {
    const hit = row.articleId && pool.find(item => !matched.has(item) && item.articleId === row.articleId);
    if (hit) { matched.add(hit); pairs.set(row, hit); }
  }
  // Editing an offer can give it a new article number: recognise it by its contents.
  for (const row of incoming) {
    if (pairs.has(row)) continue;
    const signature = articleSignature(row);
    const hit = pool.find(item => !matched.has(item) && item.quantity > 0 && articleSignature(item) === signature);
    if (hit) { matched.add(hit); pairs.set(row, hit); }
  }

  for (const row of incoming) {
    const hit = pairs.get(row);
    if (!hit) {
      next.push({ ...row, id: makeId(), cost: null, manualValue: null, acquiredAt: '', addedAt: now.slice(0, 10), removedAt: null });
      result.added += 1;
      continue;
    }
    const before = JSON.stringify(hit);
    Object.assign(hit, {
      articleId: row.articleId || hit.articleId,
      idProduct: row.idProduct || hit.idProduct,
      name: row.name, setName: row.setName || hit.setName, language: row.language, condition: row.condition,
      reverse: row.reverse, firstEdition: row.firstEdition, signed: row.signed, altered: row.altered,
      comment: row.comment, price: row.price, quantity: row.quantity, url: row.url || hit.url, removedAt: null,
    });
    if (JSON.stringify(hit) === before) result.unchanged += 1;
    else result.updated += 1;
  }

  if (complete) {
    for (const item of pool) {
      if (matched.has(item) || item.quantity === 0) continue;
      item.quantity = 0;
      item.removedAt = now;
      result.removed += 1;
    }
  }
  return { items: next, result };
}

// ── purchase price and age from the transactions ─────────────────────────

// Open purchases per card: what is left of earlier buys after FIFO matching.
const lotKey = (cardName, company, value) => normalizeCardKey(cardName) + (company ? `|${company}|${value || ''}` : '');

// Trades as sales and purchases, so that the cards given away leave the open
// purchases and the cards received come in at what they really cost.
function withTrades(transactions, trades, rules) {
  if (!trades.length) return transactions;
  const swaps = tradeCosts(transactions, trades, rules).flatMap(trade => {
    const entry = (type, item, amount) => ({
      type, amount, cardName: item.cardName, quantity: item.quantity, date: trade.date, description: item.cardName,
      gradingCompany: item.gradingCompany, gradingValue: item.gradingValue, traded: String(trade.id).startsWith('grading-') ? 'grading' : 'trades',
    });
    return [...trade.given.map(item => entry(TYPE_SELL, item, 0)), ...trade.received.map(item => entry(TYPE_BUY, item, -item.unitCost * item.quantity))];
  });
  const days = new Set(swaps.map(swap => swap.date));
  const turn = entry => (!days.has(entry.date) ? 0 : entry.traded ? 1 : entry.type === TYPE_BUY ? 0 : 2);
  const day = entry => normalizeTransaction(entry).date;
  return [...transactions, ...swaps].map(entry => ({ entry, date: day(entry) }))
    .sort((a, b) => a.date.localeCompare(b.date) || turn(a.entry) - turn(b.entry)).map(({ entry }) => entry);
}

export function openLots(ownTransactions, trades = [], rules = {}) {
  const transactions = withTrades(ownTransactions, trades, rules);
  const lots = new Map();
  for (const row of computeProfitByCard(transactions)) {
    if (row.remainingQty <= 0) continue;
    lots.set(lotKey(row.cardName, row.gradingCompany, row.gradingValue), {
      cardName: row.cardName, gradingCompany: row.gradingCompany, gradingValue: row.gradingValue,
      quantity: row.remainingQty,
      unitCost: roundMoney(row.remainingCost / row.remainingQty),
      since: '',
    });
  }
  // The newest purchases are the ones still open, so walk back from the last.
  const buys = new Map();
  for (const raw of transactions) {
    const transaction = normalizeTransaction(raw);
    if (transaction.type !== TYPE_BUY) continue;
    const name = transaction.cardName || inferCardName(transaction.description);
    const parts = name
      ? [{ cardName: name, quantity: transaction.quantity }]
      : (raw.cardName == null && splitMultiLineDescription(transaction.description, transaction.amount)) || [];
    for (const part of parts) {
      const key = lotKey(part.cardName, transaction.gradingCompany, transaction.gradingValue);
      if (!lots.has(key)) continue;
      if (!buys.has(key)) buys.set(key, []);
      buys.get(key).push({ date: transaction.date, quantity: part.quantity, traded: raw.traded });
    }
  }
  for (const [key, list] of buys) {
    const lot = lots.get(key);
    let left = lot.quantity;
    for (const buy of list.sort((a, b) => b.date.localeCompare(a.date))) {
      if (left <= 0) break;
      lot.since = buy.date;
      if (buy.traded) lot.traded = buy.traded;
      left -= buy.quantity;
    }
  }
  return lots;
}

// ── purchases that belong to a card in stock ─────────────────────────────
// The bookkeeping writes variants in the name, "Aerodactyl (MEW 142) (Reverse
// Holo)" or "Steelix (m1L 073) (Korean)"; Cardmarket keeps them apart from it.
const straight = normalizeCardKey;
function splitVariants(cardName) {
  let base = straight(cardName);
  const tags = [];
  for (;;) {
    const match = base.match(/^(.*\S)\s*\(([^()]+)\)$/);
    // The bracket with the set belongs to the name itself.
    if (!match || !/\([^()]*\)/.test(match[1])) return { base, tags };
    base = match[1];
    tags.push(/^reverse( holo)?$/.test(match[2]) ? 'reverse' : normalizeLanguage(match[2], extractSetCode(base)).toLowerCase() || match[2]);
  }
}
const GRADE = /\b(PSA|BGS|CGC|TAG|ACE|PCA|AP)\s*-?\s*(10|[1-9](?:[.,]5)?)\b/i;
function gradeOf(item) {
  const match = `${item.name} ${item.comment}`.match(GRADE);
  return match ? `${match[1].toUpperCase()} ${match[2].replace(',', '.')}` : '';
}

const lotIndex = new WeakMap();
export function findLot(item, lots) {
  let index = lotIndex.get(lots);
  if (!index) {
    index = new Map();
    for (const lot of lots.values()) {
      const { base, tags } = splitVariants(lot.cardName);
      if (!index.has(base)) index.set(base, []);
      index.get(base).push({ lot, tags, grade: lot.gradingCompany ? `${lot.gradingCompany} ${getGradeNumber(lot.gradingCompany, lot.gradingValue)}`.trim() : '' });
    }
    lotIndex.set(lots, index);
  }
  const grade = gradeOf(item);
  const comment = straight(item.comment);
  const fits = tag => (tag === 'reverse' ? item.reverse : tag === item.language.toLowerCase() || Boolean(comment) && comment.includes(tag));
  // A variant named in the purchase must be this card; the best fit wins.
  return (index.get(splitVariants(item.name).base) || [])
    .filter(row => row.grade === grade && row.tags.every(fits))
    .sort((a, b) => b.tags.length - a.tags.length)[0]?.lot || null;
}

// The name a sale is booked under: the same as its purchase, so that the
// profit per card finds both.
export function saleName(item, lots) {
  const lot = findLot(item, lots);
  if (lot) return { cardName: lot.cardName, gradingCompany: lot.gradingCompany, gradingValue: lot.gradingValue };
  return { cardName: item.reverse && !/\(reverse/i.test(item.name) ? `${item.name} (Reverse Holo)` : item.name };
}

// ── valuation and advice ─────────────────────────────────────────────────

export const isGradedItem = item => Boolean(gradeOf(item));

export function priceForItem(item, priceOf) {
  const guide = item.idProduct ? priceOf(item.idProduct) : null;
  if (!guide) return { trend: null, low: null, avg30: null };
  // Cardmarket keeps separate figures for reverse holos of singles.
  const prices = item.reverse
    ? { trend: guide.trendHolo, low: guide.lowHolo, avg30: guide.avg30Holo }
    : { trend: guide.trend, low: guide.low, avg30: guide.avg30 };
  // Cardmarket sometimes publishes a trend of a few cents for an expensive card.
  // Below the cheapest offer it cannot be right, so the 30-day average replaces it.
  return prices.low > prices.trend && prices.avg30 > prices.low
    ? { ...prices, trend: prices.avg30, trendCorrected: true }
    : prices;
}

const dayNumber = iso => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86400000);

// Works out a purchase price per piece for a group of cards at once.
// each: the same amount, trend/asking: a percentage of that price,
// total: what was paid for the whole group, divided by what each card is worth.
export function spreadCosts(items, { mode, amount }) {
  if (!Number.isFinite(amount) || amount < 0) return [];
  if (mode === 'each') return items.map(item => ({ id: item.id, cost: roundMoney(amount) }));
  if (mode === 'trend' || mode === 'asking') {
    return items.map(item => ({ id: item.id, base: mode === 'trend' ? item.value : item.price }))
      .filter(row => row.base > 0).map(row => ({ id: row.id, cost: roundMoney(row.base * amount / 100) }));
  }
  if (mode !== 'total') return [];
  const rows = items.filter(item => item.quantity > 0)
    .map(item => ({ id: item.id, quantity: item.quantity, weight: (item.value || item.price || 0.01) * item.quantity }));
  const weight = rows.reduce((sum, row) => sum + row.weight, 0);
  const total = Math.round(amount * 100);
  let left = total;
  for (const row of rows) {
    row.cents = Math.floor(total * row.weight / weight / row.quantity + 1e-9);
    left -= row.cents * row.quantity;
  }
  // Hand out the cents lost in rounding, most valuable cards first.
  const order = rows.slice().sort((a, b) => b.weight - a.weight);
  for (let given = true; left > 0 && given;) {
    given = false;
    for (const row of order) {
      if (row.quantity > left) continue;
      row.cents += 1;
      left -= row.quantity;
      given = true;
    }
  }
  return rows.map(row => ({ id: row.id, cost: row.cents / 100 }));
}

export function enrichItem(item, { priceOf, lots, settings = DEFAULT_SETTINGS, today }) {
  const prices = priceForItem(item, priceOf);
  const lot = findLot(item, lots);
  const graded = isGradedItem(item);
  const cost = item.cost ?? lot?.unitCost ?? null;
  const since = item.acquiredAt || [item.addedAt, lot?.since].filter(Boolean).sort()[0] || '';
  // The trend price is for raw cards, so a slab needs its own valuation.
  const value = item.manualValue ?? (graded ? null : prices.trend);
  const difference = !graded && item.price > 0 && prices.trend > 0
    ? roundMoney((item.price / prices.trend - 1) * 100)
    : null;
  let advice = '';
  const worthIt = Math.abs(item.price - (prices.trend ?? 0)) >= settings.adviceMinimum;
  if (difference !== null && item.quantity > 0 && worthIt) {
    // Played cards belong below trend, so only flag those when they are expensive.
    const nearMint = !item.condition || item.condition === 'MT' || item.condition === 'NM';
    if (difference <= -settings.lowPercent && nearMint) advice = 'low';
    else if (difference >= settings.highPercent) advice = 'high';
  }
  return {
    ...item, ...prices, graded, value, difference, advice,
    unitCost: cost,
    costSource: item.cost !== null ? 'manual' : !lot ? '' : lot.traded || 'transactions',
    since,
    ageDays: since ? Math.max(0, dayNumber(today) - dayNumber(since)) : null,
  };
}

export function summarizeInventory(enriched) {
  const active = enriched.filter(item => item.quantity > 0);
  const total = { count: 0, value: 0, unpriced: 0, cost: 0, uncosted: 0, asking: 0, unrealized: 0 };
  for (const item of active) {
    total.count += item.quantity;
    if (item.value === null) total.unpriced += item.quantity;
    else total.value += item.value * item.quantity;
    if (item.unitCost === null) total.uncosted += item.quantity;
    else total.cost += item.unitCost * item.quantity;
    total.asking += (item.price || 0) * item.quantity;
    // Only where both sides are known; otherwise the figure would be invented.
    if (item.value !== null && item.unitCost !== null) total.unrealized += (item.value - item.unitCost) * item.quantity;
  }
  for (const key of ['value', 'cost', 'asking', 'unrealized']) total[key] = roundMoney(total[key]);
  return total;
}

// ── orders ───────────────────────────────────────────────────────────────

const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Cardmarket writes a set in several ways: the site's label, the address of the
// product page and the code in the name. One of them fitting the mail is enough.
const plainSet = value => plain(value).replace(/\bpokemon\b/g, '').trim();
function setFits(line, item) {
  const code = parseCardReference(item.name).setCode;
  // "SWSH Black Star Promos" is written as (SWSH 061), "SV Black Star Promos" as (SVP 044).
  const promo = plain(line.setName).match(/^(\w+) black star promos?$/)?.[1];
  if (promo && [promo, `${promo}p`].includes(code.toLowerCase())) return true;
  const names = [item.setName, item.url.match(/\/Products\/[^/]+\/([^/]+)\//)?.[1], getSetName(code)].filter(Boolean);
  return !names.length || names.some(name => plainSet(name) === plainSet(line.setName));
}
// "Yveltal [Pitch-Black Spear | Oblivion Wing]", "Baltoy Lv.11" and "Ampharos δ Delta
// Species" may lose their addition in a mail. LV.X is a different card and stays.
const plainName = value => plain(String(value ?? '').replace(/\[[^\]]*\]|δ( Delta Species)?|\bLv\.\s*\d+/gi, ' '));

function lineMatches(line, item) {
  const wanted = parseCardReference(line.name);
  const found = parseCardReference(item.name);
  if (plainName(wanted.name) !== plainName(found.name)) return false;
  if (wanted.setCode && found.setCode && wanted.setCode.toLowerCase() !== found.setCode.toLowerCase()) return false;
  const number = value => String(value || '').replace(/^0+(?=\d)/, '').toLowerCase();
  const lineNumber = wanted.number || line.number;
  if (lineNumber && found.number && number(lineNumber) !== number(found.number)) return false;
  if (line.condition && item.condition && line.condition !== item.condition) return false;
  if (line.language && item.language && line.language !== item.language) return false;
  if (line.reverse !== null && line.reverse !== undefined && line.reverse !== item.reverse) return false;
  return true;
}

const SERIES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

// A card that was sold before the stock was read has no stock item, but the
// bookkeeping may know it. Only one card fitting both name and set counts.
export function knownCard(line, cards) {
  const fits = new Map();
  for (const card of cards) {
    if (card.gradingCompany) continue;
    const { base, tags } = splitVariants(card.cardName);
    if (tags.some(tag => tag !== 'reverse' && tag !== String(line.language || '').toLowerCase())) continue;
    // Without its variants: "Aerodactyl (MEW 142) (Reverse Holo)" is compared as "Aerodactyl (MEW 142)".
    const { setCode, prizePack } = parseCardReference(base);
    const setName = prizePack ? `Play! Pokémon Prize Pack Series ${SERIES[prizePack.slice(3)] || prizePack.slice(3)}` : getSetName(setCode.toUpperCase()) || getSetName(setCode) || '?';
    const item = { name: base, setName, url: '', condition: '', language: '', reverse: tags.includes('reverse') };
    if (!setCode || !(parseCardReference(line.name).setCode || (line.setName && (prizePack ? plainSet(setName) === plainSet(line.setName) : setFits(line, item))))) continue;
    if (lineMatches(line, item)) fits.set(straight(card.cardName), card);
  }
  return fits.size === 1 ? [...fits.values()][0] : null;
}

// Picks the stock for every line. `isGone(item)` = the order is older than the
// last complete import of that category, so Cardmarket had already taken it out
// of the stock: then the item only supplies the purchase price. `optional` =
// not finding a card is no problem, because it may have been gone by then.
export function matchOrder(order, items, { isGone = () => false, optional = false } = {}) {
  const left = new Map(items.map(item => [item.id, item.quantity]));
  return order.lines.map(line => {
    if (line.itemId) {
      const chosen = items.find(item => item.id === line.itemId);
      if (chosen && (isGone(chosen) || left.get(chosen.id) >= line.quantity)) {
        left.set(chosen.id, left.get(chosen.id) - line.quantity);
        return { ...line, problem: '' };
      }
    }
    const named = items.filter(item => lineMatches(line, item) && (isGone(item) || left.get(item.id) >= line.quantity));
    const checkSet = line.setName && !parseCardReference(line.name).setCode;
    const fitting = checkSet ? named.filter(item => setFits(line, item)) : named;
    if (named.length && !fitting.length && !named.every(isGone)) {
      return { ...line, itemId: null, problem: `“${named[0].name}” staat in je voorraad onder een andere set: kies zelf of dit de kaart is` };
    }
    // Mails name the set but not the number, and a set can hold several cards
    // with one name. The asking price is what the buyer paid, so it decides.
    const samePrice = fitting.filter(item => item.price > 0 && roundMoney(item.price * line.quantity) === roundMoney(line.total));
    const numbered = parseCardReference(line.name).number || line.number;
    const candidates = samePrice.length ? samePrice : fitting;
    if (!candidates.length) {
      return { ...line, itemId: null, problem: optional ? '' : 'Niet (genoeg) in voorraad gevonden' };
    }
    if (line.setName && !numbered && !samePrice.length && !candidates.every(isGone)) {
      return { ...line, itemId: null, problem: 'Prijs wijkt af van je voorraad: kies zelf welke kaart dit is' };
    }
    const kinds = new Set(candidates.map(item => [item.idProduct || item.name, item.condition, item.language, item.reverse, item.cost].join('|')));
    if (kinds.size > 1) {
      if (candidates.every(isGone)) return { ...line, itemId: null, problem: '' };
      return { ...line, itemId: null, problem: `${candidates.length} kaarten in voorraad passen hierbij` };
    }
    const item = candidates[0];
    left.set(item.id, left.get(item.id) - line.quantity);
    return { ...line, itemId: item.id, problem: '' };
  });
}

export function orderArticlesTotal(order) {
  return roundMoney(order.lines.reduce((sum, line) => sum + (line.total || 0), 0));
}

// The day an order counts as sold, or '' while it does not yet. Cardmarket pays
// small orders right away and larger ones when the buyer confirms the arrival.
export function soldOn(order, settings = DEFAULT_SETTINGS) {
  const onArrival = orderArticlesTotal(order) > settings.payOnArrivalAbove;
  return (onArrival ? order.arrivedAt : order.shippedAt || order.arrivedAt) || '';
}

// Was this order typed in by hand, without its number? Every line must be there:
// same card, quantity and amount, in the weeks before.
export function soldBefore(order, transactions, days = 60) {
  const used = new Set();
  const since = dayNumber(order.date) - days;
  return order.lines.length > 0 && order.lines.every(line => {
    const index = transactions.findIndex((row, at) => !used.has(at) && row.type === TYPE_SELL && row.cardName
      && Math.abs(row.amount - line.total) < 0.005 && (row.quantity || 1) === line.quantity
      && dayNumber(row.date) >= since && row.date <= order.date
      && plainName(parseCardReference(row.cardName).name) === plainName(parseCardReference(line.name).name));
    used.add(index);
    return index >= 0;
  });
}

// Orders typed in by hand: their cards already left the open purchases, so the
// purchase price comes from the sale itself. `sales` are those of saleCosts.
export function costsOfSales(order, sales, days = 60) {
  const used = new Set();
  const distance = sale => Math.abs(dayNumber(sale.date) - dayNumber(order.date));
  return order.lines.map(line => {
    const sale = sales.filter(row => !used.has(row) && (!row.orderId || row.orderId === order.id)
      && Math.abs(row.amount - line.total) < 0.005 && row.quantity === line.quantity && distance(row) <= days
      && plainName(parseCardReference(row.name).name) === plainName(parseCardReference(line.name).name))
      .sort((a, b) => distance(a) - distance(b))[0];
    if (!sale) return line;
    used.add(sale);
    return { ...line, sale: line.sale || { cardName: sale.name }, unitCost: line.manualCost ?? (sale.uncosted ? null : roundMoney(sale.cost / sale.quantity)) };
  });
}

export function orderResult(order, settings = DEFAULT_SETTINGS) {
  const articles = orderArticlesTotal(order);
  const commission = order.commission ?? roundMoney(articles * settings.commissionPercent / 100);
  const shippingIncome = order.shipping || 0;
  // Until the real postage is filled in, assume the buyer paid exactly that.
  const shippingCost = order.shippingCost ?? order.shippingEstimate ?? shippingIncome;
  const packaging = order.packagingCost ?? settings.packagingCost;
  const costKnown = order.lines.length > 0 && order.lines.every(line => line.unitCost !== null && line.unitCost !== undefined);
  const cost = costKnown ? roundMoney(order.lines.reduce((sum, line) => sum + line.unitCost * line.quantity, 0)) : null;
  const payout = roundMoney(articles + shippingIncome - commission - shippingCost - packaging);
  return {
    articles, commission, commissionEstimated: order.commission === null || order.commission === undefined,
    shippingIncome, shippingCost, packaging, cost, payout,
    surplus: roundMoney(shippingIncome - shippingCost),
    net: cost === null ? null : roundMoney(payout - cost),
  };
}

// What an order costs or brings in besides its articles, each on its own row.
export const FEE_CATEGORIES = ['surplus', 'commission'];
export function feeTransactions(order, settings = DEFAULT_SETTINGS) {
  const { surplus, commission } = orderResult(order, settings);
  const row = (category, label, amount) => ({
    type: amount > 0 ? 'Verkocht' : 'Gekocht', amount, cardName: '', quantity: 1, date: order.soldAt || order.date,
    description: `${label} #${order.id}`, category,
  });
  return [row('surplus', 'Overschot Cardmarket', surplus), row('commission', 'Commissie Cardmarket', -commission)].filter(fee => fee.amount);
}

export function orderTransactions(order, items, settings = DEFAULT_SETTINGS) {
  return [...order.lines.map(line => {
    const { cardName: name, ...grading } = line.sale || { cardName: items.find(item => item.id === line.itemId)?.name || orderLineName(line) };
    return {
      type: 'Verkocht', amount: line.total, cardName: name, ...(grading.gradingCompany ? grading : {}), quantity: line.quantity, date: order.soldAt || order.date,
      description: `${line.quantity > 1 ? `${line.quantity}x ` : ''}${name} #${order.id}`,
    };
  }), ...(settings.bookSurplus ? feeTransactions(order, settings) : [])];
}
