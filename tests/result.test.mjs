import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureAppState, computeProfitByCard } from '../profit-monitor-core.mjs';
import { classifyItem, classifyTransaction, computeResult, inferSealedType, packagingPerOrder, productOverview, setProductCategory, spendingOverview, tradeCosts } from '../result-core.mjs';
import { csvText } from '../v2/csv.mjs';

const buy = (description, amount, date, extra = {}) => ({ type: 'Gekocht', amount: -amount, description, date, ...extra });
const sell = (description, amount, date, extra = {}) => ({ type: 'Verkocht', amount, description, date, ...extra });

test('sealed types are recognised from the name, cards are not', () => {
  const expected = {
    'Destined Rivals Elite Trainer Box': 'etb', 'Aquapolis Booster Box': 'booster-box', 'Surging Sparks Booster Bundle': 'bundle',
    'Emerging Powers Booster': 'booster', 'Shining Fates Mini Tins: Celebi Tin': 'tin', 'Unbroken Bonds: Typhlosion 3-Pack Blister': 'blister',
    'Mega Latios Collection': 'collection', 'Triumphant: Verdant Frost Theme Deck': 'deck', 'Booster Energy Capsule (PAR 1)': '', 'Martini': '',
  };
  for (const [name, type] of Object.entries(expected)) assert.equal(inferSealedType(name), type, name);
  assert.equal(classifyItem({ name: 'Iets', category: 'Elite-Trainer-Boxes' }).sealedType, 'etb');
  assert.equal(classifyItem({ name: 'Mew (MEW 151)', category: 'Singles', graded: true }).category, 'slabs');
});

test('categories: explicit choice, then the rule for the name, then the description', () => {
  const kind = (row, rules) => classifyTransaction({ cardName: '', ...row }, rules).category;
  assert.equal(kind(buy('100 toploaders', 8, '')), 'packaging');
  assert.equal(kind(sell('100 toploaders', 8, '')), '');
  assert.equal(kind(sell('Overschot Cardmarket mei', 8, '')), 'surplus');
  assert.equal(kind(buy('Commissie Cardmarket #1234567', 8, '')), 'commission');
  assert.equal(kind(buy('Vinted', 8, '')), '');
  assert.equal(kind(buy('Vinted', 8, ''), { vinted: { category: 'singles' } }), 'singles');
  assert.equal(kind(buy('Vinted', 8, '', { category: 'packaging' }), { vinted: { category: 'singles' } }), 'packaging');
});

const history = [
  buy('Mew (MEW 151)', 10, '2026-01-01', { quantity: 2 }),
  buy('Paldea Evolved Booster Box', 100, '2026-01-02'),
  buy('Verzenddozen', 12, '2026-02-01'),
  buy('Vinted', 30, '2026-02-02'),
  sell('Mew (MEW 151) #1234567', 9, '2026-02-03', { quantity: 1 }),
  sell('Paldea Evolved Booster Box', 140, '2026-02-04'),
  sell('Gengar (TEF 193)', 20, '2026-02-05'),
  sell('Overschot Cardmarket #1234567', 0.4, '2026-02-03'),
  buy('Overschot Cardmarket #7654321', 1, '2026-02-06'),
];

test('result: sold stock against its own purchase price, costs in the month paid', () => {
  const result = computeResult(history, { from: '2026-02-01', to: '2026-02-28' });
  const row = category => result.rows.find(entry => entry.category === category);
  assert.deepEqual([row('singles').revenue, row('singles').cost, row('singles').uncosted, row('singles').uncostedRevenue], [29, 5, 1, 20]);
  assert.deepEqual([row('sealed').result, row('packaging').result, row('surplus').result], [40, -12, -0.6]);
  assert.equal(result.net, 51.4);
  assert.deepEqual(result.unassigned, { count: 1, sold: 0, bought: 30 });
  assert.equal(result.sealedTypes[0].type, 'booster-box');
  // The order knew what the Gengar cost.
  const orders = [{ id: '', status: 'booked', date: '2026-02-05', lines: [{ name: 'Gengar (TEF 193)', unitCost: 15 }] }];
  assert.equal(computeResult(history, { orders }).rows[0].cost, 20);
});

test('months add up to the whole, and the cost equals the per-card table', () => {
  const result = computeResult(history);
  assert.equal(Math.round(result.months.reduce((sum, month) => sum + month.net, 0) * 100), Math.round(result.net * 100));
  const cards = computeProfitByCard(history.filter(row => !/Overschot|Vinted|dozen/.test(row.description)));
  const stock = result.rows.filter(row => row.stock);
  assert.equal(stock.reduce((sum, row) => sum + row.cost, 0), cards.reduce((sum, row) => sum + row.allocatedBuyCost, 0));
});

