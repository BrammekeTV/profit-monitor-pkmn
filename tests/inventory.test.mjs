import test from 'node:test';
import assert from 'node:assert/strict';
import { saleCosts } from '../result-core.mjs';
import { enrichItem, DEFAULT_SETTINGS, matchOrder, mergeStockImport, normalizeItem, openLots, orderResult, orderTransactions, summarizeInventory, spreadCosts, findLot,
  costsOfSales,
  knownCard, saleName,
} from '../inventory-core.mjs';
import { orderLineName } from '../profit-monitor-core.mjs';
import { createCardNames } from '../server/card-names.mjs';
import { applyOperation } from '../server/inventory-service.mjs';
import { htmlToText, parseMoney, parseOrderMail, readEml } from '../order-mail.mjs';

let counter = 0;
const makeId = () => `i${counter += 1}`;
const row = extra => ({ articleId: '11', idProduct: 5, name: 'Charizard ex (OBF 125)', condition: 'NM', language: 'English', price: 12, quantity: 2, ...extra });
const merge = (items, rows, complete = true, category = 'Singles') => mergeStockImport(items, rows, { category, complete, now: '2027-01-02T10:00:00.000Z', makeId });

test('import keeps own data, recognises edited offers and only removes on a complete import', () => {
  let { items } = merge([], [row(), row({ articleId: '12', idProduct: 6, name: 'Pidgey (OBF 207)' })]);
  items[0].cost = 4;
  let next = merge(items, [row({ articleId: '99', price: 15 })], false);
  assert.deepEqual([next.result.added, next.result.updated, next.result.removed], [0, 1, 0]);
  assert.equal(next.items[0].cost, 4);
  assert.equal(next.items[0].price, 15);
  assert.equal(next.items[1].quantity, 2);
  next = merge(next.items, [row({ articleId: '99', price: 15 })], true);
  assert.equal(next.result.removed, 1);
  assert.equal(next.items[1].quantity, 0);
  // Another category does not touch the singles.
  assert.equal(merge(next.items, [row({ name: 'Box', articleId: '5', idProduct: 7 })], true, 'Boosters').result.removed, 0);
});

test('two identical offers stay two items', () => {
  const { items } = merge([], [row(), row({ articleId: '12' })]);
  assert.equal(items.length, 2);
  assert.equal(merge(items, [row(), row({ articleId: '12' })]).result.unchanged, 2);
});

test('valuation uses the reverse holo price, skips slabs and never invents unknowns', () => {
  const priceOf = () => ({ trend: 20, low: 15, avg30: 18, trendHolo: 3, lowHolo: 2, avg30Holo: 3 });
  const lots = openLots([
    { type: 'Gekocht', amount: -10, cardName: 'Charizard ex (OBF 125)', quantity: 2, date: '2026-10-01', description: 'x' },
    { type: 'Verkocht', amount: 9, cardName: 'Charizard ex (OBF 125)', quantity: 1, date: '2026-10-05', description: 'x' },
  ]);
  const context = { priceOf, lots, settings: DEFAULT_SETTINGS, today: '2027-01-02' };
  const item = enrichItem(normalizeItem({ ...row(), addedAt: '2027-01-01' }), context);
  assert.equal(item.trend, 20);
  assert.equal(item.unitCost, 5);
  assert.equal(item.ageDays, 93);
  assert.equal(item.advice, 'low');
  assert.equal(enrichItem(normalizeItem(row({ reverse: true })), context).trend, 3);
  assert.equal(enrichItem(normalizeItem(row({ condition: 'PL' })), context).advice, '');
  const slab = enrichItem(normalizeItem(row({ comment: 'PSA 10', name: 'Onbekend' })), context);
  assert.equal(slab.value, null);
  const summary = summarizeInventory([item, slab]);
  assert.deepEqual([summary.value, summary.unpriced, summary.uncosted, summary.unrealized], [40, 2, 2, 30]);
});

