// Inventory, orders and daily value history. Everything is kept in one JSON
// file next to the workspace; the workspace itself (transactions) is changed
// through `workspace`, so bookings and the browser never overwrite each other.
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  DEFAULT_SETTINGS, enrichItem, knownCard, matchOrder, mergeStockImport, moneyOrNull, costsOfSales, normalizeItem, soldBefore, soldOn,
  findLot, openLots, orderResult, saleName, orderTransactions, summarizeInventory, FEE_CATEGORIES, feeTransactions,
} from '../inventory-core.mjs';
import { applyGrading, cardPurchaseKey, describeSubmissions, gradingSwaps, loosePayments, normalizeSubmission, purchaseKey } from '../grading-core.mjs';
import { parseOrderMail, readEml } from '../order-mail.mjs';
import { inferSealedType, packagingPerOrder, saleCosts } from '../result-core.mjs';
import { appendTransactions, ensureAppState, orderLineName, parseCardReference, formatGrade, extractCardmarketOrderIds, roundMoney, todayISO } from '../profit-monitor-core.mjs';

const HISTORY_DAYS = 800;
const PRICE_DAYS = 400;
const fail = (status, message) => Object.assign(new Error(message), { status });
const newId = prefix => `${prefix}-${crypto.randomUUID()}`;
const newKey = () => crypto.randomBytes(24).toString('base64url');

export function bookingTab(state, tabId) {
  const open = state.tabs.filter(tab => !tab.archived);
  return open.find(tab => tab.id === tabId) || open[0];
}

const ordersOf = transaction => extractCardmarketOrderIds(transaction.description);

// The sale itself: not its postage or commission, and not a refund or a label
// that the user noted with the same order number.
const isSaleOf = (row, orderId) => row.type === 'Verkocht' && !FEE_CATEGORIES.includes(row.category)
  && !/overschot|commissie/i.test(row.description) && ordersOf(row).includes(orderId);

// Typed in by hand before this app read the order: the sale, or only its
// surplus while the sale was noted without the number. A label or refund is not.
const isKnown = (row, orderId) => ordersOf(row).includes(orderId)
  && (isSaleOf(row, orderId) || FEE_CATEGORIES.includes(row.category) || /overschot|commissie/i.test(row.description));

// Repeatable: running it twice on the same state changes nothing the second time.
export function applyOperation(rawState, operation) {
  if (operation.kind.startsWith('grading')) return applyGrading(rawState, operation);
  const state = ensureAppState(rawState);
  const mentions = transaction => ordersOf(transaction).includes(operation.orderId);
  // What a booking consists of; other rows with this number are the user's own.
  const isBooked = row => mentions(row) && (row.type === 'Verkocht' || FEE_CATEGORIES.includes(row.category));
  if (operation.kind === 'unbook') {
    return { ...state, tabs: state.tabs.map(tab => ({ ...tab, transactions: tab.transactions.filter(row => !isBooked(row)) })) };
  }
  if (operation.kind === 'redate') {
    const redate = row => (isBooked(row) && row.date === operation.from ? { ...row, date: operation.to } : row);
    return { ...state, tabs: state.tabs.map(tab => ({ ...tab, transactions: tab.transactions.map(redate) })) };
  }
  if (operation.kind === 'fees') {
    const home = state.tabs.find(tab => tab.transactions.some(row => isSaleOf(row, operation.orderId)));
    return { ...state, tabs: state.tabs.map(tab => {
      if (tab !== home) return tab;
      const isFee = row => mentions(row) && FEE_CATEGORIES.includes(row.category);
      let last = Math.max(0, ...state.tabs.flatMap(other => other.transactions.map(row => Number(row.id) || 0)));
      const fees = operation.transactions.map(fee => ({
        ...fee, id: tab.transactions.find(row => isFee(row) && row.category === fee.category)?.id ?? (last += 1),
      }));
      return { ...tab, transactions: [...tab.transactions.filter(row => !isFee(row)), ...fees] };
    }) };
  }
  if (operation.kind === 'rename') {
    const rename = row => (mentions(row) && row.cardName === operation.from
      ? { ...row, cardName: operation.to, description: row.description.replace(operation.from, () => operation.to) } : row);
    return { ...state, tabs: state.tabs.map(tab => ({ ...tab, transactions: tab.transactions.map(rename) })) };
  }
  if (state.tabs.some(tab => tab.transactions.some(row => isSaleOf(row, operation.orderId)))) return state;
  const activeTabId = state.activeTabId;
  const next = appendTransactions({ ...state, activeTabId: bookingTab(state, operation.tabId).id }, operation.transactions);
  return { ...next, activeTabId };
}