test('packaging per order needs enough orders', () => {
  const rows = [buy('Enveloppen', 20, '2026-06-01'), sell('Oud #1000000', 5, '2026-05-01')];
  assert.equal(packagingPerOrder(rows, {}, '2026-12-31').perOrder, null);
  for (let i = 0; i < 16; i += 1) rows.push(sell(`Mew (MEW 151) #20000${10 + i}`, 5, '2026-07-01'), sell(`Overschot Cardmarket #20000${10 + i}`, 1, '2026-07-01'));
  const rate = packagingPerOrder(rows, {}, '2026-12-31');
  assert.deepEqual([rate.orders, rate.perOrder], [16, 1.25]);
});

test('a curly apostrophe is the same card', () => {
  const buy = { type: 'Gekocht', amount: -36, cardName: 'Team Rocket’s Mewtwo ex (DRI 240)', description: 'Team Rocket’s Mewtwo ex (DRI 240)', quantity: 1, date: '2026-10-01' };
  const sell = { ...buy, type: 'Verkocht', amount: 47, cardName: "Team Rocket's Mewtwo ex (DRI 240)", description: "Team Rocket's Mewtwo ex (DRI 240)", date: '2026-10-02' };
  assert.equal(computeResult([buy, sell]).rows.find(row => row.category === 'singles').cost, 36);
});

test('the same card in two conditions keeps both purchase prices', () => {
  const sale = { type: 'Verkocht', amount: 10, cardName: 'Gengar ex (30C 154)', description: 'Gengar ex (30C 154) #1111111', quantity: 1, date: '2026-10-02' };
  const order = { id: '1111111', lines: [{ name: sale.cardName, quantity: 1, unitCost: 10 }, { name: sale.cardName, quantity: 1, unitCost: 2 }] };
  const { rows } = computeResult([sale, sale], { orders: [order] });
  assert.equal(rows.find(row => row.category === 'singles').cost, 12);
});

test('a chosen category covers all entries of that product and survives saving', () => {
  let state = ensureAppState({ tabs: [{ id: 't', name: 'T', transactions: history }] });
  assert.ok(!('productCategories' in state));
  state = ensureAppState(JSON.stringify(setProductCategory(state, ['Vinted'], 'sealed', 'tin')));
  const rows = productOverview(state.tabs[0].transactions, [{ name: 'Vinted', category: 'Handmatig', quantity: 2 }], state.productCategories);
  const vinted = rows.find(row => row.key === 'vinted');
  assert.deepEqual([vinted.category, vinted.sealedType, vinted.stock, vinted.bought], ['sealed', 'tin', 2, 30]);
  state = setProductCategory(state, ['Vinted'], '');
  assert.deepEqual(state.productCategories, {});
});