test('order lines only match stock that fits, and ambiguity is reported', () => {
  const items = merge([], [row(), row({ articleId: '13', condition: 'EX' })]).items;
  const order = lines => ({ lines: lines.map(line => ({ quantity: 1, total: 12, itemId: null, condition: '', language: '', reverse: null, ...line })) });
  assert.equal(matchOrder(order([{ name: 'Charizard ex (OBF 125)', condition: 'EX' }]), items)[0].itemId, items[1].id);
  assert.match(matchOrder(order([{ name: 'Charizard ex (OBF 125)' }]), items)[0].problem, /2 kaarten/);
  assert.match(matchOrder(order([{ name: 'Charizard ex (OBF 126)' }]), items)[0].problem, /voorraad/);
  // Two lines cannot both take the last copies.
  const both = matchOrder(order([{ name: 'Charizard ex (OBF 125)', condition: 'NM', quantity: 2 }, { name: 'Charizard ex (OBF 125)', condition: 'NM' }]), items);
  assert.equal(both[0].problem, '');
  assert.notEqual(both[1].problem, '');
});

test('net result per order, with the surplus as its own transaction', () => {
  const order = { id: '1234567', date: '2027-01-01', shipping: 1.6, shippingCost: null, commission: 0.5, packagingCost: 0.25, lines: [{ name: 'A', quantity: 1, total: 3.33, unitCost: 1 }, { name: 'B', quantity: 2, total: 6.67, unitCost: 2 }] };
  assert.equal(orderResult(order).net, 4.25);
  const rows = orderTransactions(order, []);
  assert.deepEqual(rows.map(line => [line.type, line.amount]), [['Verkocht', 3.33], ['Verkocht', 6.67], ['Gekocht', -0.5]]);
  assert.equal(orderTransactions(order, [], { ...DEFAULT_SETTINGS, bookSurplus: false }).length, 2);
  order.lines[0].unitCost = null;
  assert.equal(orderResult(order).net, null);
});

const MAIL = `Hello,
Order #1234567890
Buyer: ash_k

1x Charizard ex (OBF 125) - 125 - Double Rare - English - NM - 12,00 EUR
2x Pidgey (OBF 207) - 207 - Common - English - NM - Reverse Holo - 0,50 EUR

Article value: 13,00 EUR
Shipping: 1,60 EUR
Total: 14,60 EUR`;

test('order mail: lines, totals and details', () => {
  const order = parseOrderMail({ subject: 'You have sold items', text: MAIL, receivedAt: '2027-01-01T12:00:00Z' });
  assert.deepEqual(order.problems, []);
  assert.deepEqual([order.id, order.buyer, order.shipping, order.date], ['1234567890', 'ash_k', 1.6, '2027-01-01']);
  assert.deepEqual(order.lines.map(line => [line.name, line.quantity, line.total, line.condition, line.reverse]), [
    ['Charizard ex (OBF 125)', 1, 12, 'NM', null], ['Pidgey (OBF 207)', 2, 1, 'NM', true]]);
  // The same mail with line totals instead of unit prices.
  const totals = parseOrderMail({ text: MAIL.replace('0,50 EUR', '1,00 EUR') });
  assert.deepEqual(totals.problems, []);
  assert.equal(totals.lines[1].total, 1);
});

test('order mail: anything that does not add up is reported', () => {
  assert.match(parseOrderMail({ text: MAIL.replace('13,00', '15,00') }).problems[0], /tellen op/);
  assert.match(parseOrderMail({ text: MAIL.replace(/Article[\s\S]*/, '') }).problems[0], /totaalbedrag/);
  assert.match(parseOrderMail({ text: 'Order #1234567890 is betaald' }).problems[0], /Geen kaarten/);
  assert.equal(parseOrderMail({ subject: 'Order 1234567890 was cancelled', text: '' }).cancelled, true);
});