export function createInventoryService({ file, writeAtomic, backup = async () => {}, workspace, prices, fullNames = null, log = () => {} }) {
  let data = { items: [], orders: [], settings: { ...DEFAULT_SETTINGS }, importKey: newKey(), submissions: [], submissionCount: 0, imports: {}, history: [], priceHistory: {} };
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    data = { ...data, ...saved, settings: { ...DEFAULT_SETTINGS, ...saved.settings } };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      const aside = `${file}.corrupt-${Date.now()}`;
      fs.renameSync(file, aside);
      log(`Voorraadbestand onleesbaar (${error.message}); opzij gezet als ${aside}`);
    }
  }

  // One change at a time. A change that fails leaves the data as it was.
  let chain = Promise.resolve();
  function change(task) {
    const job = chain.then(async () => {
      const before = structuredClone(data);
      try {
        const result = await task();
        snapshot();
        await backup();
        await writeAtomic(file, JSON.stringify(data));
        return result;
      } catch (error) {
        data = before;
        throw error;
      }
    });
    chain = job.catch(() => {});
    return job;
  }

  const transactions = () => ensureAppState(workspace.get()).tabs.filter(tab => !tab.archived).flatMap(tab => tab.transactions);
  const trades = () => ensureAppState(workspace.get()).tabs.filter(tab => !tab.archived).flatMap(tab => tab.trades).concat(gradingSwaps(data.submissions));
  const categories = () => ensureAppState(workspace.get()).productCategories;
  const openPurchases = () => openLots(transactions(), trades(), categories());
  const enriched = () => {
    const context = { priceOf: id => prices.get(id), lots: openPurchases(), settings: data.settings, today: todayISO() };
    return data.items.map(item => enrichItem(item, context));
  };

  // Settings with the packaging cost that applies now.
  function costSettings() {
    const packaging = packagingPerOrder(transactions(), ensureAppState(workspace.get()).productCategories, todayISO());
    const automatic = data.settings.packagingAuto && packaging.perOrder !== null;
    return { settings: automatic ? { ...data.settings, packagingCost: packaging.perOrder } : data.settings, packaging: { ...packaging, automatic } };
  }

  // The real postage is not in the mail. Cardmarket charges fixed amounts per
  // shipping method, so what was paid last time for the same one is a good guess.
  function estimateShipping(order) {
    const last = data.orders.filter(other => other !== order && other.shipping === order.shipping && other.shippingCost !== null && other.shippingCost !== undefined)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    order.shippingEstimate = order.shipping ? last?.shippingCost ?? null : null;
  }

  // One point per day; later changes on the same day replace it.
  function snapshot() {
    const items = enriched();
    if (!items.some(item => item.quantity > 0) && !data.history.length) return;
    const date = todayISO();
    data.history = [...data.history.filter(point => point.date !== date), { date, ...summarizeInventory(items) }].slice(-HISTORY_DAYS);
    const priceDate = prices.status().date;
    if (!priceDate) return;
    for (const item of items) {
      if (!item.idProduct || item.quantity === 0 || item.trend === null) continue;
      const key = `${item.idProduct}${item.reverse ? 'r' : ''}`;
      const list = data.priceHistory[key] ||= [];
      if (list.at(-1)?.[0] !== priceDate) list.push([priceDate, item.trend]);
      else list.at(-1)[1] = item.trend;
      if (list.length > PRICE_DAYS) list.splice(0, list.length - PRICE_DAYS);
    }
  }

  // The fee as its own transaction, attached to one that is already there, or not yet.
  async function pay(submission, payment) {
    const { code, company } = submission;
    const linked = /^tx:(\d+)$/.exec(payment || '');
    if (linked) {
      const transactionId = Number(linked[1]);
      if (!loosePayments(transactions(), categories()).some(row => row.id === transactionId)) throw fail(409, 'Deze transactie is niet meer vrij');
      if (submission.booked) await workspace.apply({ kind: 'grading', code, company, amount: 0 });
      submission.booked = false;
      await workspace.apply({ kind: 'grading-link', code, transactionId });
      return;
    }
    if (payment === 'none') {
      submission.booked = false;
      await workspace.apply({ kind: 'grading-clear', code });
      return;
    }
    const amount = roundMoney((submission.fee || 0) + (submission.shipping || 0));
    if (payment === 'book') {
      if (!amount) throw fail(400, 'Vul eerst de gradingkosten in');
      submission.booked = true;
    }
    if (submission.booked) await workspace.apply({ kind: 'grading', code, company, amount, date: submission.paidAt || submission.sentAt || submission.createdAt, tabId: data.settings.bookTabId });
  }
  const findSubmission = id => data.submissions.find(submission => submission.id === id) || (() => { throw fail(404, 'Inzending niet gevonden'); })();

  // Raw cards still on hand according to the transactions, to send in.
  function purchasesOnHand() {
    const waiting = new Map();
    for (const card of data.submissions.flatMap(submission => submission.cards)) {
      const key = cardPurchaseKey(card);
      if (key && !card.grade) waiting.set(key, (waiting.get(key) || 0) + card.quantity);
    }
    return [...openPurchases().values()].map(({ cardName, gradingCompany, gradingValue, quantity, unitCost, since, traded }) => ({
      cardName, gradingCompany, gradingValue, quantity, unitCost, since, own: traded === 'grading',
      label: gradingCompany ? `${cardName}, ${formatGrade(gradingCompany, gradingValue)}` : cardName,
      free: Math.max(0, quantity - (waiting.get(purchaseKey(cardName, gradingCompany, gradingValue)) || 0)),
    }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  const findItem = id => data.items.find(item => item.id === id) || (() => { throw fail(404, 'Kaart niet gevonden'); })();
  const findOrder = key => data.orders.find(order => order.key === key) || (() => { throw fail(404, 'Order niet gevonden'); })();

  // Had Cardmarket already removed the cards when the stock was last imported?
  const isGone = (order, category) => {
    const at = data.imports[category];
    const since = order.orderedAt || order.receivedAt;
    return Boolean(at) && (since ? since < at : order.date < at.slice(0, 10));
  };

  function assess(order) {
    estimateShipping(order);
    const categories = Object.keys(data.imports);
    order.lines = matchOrder(order, data.items, {
      isGone: item => isGone(order, item.category),
      optional: !data.items.length || categories.some(category => isGone(order, category)),
    });
    const lots = openPurchases();
    for (const line of order.lines) {
      const item = data.items.find(candidate => candidate.id === line.itemId);
      const lot = item ? findLot(item, lots) : knownCard(line, lots.values());
      line.unitCost = line.manualCost ?? item?.cost ?? lot?.unitCost ?? null;
      const known = lot || (item ? null : knownCard(line, transactions().filter(row => row.cardName)));
      line.sale = item ? saleName(item, lots) : known ? { cardName: known.cardName, gradingCompany: '', gradingValue: '' } : null;
    }
  }

  const numberless = line => {
    const { setCode, number } = parseCardReference(orderLineName(line));
    return !(setCode && number) && !line.itemId && !inferSealedType(line.name);
  };
  // Cards that neither the stock nor the bookkeeping knows still need their
  // number: without it there is no picture and no match with a purchase.
  async function complete(order) {
    if (!fullNames) return;
    let offline = false;
    for (const line of order.lines) {
      // Another problem means that the stock has candidates: that choice comes first.
      if (!numberless(line) || (line.problem && !/^Niet/.test(line.problem))) continue;
      try {
        // Other changes wait for this, so one failure is enough.
        if (offline) throw new Error('database niet bereikbaar');
        const names = await fullNames(line.name, line.setName);
        line.looked = true;
        if (names.length === 1) [line.name] = names;
        else {
          line.problem = names.length ? `Welke kaart is dit? Vul de naam in: ${names.slice(0, 6).join(' of ')}`
            : `Kaartnummer niet gevonden: vul het achter de naam in, zoals “Lapras (HS 24)”`;
        }
      } catch (error) {
        offline = true;
        log(`Kaartnummer opzoeken mislukt: ${error.message}`);
        line.problem ||= 'Kaartnummer opzoeken lukte niet: vul set en nummer achter de naam in';
      }
    }
  }

  // Orders from before numbers were looked up, and those typed in by hand.
  async function completeNames() {
    const sales = saleCosts(transactions(), trades(), categories());
    for (const order of data.orders) {
      if (!['open', 'booked', 'existing'].includes(order.status)) continue;
      const known = order.status === 'existing' ? costsOfSales(order, sales) : order.lines;
      for (const [index, line] of order.lines.entries()) {
        if (line.looked || !numberless(known[index])) continue;
        const names = await fullNames(line.name, line.setName);
        line.looked = true;
        if (names.length !== 1) continue;
        const from = orderLineName(line);
        [line.name] = names;
        if (order.status === 'booked') await workspace.apply({ kind: 'rename', orderId: order.id, from, to: line.name });
      }
    }
  }

  // The cards are sold, so they leave the stock right away; the sale itself is
  // booked once the order has been shipped or, above the limit, has arrived.
  async function accept(order) {
    assess(order);
    if (!order.id) throw fail(400, 'Vul eerst het ordernummer in');
    if (!order.lines.length) throw fail(400, 'Deze order heeft geen kaarten');
    if (transactions().some(row => isKnown(row, order.id))) {
      order.status = 'existing';
      order.rawText = '';
      return;
    }
    // The stock name has the number, so later lookups find the same product.
    for (const line of order.lines) line.name = data.items.find(item => item.id === line.itemId)?.name || line.name;
    for (const line of order.lines) {
      const item = data.items.find(candidate => candidate.id === line.itemId);
      line.deducted = 0;
      if (!item || isGone(order, item.category)) continue;
      line.deducted = Math.min(item.quantity, line.quantity);
      item.quantity -= line.deducted;
      if (item.quantity === 0) item.removedAt = new Date().toISOString();
    }
    order.status = 'open';
    order.reservedAt = new Date().toISOString();
    order.problems = [];
    // The mail holds the buyer's address: not needed any more from here.
    order.rawText = '';
    await settle(order);
  }

  // Makes the booking agree with the status of the order.
  async function settle(order) {
    const soldAt = soldOn(order, data.settings);
    // Orders booked before statuses existed keep their booking.
    if (order.status === 'booked' && order.soldAt && soldAt && order.soldAt !== soldAt) {
      await workspace.apply({ kind: 'redate', orderId: order.id, from: order.soldAt, to: soldAt });
      order.soldAt = soldAt;
    } else if (order.status === 'booked' && order.soldAt && order.soldAt !== soldAt) {
      await workspace.apply({ kind: 'unbook', orderId: order.id });
      Object.assign(order, { status: 'open', soldAt: '', bookedAt: null });
    }
    if (order.status !== 'open' || !soldAt) return;
    order.soldAt = soldAt;
    await workspace.apply({
      kind: 'book', orderId: order.id, tabId: data.settings.bookTabId,
      transactions: orderTransactions(order, data.items, data.settings),
    });
    order.status = 'booked';
    order.bookedAt = new Date().toISOString();
    order.surplusBooked = data.settings.bookSurplus;
  }

  async function refreshFees(order) {
    if (order.status === 'booked' && order.surplusBooked) await workspace.apply({ kind: 'fees', orderId: order.id, transactions: feeTransactions(order, data.settings) });
  }

  // Cards of an order that does not go through return to the stock.
  function release(order) {
    for (const line of order.lines) {
      const item = data.items.find(candidate => candidate.id === line.itemId);
      if (!item || !line.deducted) continue;
      // After a newer import the quantity already comes from Cardmarket.
      const imported = item.source === 'cardmarket' && data.imports[item.category] > (order.reservedAt || order.bookedAt);
      if (!imported) { item.quantity += line.deducted; item.removedAt = null; }
      line.deducted = 0;
    }
  }

  async function receive(mail, { manual = false } = {}) {
    // A buyer writes these, so nothing in them counts as an order.
    if (!manual && /^\s*cardmarket message from\b/i.test(mail.subject || '')) return null;
    const parsed = parseOrderMail(mail);
    const known = parsed.id && data.orders.find(order => order.id === parsed.id);
    if (known) {
      if (parsed.arrived && !known.arrivedAt) {
        known.arrivedAt = parsed.date || todayISO();
        await settle(known);
      }
      if (parsed.cancelled && !known.cancelled && !['ignored', 'undone'].includes(known.status)) {
        known.cancelled = true;
        known.problems = ['Cardmarket meldt dat deze order is geannuleerd'];
        if (known.status === 'existing') known.status = 'review';
        // Not sold yet: nothing was booked, only the cards come back.
        if (known.status === 'open') { release(known); known.status = 'ignored'; }
      }
      return known;
    }
    // A cancellation of an order this app never saw: nothing to do.
    if (parsed.cancelled && !manual) return null;
    // Cardmarket mails again once it is paid; until then nothing is sold.
    // The cards have left the offers by then, which matters for a later import.
    if (parsed.unpaid && !manual) {
      if (parsed.id && mail.receivedAt) data.unpaid = Object.fromEntries([...Object.entries(data.unpaid || {}).filter(([id]) => id !== parsed.id), [parsed.id, mail.receivedAt]].slice(-200));
      return null;
    }
    // Messages from buyers, withdrawals and notices come from the same address.
    if (!manual && !parsed.lines.length && !parsed.id && !/shipment|order|sold|zending|bestelling/i.test(mail.subject || '')) return null;
    const order = {
      key: newId('order'), ...parsed, date: parsed.date || todayISO(), receivedAt: mail.receivedAt || null, orderedAt: data.unpaid?.[parsed.id] || null,
      shippedAt: '', arrivedAt: parsed.arrived ? parsed.date || todayISO() : '', soldAt: '',
      subject: String(mail.subject || '').slice(0, 200), status: 'review', shippingCost: null, packagingCost: null,
      rawText: String(mail.text || '').slice(0, 60000), source: manual ? 'manual' : 'mail',
    };
    data.orders.push(order);
    if (order.id && transactions().some(row => isKnown(row, order.id))) {
      order.status = 'existing';
      order.rawText = '';
      return order;
    }
    // An arrival without the order itself: from before this mail folder was read.
    if (parsed.arrived && !manual) {
      // A sale that carries a number belongs to another order.
      if (soldBefore(order, transactions().filter(transaction => !ordersOf(transaction).length))) {
        order.status = 'existing';
        order.rawText = '';
        return order;
      }
      order.problems.push('Alleen de aankomstmail is bekend. Boek deze order alleen als hij nog niet in je transacties staat');
    }
    assess(order);
    await complete(order);
    const doubtful = order.problems.length || order.lines.some(line => line.problem);
    if (!manual && !doubtful) await accept(order);
    return order;
  }

  function cleanLines(lines) {
    if (!Array.isArray(lines) || lines.length > 500) throw fail(400, 'Ongeldige orderregels');
    return lines.map(line => {
      const quantity = Number.parseInt(line.quantity, 10);
      const total = moneyOrNull(line.total);
      const name = String(line.name || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!name || !(quantity > 0) || total === null) throw fail(400, 'Elke regel heeft een naam, aantal en bedrag nodig');
      const { condition, language, number, setName, reverse } = normalizeLineDetails(line);
      return { name, quantity, total, condition, language, number, setName, reverse, itemId: line.itemId || null, manualCost: moneyOrNull(line.manualCost), unitCost: null, problem: '' };
    });
  }
  const normalizeLineDetails = line => {
    const details = normalizeItem({ name: 'x', condition: line.condition, language: line.language, setName: line.setName });
    return { ...details, number: String(line.number || '').slice(0, 10), reverse: typeof line.reverse === 'boolean' ? line.reverse : null };
  };

  return {
    importKey: () => data.importKey,
    overview() {
      const items = enriched();
      const { settings, packaging } = costSettings();
      const sales = data.orders.some(order => order.status === 'existing') ? saleCosts(transactions(), trades(), categories()) : [];
      const orders = data.orders.map(({ rawText, ...order }) => (order.status === 'existing' ? { ...order, rawText, lines: costsOfSales(order, sales) } : { ...order, rawText })).map(({ rawText, ...order }) => ({ ...order, hasText: Boolean(rawText), result: orderResult(order, settings) }))
        .sort((a, b) => (b.receivedAt || b.date).localeCompare(a.receivedAt || a.date));
      const purchases = purchasesOnHand();
      const grading = {
        submissions: describeSubmissions(data.submissions, { transactions: transactions(), trades: trades(), rules: categories(), items, purchases, today: todayISO() }),
        purchases, loose: loosePayments(transactions(), categories()),
      };
      return {
        grading,
        items: items.filter(item => item.quantity > 0), soldOut: items.filter(item => item.quantity === 0).length,
        summary: summarizeInventory(items), orders, settings: data.settings, importKey: data.importKey,
        packaging, imports: data.imports, history: data.history, prices: prices.status(),
      };
    },
    priceHistory(id) {
      const item = findItem(id);
      return data.priceHistory[`${item.idProduct}${item.reverse ? 'r' : ''}`] || [];
    },
    // After an older copy of the transactions was put back.
    rebook: before => change(async () => {
      const sold = (state, id) => ensureAppState(state).tabs.some(tab => tab.transactions.some(row => isSaleOf(row, id)));
      let count = 0;
      for (const order of data.orders) {
        if (order.status !== 'booked' || !sold(before, order.id) || sold(workspace.get(), order.id)) continue;
        await workspace.apply({ kind: 'book', orderId: order.id, tabId: data.settings.bookTabId, transactions: orderTransactions(order, data.items, { ...data.settings, bookSurplus: order.surplusBooked }) });
        count += 1;
      }
      return count;
    }),
    // Everything but the add-on key, which belongs to this installation.
    exportData: () => {
      const { importKey, ...rest } = data;
      return rest;
    },
    restoreData: (saved, restoreState) => change(async () => {
      if (!['items', 'orders', 'submissions'].every(name => Array.isArray(saved?.[name]))) throw fail(400, 'Dit is geen volledige back-up');
      data = { ...data, ...saved, settings: { ...DEFAULT_SETTINGS, ...saved.settings }, importKey: data.importKey };
      await restoreState();
    }),
    importStock: body => change(async () => {
      if (!Array.isArray(body?.rows) || body.rows.length > 50000) throw fail(400, 'Geen geldige voorraad ontvangen');
      const category = String(body.category || 'Singles').replace(/[^\w -]/g, '').slice(0, 40) || 'Singles';
      if (!body.rows.length) throw fail(400, 'De voorraad is leeg; er is niets gewijzigd');
      const now = new Date().toISOString();
      const merged = mergeStockImport(data.items, body.rows, { category, complete: body.complete === true, now, makeId: () => newId('item') });
      if (!merged.result.received) throw fail(400, 'Geen leesbare kaarten ontvangen; er is niets gewijzigd');
      data.items = merged.items;
      // Orders from before the moment reading started are already off the stock.
      const started = Date.parse(body.startedAt);
      if (body.complete === true) data.imports[category] = Number.isNaN(started) || started > Date.now() ? now : new Date(started).toISOString();
      for (const order of data.orders) if (order.status === 'review') assess(order);
      log(`Voorraad geïmporteerd (${category}): ${JSON.stringify(merged.result)}`);
      return { ...merged.result, complete: body.complete === true };
    }),
    addItem: body => change(async () => {
      const item = normalizeItem({ ...body, id: newId('item'), source: 'manual', category: body.category || 'Handmatig', addedAt: todayISO() });
      if (!item.name || !item.quantity) throw fail(400, 'Vul een naam en aantal in');
      data.items.push(item);
      return item;
    }),
    updateItem: (id, body) => change(async () => {
      const item = findItem(id);
      const allowed = ['cost', 'manualValue', 'acquiredAt', ...(item.source === 'manual' ? ['name', 'quantity', 'price', 'condition', 'language', 'reverse', 'comment', 'idProduct'] : [])];
      const patch = Object.fromEntries(Object.entries(body).filter(([key]) => allowed.includes(key)));
      const next = normalizeItem({ ...item, ...patch });
      if (!next.name) throw fail(400, 'Vul een naam in');
      Object.assign(item, next);
      return item;
    }),
    // Purchase prices for many cards at once: all of them, or none when one is wrong.
    updateCosts: rows => change(async () => {
      if (!Array.isArray(rows) || !rows.length || rows.length > 20000) throw fail(400, 'Kies eerst één of meer kaarten');
      const patches = rows.map(row => {
        const item = findItem(row?.id);
        const cost = moneyOrNull(row.cost);
        if (cost === null && row.cost !== null) throw fail(400, `Vul een geldige inkoopprijs in voor ${item.name}`);
        return [item, { cost, ...(typeof row.acquiredAt === 'string' ? { acquiredAt: row.acquiredAt } : {}) }];
      });
      for (const [item, patch] of patches) Object.assign(item, normalizeItem({ ...item, ...patch }));
    }),
    removeItem: id => change(async () => {
      const item = findItem(id);
      if (item.source !== 'manual') throw fail(400, 'Kaarten van Cardmarket verdwijnen vanzelf bij een volledige import');
      data.items = data.items.filter(candidate => candidate !== item);
    }),
    addSubmission: body => change(async () => {
      const count = Math.max(data.submissionCount, 0) + 1;
      const submission = { ...normalizeSubmission({ ...body, booked: false }), id: crypto.randomUUID(), code: `G-${count}`, createdAt: todayISO() };
      if (!submission.cards.length) throw fail(400, 'Voeg minstens één kaart toe');
      data.submissionCount = count;
      data.submissions.push(submission);
      await pay(submission, body.payment);
    }),
    updateSubmission: (id, body) => change(async () => {
      const submission = findSubmission(id);
      const { id: own, code, booked, createdAt } = submission;
      const next = normalizeSubmission({ ...submission, ...body, id: own, code, booked, createdAt });
      if (!next.cards.length) throw fail(400, 'Voeg minstens één kaart toe');
      Object.assign(submission, next);
      await pay(submission, body.payment);
    }),
    removeSubmission: id => change(async () => {
      const { code } = findSubmission(id);
      data.submissions = data.submissions.filter(submission => submission.id !== id);
      await workspace.apply({ kind: 'grading-clear', code });
    }),
    // Back from the grader: the slab joins the stock, its cost follows from the link.
    stockSlab: (id, body) => change(async () => {
      const submission = findSubmission(id);
      const card = submission.cards[body.index];
      if (!card?.grade) throw fail(400, 'Vul eerst het cijfer in');
      if (data.items.some(item => item.id === card.itemId && item.quantity > 0)) throw fail(409, 'Deze kaart staat al in je voorraad');
      const item = normalizeItem({
        id: newId('item'), name: card.purchase || card.name, source: 'manual', category: 'Handmatig', quantity: card.quantity, addedAt: todayISO(),
        manualValue: card.value, comment: [formatGrade(submission.company, card.grade), card.cert && `cert ${card.cert}`].filter(Boolean).join(', '),
      });
      data.items.push(item);
      card.itemId = item.id;
    }),
    receive: mail => change(() => receive(mail)),
    addOrder: body => change(async () => {
      const source = String(body.content || '').slice(0, 5_000_000);
      if (!source.trim()) throw fail(400, 'Plak de tekst van de mail of kies een .eml-bestand');
      const mail = body.eml ? readEml(Buffer.from(source, 'base64').toString('latin1')) : { subject: '', text: source, receivedAt: null };
      return (await receive(mail, { manual: true })).key;
    }),
    orderText: key => findOrder(key).rawText || '',
    updateOrder: (key, body) => change(async () => {
      const order = findOrder(key);
      for (const field of ['shippingCost', 'packagingCost', 'commission', 'shipping']) if (field in body) order[field] = moneyOrNull(body[field]);
      // A purchase price typed in later, one per line; empty leaves it as it was.
      if ('costs' in body && ['open', 'booked', 'existing'].includes(order.status)) {
        if (!Array.isArray(body.costs) || body.costs.length !== order.lines.length) throw fail(400, 'Ongeldige inkoopprijzen');
        order.lines.forEach((line, index) => {
          const cost = moneyOrNull(body.costs[index]);
          if (cost === null && body.costs[index] !== null) throw fail(400, `Vul een geldige inkoopprijs in voor ${line.name}`);
          if (cost !== null) line.manualCost = line.unitCost = cost;
        });
      }
      await refreshFees(order);
      if (order.status === 'review') {
        if ('id' in body) {
          const id = String(body.id).replace(/\D/g, '').slice(0, 12);
          if (data.orders.some(other => other !== order && other.id && other.id === id)) throw fail(409, 'Dit ordernummer bestaat al');
          order.id = id;
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) order.date = body.date;
        if ('lines' in body) order.lines = cleanLines(body.lines);
        assess(order);
      }
    }),
    bookOrder: key => change(async () => {
      const order = findOrder(key);
      if (order.status !== 'review') throw fail(409, 'Deze order is al verwerkt');
      await accept(order);
    }),
    undoOrder: key => change(async () => {
      const order = findOrder(key);
      if (!['open', 'booked'].includes(order.status)) throw fail(409, 'Deze order is niet geboekt');
      release(order);
      if (order.status === 'booked') await workspace.apply({ kind: 'unbook', orderId: order.id });
      Object.assign(order, { status: 'undone', soldAt: '' });
    }),
    // Shipped and arrived, each a day or '' to clear it, for one or more orders.
    setOrderStatus: (keys, body) => change(async () => {
      if (!Array.isArray(keys) || !keys.length || keys.length > 1000) throw fail(400, 'Kies eerst een order');
      const days = Object.entries(body).filter(([field]) => ['shippedAt', 'arrivedAt'].includes(field));
      if (!days.length || days.some(([, day]) => day !== '' && !(/^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day))))) throw fail(400, 'Vul een geldige datum in');
      const postage = new Map(Object.entries(body.postage || {}).map(([key, amount]) => [key, moneyOrNull(amount)]));
      if ([...postage.values()].includes(null)) throw fail(400, 'Vul een geldig portobedrag in');
      for (const order of keys.map(findOrder)) {
        Object.assign(order, Object.fromEntries(days));
        // Before the booking, so that the surplus is right at once.
        if (postage.has(order.key)) order.shippingCost = postage.get(order.key);
        await settle(order);
        if (postage.has(order.key)) await refreshFees(order);
      }
    }),
    ignoreOrder: (key, ignored) => change(async () => {
      const order = findOrder(key);
      if (['open', 'booked'].includes(order.status)) throw fail(409, 'Draai de boeking eerst terug');
      order.status = ignored ? 'ignored' : 'review';
      if (!ignored) assess(order);
    }),
    // Typed in by hand before: follow the parcel, book nothing.
    markExisting: key => change(async () => {
      const order = findOrder(key);
      if (order.status !== 'review') throw fail(409, 'Deze order is al verwerkt');
      Object.assign(order, { status: 'existing', problems: [], rawText: '' });
    }),
    updateSettings: body => change(async () => {
      const next = { ...data.settings };
      for (const key of ['commissionPercent', 'packagingCost', 'lowPercent', 'highPercent', 'adviceMinimum', 'payOnArrivalAbove']) {
        if (!(key in body)) continue;
        const value = moneyOrNull(body[key]);
        if (value === null || (!['packagingCost', 'payOnArrivalAbove'].includes(key) && value > 1000)) throw fail(400, 'Vul een geldig getal in');
        next[key] = roundMoney(value);
      }
      for (const key of ['bookSurplus', 'packagingAuto']) if (typeof body[key] === 'boolean') next[key] = body[key];
      if (typeof body.bookTabId === 'string') next.bookTabId = body.bookTabId.slice(0, 100);
      data.settings = next;
    }),
    renewKey: () => change(async () => { data.importKey = newKey(); }),
    daily: () => change(async () => {}),
    completeNames: () => (fullNames ? change(completeNames) : Promise.resolve()),
  };
}