test('packaging per order ignores the time when sales had no order number', () => {
  const sell = (date, id) => ({ type: 'Verkocht', amount: 5, cardName: 'Mew ex (MEW 151)', quantity: 1, date, description: `Mew ex (MEW 151)${id ? ` #${id}` : ''}` });
  const pack = (date, amount) => ({ type: 'Gekocht', amount: -amount, cardName: '', quantity: 1, date, description: 'Verpakkingskosten' });
  const old = [pack('2026-09-01', 100), ...Array.from({ length: 60 }, (_, i) => sell('2026-10-01', i < 12 ? 1000000 + i : 0))];
  const before = packagingPerOrder(old, {}, '2027-01-31');
  assert.deepEqual([before.perOrder, before.unnumbered], [null, true]);
  const now = [...old, pack('2027-01-02', 6), ...Array.from({ length: 12 }, (_, i) => sell('2027-01-02', 2000000 + i))];
  assert.equal(packagingPerOrder(now, {}, '2027-01-31').perOrder, 0.5);
});

test('a trade passes the cost of the cards given on to the cards received', () => {
  const swap = (id, date, given, received, paid = 0, got = 0) => ({ id, date, givenItems: given, receivedItems: received, givenCashAmount: paid, receivedCashAmount: got });
  const of = (cardName, value, quantity = 1) => ({ cardName, value, quantity, gradingCompany: '', gradingValue: '' });
  const card = (name, amount, date, quantity = 1) => (amount < 0 ? buy : sell)(name, Math.abs(amount), date, { cardName: name, quantity });
  const transactions = [card('Dawn (PFL 129)', -20, '2026-09-01'), card('Mew ex (MEW 151)', 30, '2026-10-01'), buy('Pitch Black Elite Trainer Box', 60, '2026-09-26', { cardName: '' }), card('Charmander (SVP 044)', 50, '2026-10-05')];
  const trades = [
    swap(1, '2026-09-27', [of('Dawn (PFL 129)', 25)], [of('Mew ex (MEW 151)', 30), of('Abra (MEW 63)', 5, 2)], 10),
    swap(2, '2026-09-27', [of('Pitch Black Elite Trainer Box', 75)], [of('Charmander (SVP 044)', 50)], 0, 36),
    swap(3, '2026-11-01', [of('Toxtricity (MEP 017)', 20)], [of('Raikou ex (DLR 121)', 3)], 0, 17),
    swap(4, '2026-11-02', [of('Abra (MEW 63)', 5)], [of('Ditto (MEW 132)', 5)]),
  ];
  // 20 + 10 cash over 40 of value; a card from one trade can go into the next.
  assert.deepEqual(tradeCosts(transactions, trades).map(trade => trade.received.map(item => item.unitCost)), [[22.5, 3.75], [24], [0], [3.75]]);
  const result = computeResult(transactions, { trades });
  const singles = result.rows.find(row => row.category === 'singles');
  // 30 - 22.50, 50 - 24, and 17 cash for a card that had cost nothing.
  assert.deepEqual([singles.result, singles.sold, singles.uncostedRevenue, result.net], [50.5, 2, 0, 50.5]);
  assert.deepEqual(computeResult(transactions, { trades, from: '2026-11-01' }).net, 17);
});

test('the balance counts every purchase, the profit only what was sold', () => {
  const transactions = [
    buy('Mew (MEW 151)', 40, '2026-01-01', { quantity: 2 }),
    sell('Mew (MEW 151)', 50, '2026-01-10'),
    buy('Vinted', 7, '2026-01-11'),
    sell('Mew (MEW 151)', 30, '2026-02-01'),
  ];
  const result = computeResult(transactions);
  assert.deepEqual(result.months.map(month => [month.net, month.stockChange, month.balance]), [[30, -20, 3], [10, 20, 30]]);
  assert.equal(result.balance, 33);
});

test('csv for Dutch Excel: decimal commas, quotes and no formulas', () => {
  assert.equal(csvText(['Naam', 'Bedrag'], [['Mew; "oud"', 1234.5], ['=1+1', null], ['-', -2]]), 'Naam;Bedrag\r\n"Mew; ""oud""";1234,5\r\n\'=1+1;\r\n\'-;-2');
});

test('the gain on a trade is kept apart from sales', () => {
  const trade = { id: 1, date: '2026-11-14', givenItems: [{ cardName: 'Toxtricity (MEP 017)', quantity: 1, value: 20 }], receivedItems: [{ cardName: 'Raikou ex (DLR 121)', quantity: 1, value: 3 }], givenCashAmount: 0, receivedCashAmount: 17 };
  const { months: [month] } = computeResult([{ id: 1, type: 'Verkocht', amount: 5, description: 'Mew (MEW 151)', date: '2026-11-02' }], { trades: [trade] });
  const singles = month.rows.find(row => row.category === 'singles');
  assert.equal(month.balance, 5);
  assert.equal(singles.revenue - singles.traded, 5);
  assert.equal(singles.traded, 17);
});

test('spending: every cost once, large other costs by name, moved money left out', () => {
  const rules = setProductCategory({}, ['Tafelkosten', 'Extra ticket', 'Overdracht vorige winst'], 'other').productCategories;
  const { total, rows } = spendingOverview([
    buy('Mew ex (MEW 151)', 60, '2026-11-02'), buy('Mew ex (MEW 151)', 15, '2026-12-02'), sell('Mew ex (MEW 151)', 90, '2026-12-03'),
    buy('100 toploaders', 10, '2026-12-01'), buy('Overschot Cardmarket', 1, '2026-12-04'), buy('Tafelkosten', 13.5, '2026-12-05'),
    buy('Extra ticket', 0.5, '2026-12-05'), buy('Overdracht vorige winst', 500, '2026-12-06'),
  ], rules);
  assert.equal(total, 100);
  assert.deepEqual(rows.map(row => [row.label, row.total, row.share]), [
    ['Singles', 75, 0.75], ['Tafelkosten', 13.5, 0.135], ['Verpakkingsmateriaal', 10, 0.1], ['Verzendkosten', 1, 0.01], ['Overig', 0.5, 0.005],
  ]);
  assert.deepEqual(rows[0].months, { '2026-11': 60, '2026-12': 15 });
});