test('order mail: html tables with one cell per column, and .eml files', () => {
  const html = `<html><style>x{}</style><body><p>Verkoop 1234567890</p><table><tr><td>1x</td><td>Mew (MEW 151)</td><td>NM</td><td>&euro; 1.234,50</td></tr></table><div>Artikelwaarde: 1.234,50 &euro;</div></body></html>`;
  const order = parseOrderMail({ text: html });
  assert.deepEqual(order.problems, []);
  assert.equal(order.lines[0].total, 1234.5);
  assert.equal(order.lines[0].name, 'Mew (MEW 151)');
  const eml = `Subject: =?utf-8?Q?Verkoop_Pok=C3=A9mon?=\r\nDate: Fri, 01 Jan 2027 12:00:00 +0000\r\nContent-Type: multipart/alternative; boundary="b"\r\n\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(html).toString('base64')}\r\n--b--\r\n`;
  const mail = readEml(eml);
  assert.equal(mail.subject, 'Verkoop Pokémon');
  assert.equal(parseOrderMail(mail).lines.length, 1);
  assert.equal(htmlToText('a&nbsp;b<br>c'), 'a b\nc');
  assert.deepEqual(['1.234,50 €', '1,234.50', '0,05'].map(parseMoney), [1234.5, 1234.5, 0.05]);
});

// Layout of a real "Please ship" mail; names, address and number are made up.
const SHIP_MAIL = `Hello Verkoper,

testkoper has paid for shipment [1322000001](https://www.cardmarket.com/Orders/1322000001). Please ship the shipment as soon as possible with the indicated shipment method and CONFIRM SHIPPING on Cardmarket.

If you do not ship and confirm shipping within 7 days (or within 7 days after release date, if the shipment contains presale articles), the buyer will be able to cancel the shipment.

The Cardmarket team


Shipment 1322000001
Seller: testverkoper
Buyer: testkoper
Status: Paid

Test Koper
Calle Ejemplo, 9. Puerta 10.
46000 Valencia
Spain

Tracking:

Total sale price: 5,60 EUR
Commission: 0,15 EUR
Net sale price: 5,45 EUR

Contents:

++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++
1x Aerodactyl (151) - R - English - NM 3,00 EUR
Shipping 2,60 EUR
++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++
Total 5,60 EUR


Sammelkartenmarkt GmbH & Co. KG
Nordkapstr. 4, 10439 Berlin, Germany

### This is an automated message ###
`;

test('order mail: the real "Please ship" layout, with a set name instead of a number', () => {
  const order = parseOrderMail({ subject: 'Shipment 1322000001 for testkoper: Please ship', text: SHIP_MAIL });
  assert.deepEqual([order.id, order.buyer, order.shipping, order.commission, order.cancelled, order.unpaid, order.problems], ['1322000001', 'testkoper', 2.6, 0.15, false, false, []]);
  const [line] = order.lines;
  assert.deepEqual([line.name, line.setName, line.condition, line.language, line.quantity, line.total], ['Aerodactyl', '151', 'NM', 'English', 1, 3]);
  assert.equal(parseOrderMail({ text: SHIP_MAIL.replace('Status: Paid', 'Status: Unpaid') }).unpaid, true);

  const item = (id, extra) => normalizeItem({ id, name: 'Aerodactyl (MEW 142)', setName: '151', condition: 'NM', language: 'English', quantity: 1, price: 3, ...extra });
  const match = items => matchOrder(order, items)[0];
  assert.equal(match([item('a'), item('b', { name: 'Aerodactyl (FO 1)', setName: 'Fossil' })]).itemId, 'a');
  // Two versions in one set: the price decides, and without that the user does.
  assert.equal(match([item('a', { price: 9 }), item('b', { idProduct: 8 })]).itemId, 'b');
  assert.match(match([item('a', { price: 9 })]).problem, /Prijs wijkt af/);
  assert.match(match([item('a'), item('b', { reverse: true })]).problem, /2 kaarten/);
  assert.equal(orderTransactions(order, [])[0].cardName, 'Aerodactyl (151)');
});

