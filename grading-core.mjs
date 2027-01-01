// Grading submissions without any I/O: what was sent, what it cost and what
// it yielded. The money itself stays in the transactions: a grading purchase
// belongs to a submission when its description has the code, e.g. "(G-3)".
import {
  TYPE_BUY, appendTransactions, ensureAppState, getGradeNumber, normalizeGradingCompany, normalizeGradingValue,
  normalizeTransaction, roundMoney,
} from './profit-monitor-core.mjs';
import { productKey, productRecords, saleCosts, tradeCosts } from './result-core.mjs';

export const GRADING_STAGES = ['prepare', 'sent', 'grading', 'graded', 'returned'];
const DATE_OF_STAGE = { sent: 'sentAt', grading: 'arrivedAt', graded: 'gradedAt', returned: 'returnedAt' };
export const stageDate = stage => DATE_OF_STAGE[stage] || '';

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const day = value => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(value)) ? String(value) : '');
const amountOrNull = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? roundMoney(number) : null;
};

// A slab can be sent in again, so the purchase may already have a grade.
function boughtGrade(card) {
  const purchaseCompany = card.purchase ? normalizeGradingCompany(card.purchaseCompany) : '';
  return { purchaseCompany, purchaseGrade: purchaseCompany ? normalizeGradingValue(purchaseCompany, card.purchaseGrade) : '' };
}
export const purchaseKey = (name, company, grade) => [name, company || '', grade || ''].join('|');
export const cardPurchaseKey = card => (card.purchase ? purchaseKey(card.purchase, card.purchaseCompany, card.purchaseGrade) : '');

export function normalizeSubmission(raw = {}) {
  const company = normalizeGradingCompany(raw.company) || 'PSA';
  return {
    id: String(raw.id ?? ''), code: String(raw.code ?? ''), company,
    service: text(raw.service, 80), number: text(raw.number, 40), note: text(raw.note, 500),
    ...Object.fromEntries(Object.values(DATE_OF_STAGE).map(name => [name, day(raw[name])])),
    expectedAt: day(raw.expectedAt), paidAt: day(raw.paidAt), createdAt: day(raw.createdAt),
    fee: amountOrNull(raw.fee), shipping: amountOrNull(raw.shipping), booked: raw.booked === true,
    cards: (Array.isArray(raw.cards) ? raw.cards : []).slice(0, 500).map(card => ({
      name: text(card.name), quantity: Math.min(999, Math.max(1, Number.parseInt(card.quantity, 10) || 1)),
      // The open purchase this card came from; without one, `cost` is what it cost per piece.
      purchase: text(card.purchase), ...boughtGrade(card), cost: amountOrNull(card.cost), value: amountOrNull(card.value),
      grade: normalizeGradingValue(company, card.grade), cert: text(card.cert, 30).replace(/[^\w-]/g, ''), itemId: text(card.itemId, 60),
    })).filter(card => card.name),
  };
}

export const submissionStage = submission => GRADING_STAGES.findLast(stage => stage === 'prepare' || submission[DATE_OF_STAGE[stage]]);

const swapId = (submission, index) => `grading-${submission.id}-${index}`;
const graded = submission => submission.gradedAt || submission.returnedAt || submission.sentAt || submission.createdAt;

// A graded card is no longer the card that was bought. Written as a trade with
// yourself, its purchase price moves from the raw card to the slab.
export function gradingSwaps(submissions = []) {
  return submissions.flatMap(submission => submission.cards.flatMap((card, index) => (!card.grade ? [] : [{
    id: swapId(submission, index), date: graded(submission),
    givenItems: card.purchase ? [{ cardName: card.purchase, quantity: card.quantity, value: 1, gradingCompany: card.purchaseCompany, gradingValue: card.purchaseGrade }] : [],
    givenCashAmount: card.purchase ? 0 : roundMoney((card.cost || 0) * card.quantity),
    receivedItems: [{ cardName: card.purchase || card.name, quantity: card.quantity, value: 1, gradingCompany: submission.company, gradingValue: card.grade }],
    receivedCashAmount: 0,
  }])));
}

const hasCode = (description, code) => new RegExp(`(^|[^\\w-])${code}(?![\\w-])`).test(description || '');
const isLinked = (description, code) => String(description || '').includes(`(${code})`);
const anyCode = /(^|[^\w-])G-\d+(?![\w-])/;

