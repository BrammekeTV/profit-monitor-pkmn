// What the profit is made of: every transaction gets one category, product
// sales are set against the purchase price of what was sold (first in, first
// out), and costs count in the month they were paid.
import {
  PRODUCT_CATEGORIES, TYPE_BUY, TYPE_SELL, extractCardmarketOrderIds, normalizeCardKey,
  normalizeTransaction, orderLineName, parseCardReference, roundMoney, splitMultiLineDescription,
} from './profit-monitor-core.mjs';

export const CATEGORY_LABELS = {
  singles: 'Singles', slabs: 'Slabs', sealed: 'Sealed', bulk: 'Bulk', surplus: 'Overschot Cardmarket',
  commission: 'Commissie', packaging: 'Verpakkingsmateriaal', grading: 'Gradingkosten', shipping: 'Verzendkosten', other: 'Overig',
};
// Sold stock has a purchase price per piece; the rest simply counts as money in and out.
export const STOCK_CATEGORIES = ['singles', 'slabs', 'sealed'];
export const SEALED_LABELS = {
  'booster-box': 'Booster box', etb: 'Elite Trainer Box', bundle: 'Booster bundle', booster: 'Losse booster',
  blister: 'Blister', tin: 'Tin', collection: 'Collection box', deck: 'Deck', other: 'Overig sealed',
};

// First match wins, so the specific names come before the general ones.
const SEALED_PATTERNS = [
  ['etb', /elite trainer box|\betb\b|premium trainer box/i],
  ['bundle', /booster bundle|\bbundle\b/i],
  ['blister', /blister|checklane/i],
  ['booster-box', /booster box|booster display|\bdisplay\b|booster case/i],
  ['tin', /\b(mini )?tins?\b|collector chest/i],
  ['deck', /\b(theme|battle|league battle|starter|structure) (deck|set)s?\b|build (&|and|en) battle|trainer kit/i],
  ['collection', /\bcollection\b|\bupc\b|\bbox set\b|premium box|\b(ex|v|vmax|vstar|gx) box\b|poster pack/i],
  ['booster', /\bboosters?\b|sleeved pack|booster pack/i],
];
const PACKAGING = /verpakk|toploader|top loader|\bsleeves?\b|penny ?sleeve|enveloppe?n?\b|bubbel|bubble ?(mailer|wrap)|noppenfolie|verzenddo(os|zen)|kartonn|plakband|card ?saver|team ?bags?/i;
// Paying a grader, not buying a graded card: those have a company and a grade.
const GRADING = /\bgrading|\bgradeer|\b(psa|bgs|beckett|cgc|tag|ace) (submission|inzending|kosten|fees?)\b/i;
const POSTAGE = /postzegel|porto\b|verzendkosten|postnl|verzendlabel/i;

export function inferSealedType(name) {
  const reference = parseCardReference(name);
  // "Pikachu (SSP 238)" is a card, whatever else is in the name.
  if (reference.setCode && reference.number) return '';
  return SEALED_PATTERNS.find(([, pattern]) => pattern.test(name))?.[0] || '';
}

// Cardmarket's own sections for sealed offers, e.g. "Elite-Trainer-Boxes".
function sealedTypeOfSection(section) {
  const text = section.replace(/-/g, ' ');
  if (/^boosters?$/i.test(text)) return 'booster';
  if (/booster box|display/i.test(text)) return 'booster-box';
  if (/elite trainer/i.test(text)) return 'etb';
  if (/theme deck/i.test(text)) return 'deck';
  if (/box set/i.test(text)) return 'collection';
  return inferSealedType(text);
}