test('order mail: several cards, promos and rarity codes that are not reverse holo', () => {
  const text = SHIP_MAIL.replace(/1x Aerodactyl.*/, '1x Yveltal (Steam Siege) - RH - English - NM 1,00 EUR\n1x Pikachu V (SWSH Black Star Promos) - P - English - NM 2,50 EUR')
    .replaceAll('5,60', '6,10').replace('0,15', '0,18');
  const order = parseOrderMail({ subject: 'Shipment 1322000001 for testkoper: Please ship', text });
  assert.deepEqual([order.problems, order.commission, order.shipping], [[], 0.18, 2.6]);
  // RH is the rarity Rare Holo.
  assert.deepEqual(order.lines.map(line => [line.name, line.setName, line.condition, line.reverse, line.total]), [
    ['Yveltal', 'Steam Siege', 'NM', null, 1], ['Pikachu V', 'SWSH Black Star Promos', 'NM', null, 2.5]]);

  const item = (id, name, extra) => normalizeItem({ id, name, condition: 'NM', language: 'English', quantity: 1, price: 1, ...extra });
  const url = 'https://www.cardmarket.com/en/Pokemon/Products/Singles/SWSH-Black-Star-Promos/Pikachu-V-SWSH061';
  // The set is recognised by its code, by the page address, or by its label.
  const found = matchOrder(order, [
    item('old', 'Yveltal (XY 78)', { setName: 'XY' }),
    item('y', 'Yveltal [Pitch-Black Spear] (STS 65)', { setName: 'XY: Steam Siege' }),
    item('p', 'Pikachu V (SWSH 061)', { setName: 'Promo', url, price: 2.5 }),
  ]);
  assert.deepEqual(found.map(line => line.itemId), ['y', 'p']);
  assert.equal(matchOrder(order, [item('p', 'Pikachu V (SWSH 061)', { price: 2.5 })])[1].itemId, 'p');
  const [other] = matchOrder(order, [item('old', 'Yveltal (XY 78)', { setName: 'XY' })]);
  assert.deepEqual([other.itemId, /andere set/.test(other.problem)], [null, true]);
});

test('real stock names: level, delta species and set codes with a slash', () => {
  const item = (id, name, setName, price) => normalizeItem({ id, name, setName, condition: 'EX', language: 'English', quantity: 1, price });
  const stock = [item('b', 'Baltoy Lv.11 (GE 60)', 'Great Encounters', 4), item('a', 'Ampharos δ Delta Species (DF 1)', 'EX Dragon Frontiers', 60),
    item('x', 'Mewtwo LV.X (DPPR 28)', 'DP Black Star Promos', 20), item('c', 'Cleffa (SV-P/CS 026)', 'Scarlet & Violet Simplified Chinese Promos', 7)];
  const find = (name, setName, total) => matchOrder({ lines: [{ quantity: 1, name, setName, number: '', condition: 'EX', language: 'English', reverse: null, total }] }, stock)[0].itemId;
  assert.equal(find('Baltoy', 'Great Encounters', 4), 'b');
  assert.equal(find('Baltoy Lv.11', 'Great Encounters', 4), 'b');
  assert.equal(find('Ampharos', 'EX Dragon Frontiers', 60), 'a');
  assert.equal(find('Cleffa', 'Scarlet & Violet Simplified Chinese Promos', 7), 'c');
  // Mewtwo and Mewtwo LV.X are different cards.
  assert.equal(find('Mewtwo', 'DP Black Star Promos', 20), null);
});

test('price advice ignores differences of a few cents', () => {
  const context = { priceOf: () => ({ trend: 0.1 }), lots: new Map(), settings: DEFAULT_SETTINGS, today: '2027-01-02' };
  assert.equal(enrichItem(normalizeItem(row({ price: 0.2 })), context).advice, '');
  assert.equal(enrichItem(normalizeItem(row({ price: 0.9 })), context).advice, 'high');
});