// Repeatable on any state, like the bookings of orders.
export function applyGrading(rawState, operation) {
  const state = ensureAppState(rawState);
  const { code, kind } = operation;
  const edit = change => ({ ...state, tabs: state.tabs.map(tab => ({ ...tab, transactions: tab.transactions.flatMap(change) })) });
  if (kind === 'grading-link') {
    return edit(row => (row.id === operation.transactionId && row.type === TYPE_BUY && !anyCode.test(row.description)
      ? [{ ...row, description: `${row.description} (${code})`.trim(), category: 'grading' }] : [row]));
  }
  if (kind === 'grading-clear') {
    return edit(row => (!hasCode(row.description, code) ? [row] : isLinked(row.description, code)
      ? [{ ...row, description: row.description.replace(`(${code})`, '').replace(/\s+/g, ' ').trim() }] : []));
  }
  const own = row => hasCode(row.description, code) && !isLinked(row.description, code);
  const entry = { type: TYPE_BUY, amount: -operation.amount, date: operation.date, description: `Gradingkosten ${operation.company} ${code}`, cardName: '', category: 'grading', quantity: 1 };
  if (state.tabs.some(tab => tab.transactions.some(own))) {
    return edit(row => (!own(row) ? [row] : operation.amount > 0 ? [{ ...row, amount: entry.amount, date: entry.date, description: entry.description }] : []));
  }
  if (!(operation.amount > 0)) return state;
  const open = state.tabs.filter(tab => !tab.archived);
  const target = open.find(tab => tab.id === operation.tabId) || open[0];
  return { ...appendTransactions({ ...state, activeTabId: target.id }, [entry]), activeTabId: state.activeTabId };
}

// Everything the Grading page shows. `trades` includes the grading swaps.
export function describeSubmissions(submissions, { transactions, trades, rules = {}, items = [], purchases = [], today = '' }) {
  const payments = transactions.map(normalizeTransaction).filter(row => row.type === TYPE_BUY && anyCode.test(row.description));
  const swaps = new Map(submissions.length ? tradeCosts(transactions, trades, rules).map(trade => [trade.id, trade]) : []);
  const openCost = new Map(purchases.map(row => [purchaseKey(row.cardName, row.gradingCompany, row.gradingValue), row.unitCost]));
  const sales = (submissions.length ? saleCosts(transactions, trades, rules) : []).filter(row => row.gradingCompany).map(row => ({ ...row, left: row.quantity }));
  return submissions.map(submission => {
    const stage = submissionStage(submission);
    const pieces = submission.cards.reduce((total, card) => total + card.quantity, 0);
    const paid = payments.filter(row => hasCode(row.description, submission.code))
      .map(row => ({ id: row.id, date: row.date, amount: Math.abs(row.amount), description: row.description }));
    const typed = roundMoney((submission.fee || 0) + (submission.shipping || 0));
    // What was really paid wins over what was typed in.
    const cost = paid.length ? roundMoney(paid.reduce((total, row) => total + row.amount, 0)) : typed;
    const share = pieces ? cost / pieces : 0;
    const cards = submission.cards.map((card, index) => {
      const swap = swaps.get(swapId(submission, index));
      const given = swap?.given[0];
      const unitCost = swap ? (card.purchase && given?.uncosted ? null : card.purchase || card.cost !== null ? swap.received[0].unitCost : null)
        : card.purchase ? openCost.get(cardPurchaseKey(card)) ?? null : card.cost;
      let soldFor = null;
      if (card.grade) {
        const key = productKey(card.purchase || card.name);
        const own = sales.filter(row => row.left > 0 && productKey(row.name) === key && row.gradingCompany === submission.company && row.gradingValue === card.grade && row.date >= graded(submission));
        if (own.reduce((total, row) => total + row.left, 0) >= card.quantity) {
          let left = card.quantity;
          soldFor = 0;
          for (const row of own) {
            const taken = Math.min(left, row.left);
            soldFor += row.amount * taken / row.quantity;
            row.left -= taken;
            left -= taken;
            if (!left) break;
          }
        }
      }
      const stocked = items.find(item => item.id === card.itemId);
      const value = soldFor !== null ? roundMoney(soldFor / card.quantity) : stocked?.value ?? card.value;
      const invested = roundMoney(((unitCost || 0) + share) * card.quantity);
      return {
        ...card, unitCost, value, sold: soldFor !== null, stocked: Boolean(stocked?.quantity),
        gradeNumber: getGradeNumber(submission.company, card.grade), invested,
        result: value === null ? null : roundMoney(value * card.quantity - invested),
      };
    });
    const valued = cards.filter(card => card.result !== null);
    return {
      ...submission, stage, pieces, paid, cost, costBooked: paid.length > 0, share: roundMoney(share), cards,
      purchase: roundMoney(cards.reduce((total, card) => total + (card.unitCost || 0) * card.quantity, 0)),
      unknownCost: cards.filter(card => card.unitCost === null).length,
      value: valued.length ? roundMoney(valued.reduce((total, card) => total + card.value * card.quantity, 0)) : null,
      result: valued.length ? roundMoney(valued.reduce((total, card) => total + card.result, 0)) : null,
      overdue: Boolean(submission.expectedAt && submission.expectedAt < today && stage !== 'returned'),
    };
  }).sort((a, b) => (a.stage === 'returned') - (b.stage === 'returned') || (b.sentAt || '9').localeCompare(a.sentAt || '9') || b.code.localeCompare(a.code, 'nl', { numeric: true }));
}

// Grading purchases that do not belong to a submission yet.
export const loosePayments = (transactions, rules = {}) => productRecords(transactions, rules)
  .filter(row => row.category === 'grading' && row.type === TYPE_BUY && !anyCode.test(row.description))
  .map(row => ({ id: row.id, date: row.date, amount: Math.abs(row.amount), description: row.description }))
  .sort((a, b) => b.date.localeCompare(a.date));
