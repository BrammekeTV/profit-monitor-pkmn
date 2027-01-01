import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureAppState } from '../profit-monitor-core.mjs';
import { classifyTransaction, computeResult } from '../result-core.mjs';
import { openLots } from '../inventory-core.mjs';
import { applyGrading, describeSubmissions, gradingSwaps, loosePayments, normalizeSubmission, submissionStage } from '../grading-core.mjs';

const buy = (description, amount, date, extra = {}) => ({ type: 'Gekocht', amount: -amount, description, date, ...extra });
const sell = (description, amount, date, extra = {}) => ({ type: 'Verkocht', amount, description, date, ...extra });
const submission = extra => ({ ...normalizeSubmission({ company: 'PSA', sentAt: '2026-02-01', ...extra }), id: 'a', code: 'G-1' });
const row = (result, category) => result.rows.find(entry => entry.category === category);

test('paying a grader is recognised, buying a slab or a card is not', () => {
  const kind = entry => classifyTransaction({ cardName: '', ...entry }).category;
  for (const name of ['Grading Costs', 'Gradingkosten', 'PSA submission maart', 'CGC fee']) assert.equal(kind(buy(name, 9, '')), 'grading', name);
  assert.equal(kind(buy('Mew (MEW 151)', 9, '', { cardName: 'Mew (MEW 151)', gradingCompany: 'PSA' })), 'slabs');
  assert.notEqual(kind(buy('Upgrading Ho-oh (HS 1)', 9, '')), 'grading');
  assert.notEqual(kind(sell('Grading Costs', 9, '')), 'grading');
});

test('the purchase price moves from the raw card to the slab and the fee is its own cost', () => {
  const transactions = [
    buy('Mew (MEW 151)', 40, '2026-01-01', { quantity: 2 }),
    buy('Gradingkosten PSA G-1', 25, '2026-02-01', { category: 'grading', cardName: '' }),
    sell('Mew (MEW 151)', 120, '2026-04-01', { gradingCompany: 'PSA', gradingValue: '10' }),
  ];
  const list = [submission({ gradedAt: '2026-03-01', fee: 25, cards: [{ name: 'Mew (MEW 151)', purchase: 'Mew (MEW 151)', grade: '10' }] })];
  const trades = gradingSwaps(list);
  const result = computeResult(transactions, { trades });
  assert.equal(row(result, 'slabs').result, 100);
  assert.equal(row(result, 'grading').result, -25);
  assert.equal(result.net, 75);
  assert.deepEqual([...openLots(transactions, trades).values()].map(lot => [lot.quantity, lot.unitCost, lot.gradingCompany]), [[1, 20, '']]);
  const [shown] = describeSubmissions(list, { transactions, trades, today: '2026-05-01' });
  assert.equal(shown.costBooked, true);
  assert.deepEqual([shown.cards[0].unitCost, shown.cards[0].sold, shown.result], [20, true, 75]);
});

test('a card without a purchase keeps the cost that was typed in, and an unknown one stays unknown', () => {
  const list = [submission({ fee: 30, returnedAt: '2026-03-01', cards: [{ name: 'Mew (MEW 151)', cost: 5, grade: '9', value: 50 }, { name: 'Abra (MEW 63)', grade: '8' }] })];
  const [shown] = describeSubmissions(list, { transactions: [], trades: gradingSwaps(list) });
  assert.deepEqual(shown.cards.map(card => card.unitCost), [5, null]);
  assert.deepEqual([shown.cost, shown.share, shown.cards[0].result, shown.cards[1].result, shown.unknownCost], [30, 15, 30, null, 1]);
  assert.equal(shown.costBooked, false);
});

test('before the grade is known the card is still the raw card', () => {
  const list = [submission({ expectedAt: '2026-03-01', cards: [{ name: 'Mew (MEW 151)', purchase: 'Mew (MEW 151)' }] })];
  assert.deepEqual(gradingSwaps(list), []);
  assert.equal(submissionStage(list[0]), 'sent');
  const [shown] = describeSubmissions(list, { transactions: [], trades: [], purchases: [{ cardName: 'Mew (MEW 151)', unitCost: 12 }], today: '2026-04-01' });
  assert.deepEqual([shown.cards[0].unitCost, shown.overdue], [12, true]);
});

test('bookings of a submission can be repeated, changed, linked and removed', () => {
  const start = ensureAppState({ tabs: [{ id: 't', name: 'T', transactions: [buy('Grading Costs', 79.9, '2026-01-05', { id: 1 }), buy('Gradingkosten PSA G-12', 5, '2026-01-06', { id: 2 })] }], activeTabId: 't' });
  const rows = state => state.tabs[0].transactions.map(entry => [entry.description, entry.amount]);
  const book = { kind: 'grading', code: 'G-1', company: 'PSA', amount: 25, date: '2026-02-01' };
  const once = applyGrading(start, book);
  assert.deepEqual(rows(applyGrading(once, book)), rows(once));
  assert.equal(rows(applyGrading(once, { ...book, amount: 30 })).at(-1)[1], -30);
  const link = { kind: 'grading-link', code: 'G-1', transactionId: 1 };
  const linked = applyGrading(start, link);
  assert.deepEqual(rows(linked)[0], ['Grading Costs (G-1)', -79.9]);
  assert.deepEqual(rows(applyGrading(linked, link)), rows(linked));
  assert.deepEqual(loosePayments(linked.tabs[0].transactions), []);
  // Removing the booking leaves a purchase typed in by the user, and G-12 is another one.
  const both = applyGrading(linked, book);
  assert.equal(rows(both).length, 3);
  assert.deepEqual(rows(applyGrading(both, { kind: 'grading-clear', code: 'G-1' })), rows(start));
});

test('a slab that is sent in again takes its purchase price to the new grade', () => {
  const transactions = [
    buy('Mew (MEW 151)', 20, '2026-01-01'),
    buy('Mew (MEW 151)', 120, '2026-01-02', { gradingCompany: 'BGS', gradingValue: '9.5' }),
  ];
  const card = { name: 'Mew (MEW 151)', purchase: 'Mew (MEW 151)', purchaseCompany: 'BGS', purchaseGrade: '9.5' };
  const purchases = [...openLots(transactions).values()];
  const [away] = describeSubmissions([submission({ cards: [card] })], { transactions, trades: [], purchases });
  assert.equal(away.cards[0].unitCost, 120);
  const list = [submission({ gradedAt: '2026-03-01', cards: [{ ...card, grade: '10' }] })];
  const trades = gradingSwaps(list);
  assert.equal(describeSubmissions(list, { transactions, trades })[0].cards[0].unitCost, 120);
  assert.deepEqual([...openLots(transactions, trades).values()].map(lot => [lot.gradingCompany, lot.unitCost]).sort(), [['', 20], ['PSA', 120]]);
});