test('a trend below the cheapest offer is replaced by the 30-day average', () => {
  const context = { priceOf: () => ({ trend: 0.02, low: 9.99, avg30: 72.62 }), lots: new Map(), settings: DEFAULT_SETTINGS, today: '2027-01-02' };
  const item = enrichItem(normalizeItem(row({ price: 60 })), context);
  assert.deepEqual([item.trend, item.value, item.trendCorrected, item.advice], [72.62, 72.62, true, 'low']);
  const usual = enrichItem(normalizeItem(row({ price: 5 })), { ...context, priceOf: () => ({ trend: 5, low: 1, avg30: 6 }) });
  assert.deepEqual([usual.trend, usual.trendCorrected], [5, undefined]);
});

test('purchase prices for a group: same amount, percentage and a divided total', () => {
  const items = [{ id: 'a', value: 30, price: 35, quantity: 1 }, { id: 'b', value: 10, price: 5, quantity: 3 }, { id: 'c', value: null, price: 10, quantity: 1 }];
  const sum = rows => Math.round(rows.reduce((total, row) => total + row.cost * items.find(item => item.id === row.id).quantity * 100, 0)) / 100;
  assert.deepEqual(spreadCosts(items, { mode: 'each', amount: 1.5 }).map(row => row.cost), [1.5, 1.5, 1.5]);
  // No trend price: left alone instead of guessed.
  assert.deepEqual(spreadCosts(items, { mode: 'trend', amount: 70 }), [{ id: 'a', cost: 21 }, { id: 'b', cost: 7 }]);
  assert.deepEqual(spreadCosts(items, { mode: 'asking', amount: 50 }).map(row => row.cost), [17.5, 2.5, 5]);
  const total = spreadCosts(items, { mode: 'total', amount: 35 });
  assert.deepEqual(total.map(row => row.cost), [15, 5, 5]);
  for (const amount of [20, 33.33, 0.07, 100.01]) assert.equal(sum(spreadCosts(items, { mode: 'total', amount })), amount);
  assert.deepEqual(spreadCosts(items, { mode: 'each', amount: NaN }), []);
});

test('purchases are found for reverse holos, languages, slabs and other apostrophes', () => {
  const buy = (cardName, amount, extra = {}) => ({ type: 'Gekocht', amount: -amount, cardName, quantity: 1, date: '2026-11-01', description: 'x', ...extra });
  const lots = openLots([
    buy('Feraligatr Lv.53 (MT 8)', 14), buy('Feraligatr Lv.53 (MT 8) (Reverse Holo)', 10), buy('Steelix (m1L 073) (Koreaans)', 4),
    buy('Team Rocket’s Mewtwo ex (DRI 240)', 36), buy('Vanillite (xWHT 027) (Masterball)', 3), buy('Lairon (DRX 79) (Reverse Holo)', 1),
    buy('Cubone (CBB3C 04)', 480, { gradingCompany: 'PSA', gradingValue: '10' }), buy('Torchic (MCD16 2)', 25),
  ]);
  const item = (name, extra = {}) => normalizeItem({ id: 'x', name, language: 'English', condition: 'NM', quantity: 1, ...extra });
  const cost = (...args) => findLot(item(...args), lots)?.unitCost ?? null;
  assert.equal(cost('Feraligatr Lv.53 (MT 8)'), 14);
  assert.equal(cost('Feraligatr Lv.53 (MT 8)', { reverse: true }), 10);
  assert.equal(cost('Steelix (m1L 073)', { language: 'Korean' }), 4);
  assert.equal(cost('Steelix (m1L 073)', { language: 'Japanese' }), null);
  assert.equal(cost("Team Rocket's Mewtwo ex (DRI 240)"), 36);
  assert.equal(cost('Vanillite (xWHT 027)', { reverse: true, comment: 'Masterball' }), 3);
  // Only the reverse holo was bought, so nothing is known about the normal card.
  assert.equal(cost('Lairon (DRX 79)'), null);
  assert.equal(cost('Cubone (CBB3C 04)', { comment: 'PSA 10' }), 480);
  assert.equal(cost('Cubone (CBB3C 04)', { comment: 'PSA 9' }), null);
  assert.equal(cost('Cubone (CBB3C 04)'), null);

  // Sold under the name it was bought with, so profit per card adds up.
  assert.equal(saleName(item("Team Rocket's Mewtwo ex (DRI 240)"), lots).cardName, 'Team Rocket’s Mewtwo ex (DRI 240)');
  assert.equal(saleName(item('Onbekend (MEW 1)', { reverse: true }), lots).cardName, 'Onbekend (MEW 1) (Reverse Holo)');
  const sale = saleName(item('Cubone (CBB3C 04)', { comment: 'PSA 10' }), lots);
  const [sold] = orderTransactions({ id: '1', date: '2027-01-01', lines: [{ name: 'Cubone', quantity: 1, total: 700, sale }] }, []);
  assert.deepEqual([sold.cardName, sold.gradingCompany, sold.gradingValue], ['Cubone (CBB3C 04)', 'PSA', '10']);
});