export const productKey = name => normalizeCardKey(String(name ?? '').replace(/^\s*\d+\s*[x×]\s+/i, '').replace(/\s*#\d+\s*/g, ' '));

const sealed = type => ({ category: 'sealed', sealedType: type || 'other' });

export function classifyItem(item, rules = {}) {
  const rule = rules[productKey(item.name)];
  if (rule) return { ...rule, source: 'rule' };
  if (item.graded) return { category: 'slabs', sealedType: '', source: 'auto' };
  const type = inferSealedType(item.name);
  if (type) return { ...sealed(type), source: 'auto' };
  if (!['Singles', 'Handmatig'].includes(item.category)) return { ...sealed(sealedTypeOfSection(item.category)), source: 'auto' };
  return { category: 'singles', sealedType: '', source: 'auto' };
}

// '' = cannot be told from the description; the user decides.
export function classifyTransaction(transaction, rules = {}) {
  const name = transaction.cardName || transaction.description || '';
  if (transaction.category) {
    return transaction.category === 'sealed' ? { ...sealed(transaction.sealedType || inferSealedType(name)), source: 'transaction' }
      : { category: transaction.category, sealedType: '', source: 'transaction' };
  }
  const auto = (category, sealedType = '') => ({ category, sealedType, source: 'auto' });
  if (/overschot cardmarket/i.test(transaction.description || '')) return auto('surplus');
  if (/commissie cardmarket/i.test(transaction.description || '')) return auto('commission');
  if (transaction.gradingCompany) return auto('slabs');
  const rule = rules[productKey(name)];
  if (rule) return { ...rule, source: 'rule' };
  if (/\bbulk\b/i.test(transaction.description || '')) return auto('bulk');
  const type = inferSealedType(name);
  if (type) return auto('sealed', type);
  if (transaction.type === TYPE_BUY && GRADING.test(name)) return auto('grading');
  if (transaction.type === TYPE_BUY && PACKAGING.test(name)) return auto('packaging');
  if (transaction.type === TYPE_BUY && POSTAGE.test(name)) return auto('shipping');
  // A bare name ("Vinted", "Beurs") may be anything: better asked than guessed.
  // A product sold in an order is known by name, also as "Yveltal (Steam Siege)".
  const ordered = transaction.cardName && extractCardmarketOrderIds(transaction.description || '').length;
  return auto(ordered || parseCardReference(name).setCode ? 'singles' : '');
}

// One record per product line; an old multi-line entry becomes several.
export function productRecords(transactions, rules = {}) {
  return transactions.flatMap((raw, index) => {
    const transaction = normalizeTransaction(raw);
    const split = !transaction.cardName && raw.cardName == null ? splitMultiLineDescription(transaction.description, transaction.amount) : null;
    const parts = split || [{ cardName: transaction.cardName, quantity: transaction.quantity, amount: transaction.amount, description: transaction.description }];
    return parts.map(part => {
      const record = { ...transaction, ...part, index };
      return {
        ...record, ...classifyTransaction(record, rules),
        name: (part.cardName || part.description || '').replace(/^\s*\d+\s*[x×]\s+/i, '').replace(/\s*#\d+\s*/g, ' ').trim(),
        orderId: extractCardmarketOrderIds(transaction.description)[0] || '',
      };
    });
  });
}

// Gives every sale the purchase price of the oldest copies still open. What
// the transactions do not know may still be known from the order itself.
//
// A trade passes costs on: what the cards given away had cost, plus cash paid
// and minus cash received, becomes the purchase price of the cards received,
// divided by their value in the trade. Given cards without a known purchase
// were pulled or from an own collection, and count as free.
function withCosts(records, orders, trades = [], rules = {}) {
  const orderCosts = new Map();
  for (const order of orders) {
    for (const line of order.lines || []) {
      if (line.unitCost !== null && line.unitCost !== undefined) {
        const key = `${order.id}|${productKey(orderLineName(line))}`;
        orderCosts.set(key, [...orderCosts.get(key) || [], ...Array(line.quantity || 1).fill(line.unitCost)]);
      }
    }
  }
  const lots = new Map();
  const openFor = entry => {
    const key = `${productKey(entry.name)}|${entry.gradingCompany || ''}|${entry.gradingValue || ''}`;
    if (!lots.has(key)) lots.set(key, []);
    return lots.get(key);
  };
  const take = entry => {
    const open = openFor(entry);
    let left = entry.quantity;
    let cost = 0;
    while (left > 0 && open.length) {
      const taken = Math.min(left, open[0].quantity);
      cost += taken * open[0].unit;
      open[0].quantity -= taken;
      left -= taken;
      if (open[0].quantity === 0) open.shift();
    }
    return { cost, left };
  };
  const swap = trade => {
    const named = item => ({ ...item, name: item.cardName });
    const given = trade.givenItems.map(item => { const { cost, left } = take(named(item)); return { ...item, cost: roundMoney(cost), uncosted: left }; });
    const basis = given.reduce((total, item) => total + item.cost, 0) + trade.givenCashAmount - trade.receivedCashAmount;
    const weigh = item => (item.value || 0) * item.quantity;
    const weight = trade.receivedItems.reduce((total, item) => total + weigh(item), 0);
    const pieces = trade.receivedItems.reduce((total, item) => total + item.quantity, 0);
    const received = trade.receivedItems.map(item => {
      const unitCost = Math.max(0, basis) * (weight ? (item.value || 0) / weight : 1 / pieces);
      openFor(named(item)).push({ quantity: item.quantity, unit: unitCost });
      return { ...item, unitCost };
    });
    // More cash back than the cards had cost: that part is profit right away.
    const gain = roundMoney(received.length ? Math.max(0, -basis) : -basis);
    return {
      type: TYPE_SELL, amount: gain, cost: 0, uncosted: 0, quantity: 0, date: trade.date, name: 'Bijbetaling bij trade', orderId: '',
      category: classifyTransaction({ cardName: trade.givenItems[0]?.cardName || trade.receivedItems[0]?.cardName || '', description: '' }, rules).category || 'singles', sealedType: '',
      trade: { id: trade.id, date: trade.date, given, received },
    };
  };
  // On a day with trades, purchases go first and sales last.
  const tradeDays = new Set(trades.map(trade => trade.date));
  const turn = entry => (!tradeDays.has(entry.date) ? 0 : entry.givenItems ? 1 : entry.type === TYPE_BUY ? 0 : 2);
  const events = [...records, ...trades.map((trade, index) => ({ ...trade, index }))];
  return events.sort((a, b) => a.date.localeCompare(b.date) || turn(a) - turn(b) || a.index - b.index).map(record => {
    if (record.givenItems) return swap(record);
    if (!STOCK_CATEGORIES.includes(record.category)) return record;
    if (record.type === TYPE_BUY) {
      openFor(record).push({ quantity: record.quantity, unit: Math.abs(record.amount) / record.quantity });
      return record;
    }
    let { cost, left } = take(record);
    // One price per copy, because an order can hold the same card in two conditions.
    const known = left > 0 ? orderCosts.get(`${record.orderId}|${productKey(record.name)}`) : undefined;
    while (known && left > 0) { cost += known.length > 1 ? known.shift() : known[0]; left -= 1; }
    return { ...record, cost: roundMoney(cost), uncosted: left };
  });
}

// Every trade with what its cards cost, in the order they happened.
export const tradeCosts = (transactions, trades, rules = {}) => withCosts(productRecords(transactions, rules), [], trades, rules)
  .filter(record => record.trade).map(record => record.trade);

// Every sale with what its cards cost; `uncosted` = pieces without a known purchase.
export const saleCosts = (transactions, trades = [], rules = {}) => withCosts(productRecords(transactions, rules), [], trades, rules)
  .filter(record => record.type === TYPE_SELL && !record.trade && record.cost !== undefined);

const sum = (list, read) => roundMoney(list.reduce((total, entry) => total + read(entry), 0));

function summarize(records) {
  const rows = Object.keys(CATEGORY_LABELS).map(category => {
    const own = records.filter(record => record.category === category);
    const sales = own.filter(record => record.type === TYPE_SELL);
    const buys = own.filter(record => record.type === TYPE_BUY);
    const stock = STOCK_CATEGORIES.includes(category);
    const revenue = sum(sales, record => record.amount);
    const purchases = sum(buys, record => Math.abs(record.amount));
    const cost = stock ? sum(sales, record => record.cost) : purchases;
    return {
      category, stock, revenue, cost, purchases, result: roundMoney(revenue - cost),
      traded: sum(sales.filter(record => record.trade), record => record.amount),
      sold: sales.reduce((total, record) => total + record.quantity, 0), entries: own.length,
      uncosted: stock ? sales.reduce((total, record) => total + record.uncosted, 0) : 0,
      uncostedRevenue: stock ? sum(sales, record => (record.uncosted ? record.amount * record.uncosted / record.quantity : 0)) : 0,
    };
  });
  const net = sum(rows, row => row.result);
  // All money in and out, also for cards still in stock. What separates it from
  // the profit is what went into stock (or came out of it, when more was sold).
  const balance = sum(records.filter(record => !record.trade), record => record.amount);
  const unassigned = sum(records.filter(record => !record.category), record => record.amount);
  return { rows, net, balance, stockChange: roundMoney(balance - net - unassigned) };
}

export function computeResult(transactions, { rules = {}, orders = [], trades = [], from = '', to = '' } = {}) {
  // Costs need the full history; the period only decides what is counted.
  // A trade only counts here when it paid out more cash than the cards had cost.
  const all = withCosts(productRecords(transactions, rules), orders, trades, rules).filter(record => !record.trade || record.amount);
  const records = all.filter(record => (!from || record.date >= from) && (!to || record.date <= to));
  const { rows, net, balance, stockChange } = summarize(records);
  const unassigned = records.filter(record => !record.category);
  const sealedSales = records.filter(record => record.category === 'sealed' && record.type === TYPE_SELL);
  const booked = orders.filter(order => order.status === 'booked' && (!from || (order.soldAt || order.date) >= from) && (!to || (order.soldAt || order.date) <= to));
  const months = [...new Set(records.map(record => record.date.slice(0, 7)))].sort()
    .map(month => ({ month, ...summarize(records.filter(record => record.date.startsWith(month))) }));
  return {
    rows, net, balance, stockChange, months,
    revenue: sum(rows.filter(row => row.stock || row.category === 'bulk'), row => row.revenue),
    invested: sum(rows.filter(row => row.stock), row => row.purchases),
    unassigned: {
      count: unassigned.length,
      sold: sum(unassigned.filter(record => record.type === TYPE_SELL), record => record.amount),
      bought: sum(unassigned.filter(record => record.type === TYPE_BUY), record => Math.abs(record.amount)),
    },
    sealedTypes: Object.keys(SEALED_LABELS).map(type => {
      const own = sealedSales.filter(record => record.sealedType === type);
      const revenue = sum(own, record => record.amount);
      const cost = sum(own, record => record.cost);
      return { type, sold: own.reduce((total, record) => total + record.quantity, 0), revenue, cost, result: roundMoney(revenue - cost) };
    }).filter(row => row.sold),
    shipping: {
      orders: booked.length,
      income: sum(booked, order => order.result?.shippingIncome || 0),
      postage: sum(booked, order => order.result?.shippingCost || 0),
      commission: sum(booked, order => order.result?.commission || 0),
    },
  };
}

// Where the money went, largest first. Anything under "other" that is a real
// part of the total gets its own line. Moving money between tabs or periods
// ("Overdracht vorige winst") is no cost and stays out.
const TRANSFER = /\boverdra(cht|ge?n?)\b/i;
const OWN_LINE = { share: 0.01, most: 5 };
export function spendingOverview(transactions, rules = {}) {
  const buys = productRecords(transactions, rules)
    .filter(record => record.type === TYPE_BUY && record.amount && !(['other', ''].includes(record.category) && TRANSFER.test(record.name)));
  const total = sum(buys, record => Math.abs(record.amount));
  const gather = (list, read) => {
    const groups = new Map();
    for (const record of list) {
      const { key, label } = read(record);
      if (!groups.has(key)) groups.set(key, { key, label, total: 0, months: {} });
      const group = groups.get(key);
      const month = record.date.slice(0, 7);
      group.total = roundMoney(group.total + Math.abs(record.amount));
      group.months[month] = roundMoney((group.months[month] || 0) + Math.abs(record.amount));
    }
    return [...groups.values()].sort((a, b) => b.total - a.total);
  };
  const own = new Set(gather(buys.filter(record => record.category === 'other'), record => ({ key: productKey(record.name) }))
    .filter(group => group.key && group.total >= total * OWN_LINE.share).slice(0, OWN_LINE.most).map(group => group.key));
  // Postage above what the buyer paid is booked as a negative surplus.
  const rows = gather(buys, record => {
    if (record.category === 'other' && own.has(productKey(record.name))) return { key: `other:${productKey(record.name)}`, label: record.name };
    const category = record.category === 'surplus' ? 'shipping' : record.category;
    return { key: category || 'open', label: CATEGORY_LABELS[category] || 'Nog in te delen' };
  });
  return { total, rows: rows.map(row => ({ ...row, share: total ? row.total / total : 0 })) };
}

// Packaging per order: what was spent on it, divided by the orders it went to,
// over at most the last year. Too few orders would give a silly amount.
export const MIN_PACKAGING_ORDERS = 10;
export function packagingPerOrder(transactions, rules = {}, today) {
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const recent = productRecords(transactions, rules).filter(record => record.date > yearAgo && record.date <= today);
  // Sales typed in by hand often lack the order number. Dividing by the few that
  // have one gives a silly amount, so count from when at least 80% have it.
  const sales = recent.filter(record => record.type === TYPE_SELL && STOCK_CATEGORIES.includes(record.category))
    .sort((a, b) => b.date.localeCompare(a.date));
  let numbered = 0;
  let start = '';
  sales.forEach((record, index) => {
    if (record.orderId) numbered += 1;
    const lastOfDay = sales[index + 1]?.date !== record.date;
    if (lastOfDay && numbered / (index + 1) >= 0.8) start = record.date;
  });
  const unnumbered = sales.length > 0 && start !== sales.at(-1).date;
  const records = recent.filter(record => !unnumbered || start && record.date >= start);
  const purchases = records.filter(record => record.category === 'packaging' && record.type === TYPE_BUY);
  const spent = sum(purchases, record => Math.abs(record.amount));
  const since = purchases.map(record => record.date).sort()[0] || '';
  const orders = new Set(records.filter(record => record.type === TYPE_SELL && record.orderId && since && record.date >= since).map(record => record.orderId)).size;
  return { spent, since, orders, unnumbered, perOrder: orders >= MIN_PACKAGING_ORDERS ? roundMoney(spent / orders) : null };
}

// Everything that can be sorted into a category, one row per product name.
export function productOverview(transactions, items, rules = {}) {
  const rows = new Map();
  const row = (name, kind) => {
    const key = productKey(name);
    if (!key) return null;
    if (!rows.has(key)) rows.set(key, { key, name, category: kind.category, sealedType: kind.sealedType, source: kind.source, bought: 0, sold: 0, stock: 0, entries: 0 });
    return rows.get(key);
  };
  for (const record of productRecords(transactions, rules)) {
    // These are fixed by the transaction itself, not by the product's name.
    if (['surplus', 'commission'].includes(record.category) || record.gradingCompany || record.source === 'transaction') continue;
    const target = row(record.name, record);
    if (!target) continue;
    target.entries += 1;
    target[record.type === TYPE_BUY ? 'bought' : 'sold'] += Math.abs(record.amount);
  }
  for (const item of items) {
    if (item.graded) continue;
    const target = row(item.name, classifyItem(item, rules));
    if (target) target.stock += item.quantity;
  }
  return [...rows.values()];
}

export function setProductCategory(state, names, category, sealedType = '') {
  const productCategories = { ...(state.productCategories || {}) };
  for (const name of names) {
    const key = productKey(name);
    if (!key) continue;
    if (PRODUCT_CATEGORIES.includes(category)) productCategories[key] = { category, sealedType: category === 'sealed' ? sealedType || 'other' : '' };
    else delete productCategories[key];
  }
  return { ...state, productCategories };
}