test('stock received in a trade gets its cost, and cards given away are no longer open', () => {
  const buy = (cardName, amount, date) => ({ type: 'Gekocht', amount: -amount, cardName, quantity: 1, date, description: cardName });
  const of = (cardName, value) => ({ cardName, value, quantity: 1, gradingCompany: '', gradingValue: '' });
  const trades = [{ id: 1, date: '2026-11-14', givenItems: [of('Squirtle (MA 46) (Reverse Holo)', 200)], receivedItems: [of('Zamazenta V (CRZ GG54)', 20), of('Magikarp (PAL 203)', 220)], givenCashAmount: 0, receivedCashAmount: 0 }];
  const lots = openLots([buy('Squirtle (MA 46) (Reverse Holo)', 190, '2026-09-26')], trades);
  const item = name => enrichItem(normalizeItem({ id: 'x', name, language: 'English', quantity: 1, price: 1 }), { priceOf: () => null, lots, settings: DEFAULT_SETTINGS, today: '2026-11-24' });
  const magikarp = item('Magikarp (PAL 203)');
  assert.deepEqual([magikarp.unitCost, magikarp.costSource, magikarp.ageDays], [174.17, 'trades', 10]);
  assert.equal(item('Zamazenta V (CRZ GG54)').unitCost, 15.83);
  assert.equal(lots.has('squirtle (ma 46) (reverse holo)'), false);
});

test('a card sold before the stock import is found in the bookkeeping', () => {
  const line = (name, setName, extra = {}) => ({ name, setName, number: '', condition: 'NM', language: 'English', reverse: null, quantity: 1, total: 1, ...extra });
  const cards = ['Yveltal (STS 65)', 'Yveltal (PAR 205)', 'Pikachu V (SWSH 198)', 'Gengar (MEW 094)', 'Gengar (MEW 094) (Reverse Holo)', 'Abra (MEW 063) (Korean)', 'Mew (XYZ9 1)', 'Snorlax (PPS9 POR 050)'].map(cardName => ({ cardName }));
  const found = (...args) => knownCard(line(...args), cards)?.cardName;
  assert.equal(found('Yveltal', 'Steam Siege'), 'Yveltal (STS 65)');
  assert.equal(found('Pikachu V', 'SWSH Black Star Promos'), 'Pikachu V (SWSH 198)');
  assert.equal(found('Gengar', '151'), undefined); // normal or reverse: unknown
  assert.equal(found('Abra', '151'), undefined);
  assert.equal(found('Abra', '151', { language: 'Korean' }), 'Abra (MEW 063) (Korean)');
  assert.equal(found('Mew', 'Steam Siege'), undefined);
  assert.equal(found('Snorlax', 'Play! Pokémon Prize Pack Series Nine'), 'Snorlax (PPS9 POR 050)');
  assert.equal(found('Snorlax', 'Perfect Order'), undefined);
});

test('an order typed in by hand takes its purchase price from that sale', () => {
  const row = (type, cardName, amount, date, quantity = 1) => ({ type, cardName, amount, quantity, date, description: cardName });
  const sales = saleCosts([
    row('Gekocht', 'Swablu (CRZ GG27)', -4.63, '2026-12-24'), row('Gekocht', 'Golduck (MEP 008)', -0.6, '2026-12-01', 3),
    row('Verkocht', 'Swablu (CRZ GG27)', 6, '2026-12-28'), row('Verkocht', 'Golduck (MEP 008)', 1.5, '2026-12-30', 3), row('Verkocht', 'Jirachi ex (30C 155)', 26, '2026-12-24'),
  ]);
  const costs = (...lines) => costsOfSales({ id: '1', date: '2026-12-27', lines: lines.map(([name, quantity, total]) => ({ name, quantity, total, unitCost: null })) }, sales).map(line => line.unitCost);
  assert.deepEqual(costs(['Swablu', 1, 6], ['Golduck (MEP 008)', 3, 1.5], ['Jirachi ex', 1, 26], ['Swablu', 1, 6], ['Golduck', 1, 1.5]), [4.63, 0.2, null, null, null]);
});

test('order lines get their set and number from the sale, or from the set list', async () => {
  const sales = saleCosts([{ id: 1, type: 'Verkocht', amount: 3, quantity: 1, cardName: 'Helioptile (MEG 143)', description: 'Helioptile (MEG 143)', date: '2026-12-29' }]);
  const [line] = costsOfSales({ id: '1', date: '2026-12-30', lines: [{ name: 'Helioptile', setName: 'Mega Evolution', quantity: 1, total: 3, unitCost: null }] }, sales);
  assert.equal(orderLineName(line), 'Helioptile (MEG 143)');

  const table = { tcgdex: [{ lang: 'en', id: 'hgss1', code: 'HS', name: 'HeartGold SoulSilver' }, { lang: 'en', id: 'swshp', code: '', name: 'SWSH Black Star Promos' }, { lang: 'en', id: 'me01', code: 'MEG', name: 'Mega Evolution' }] };
  const sets = { hgss1: [{ name: 'Lapras', localId: '24' }], swshp: [{ name: 'Pikachu V', localId: 'SWSH198' }], me01: [{ name: 'Marshadow', localId: '076' }, { name: 'Marshadow', localId: '146' }] };
  const fullNames = createCardNames({ table, fetchImpl: async url => ({ ok: true, json: async () => ({ cards: sets[url.split('/').pop()] }) }) });
  assert.deepEqual(await fullNames('Lapras', 'HeartGold & SoulSilver'), ['Lapras (HS 24)']);
  assert.deepEqual(await fullNames('Pikachu V', 'SWSH Black Star Promos'), ['Pikachu V (SWSH 198)']);
  assert.equal((await fullNames('Marshadow', 'Mega Evolution')).length, 2);
  assert.deepEqual(await fullNames('Gengar', 'Onbekend'), []);
});

test('a booked sale is renamed once its number is known', () => {
  const state = { tabs: [{ id: 't', name: 'Main', transactions: [{ id: 1, type: 'Verkocht', amount: 10, quantity: 1, cardName: 'Lapras (HeartGold & SoulSilver)', description: 'Lapras (HeartGold & SoulSilver) #1200000043', date: '2026-12-31' }], trades: [] }], activeTabId: 't' };
  const operation = { kind: 'rename', orderId: '1200000043', from: 'Lapras (HeartGold & SoulSilver)', to: 'Lapras (HS 24)' };
  const next = applyOperation(applyOperation(state, operation), operation);
  assert.equal(next.tabs[0].transactions[0].cardName, 'Lapras (HS 24)');
  assert.equal(next.tabs[0].transactions[0].description, 'Lapras (HS 24) #1200000043');
  assert.equal(next.tabs[0].transactions[0].amount, 10);
});
