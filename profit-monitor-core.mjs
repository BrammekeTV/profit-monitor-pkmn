export const STORAGE_KEY = 'profit-monitor-pkmn';
export const DEFAULT_TAB_NAME = 'Default';
export const TYPE_SELL = 'Verkocht';
export const TYPE_BUY = 'Gekocht';
// What a transaction is about; '' or absent = derived from its description.
export const PRODUCT_CATEGORIES = ['singles', 'slabs', 'sealed', 'bulk', 'surplus', 'commission', 'packaging', 'grading', 'shipping', 'other'];
export const SEALED_TYPES = ['booster-box', 'etb', 'bundle', 'booster', 'blister', 'tin', 'collection', 'deck', 'other'];
// An order line as shown and booked: mails give the set apart from the name.
// The card as the bookkeeping knows it, with set and number; else as the mail wrote it.
export const orderLineName = line => line.sale?.cardName || (line.setName && !/\([^()]+\)\s*$/.test(line.name) ? `${line.name} (${line.setName})` : line.name);
export const TRADE_SIDE_GIVEN = 'givenItems';
export const TRADE_SIDE_RECEIVED = 'receivedItems';
export const GRADING_COMPANY_OPTIONS = ['PSA', 'BGS', 'CGC', 'TAG'];
// Official grading scales, top grade first.
//   value: what is stored on a transaction (unique per company)
//   grade: the number printed on the slab
//   label: the grade name
// CGC and TAG both have two kinds of 10 (Pristine and Gem Mint) and Beckett
// has Black Label and Pristine 10s, so those special 10s get their own value.
// Sources: taggrading.com/pages/scale, psacard.com/gradingstandards,
// beckett.com/grading#scale, cgcgrading.com/grading-scales
function scale(entries) {
  return Object.freeze(entries.map(([value, label, grade = value]) => Object.freeze({ value, grade, label })));
}

export const GRADING_SCALE_BY_COMPANY = Object.freeze({
  PSA: scale([
    ['10', 'Gem Mint'],
    ['9', 'Mint'],
    ['8.5', 'NM-MT'],
    ['8', 'NM-MT'],
    ['7.5', 'Near Mint'],
    ['7', 'Near Mint'],
    ['6.5', 'EX-MT'],
    ['6', 'EX-MT'],
    ['5.5', 'Excellent'],
    ['5', 'Excellent'],
    ['4.5', 'VG-EX'],
    ['4', 'VG-EX'],
    ['3.5', 'Very Good'],
    ['3', 'Very Good'],
    ['2.5', 'Good'],
    ['2', 'Good'],
    ['1.5', 'Fair'],
    ['1', 'Poor'],
  ]),
  BGS: scale([
    ['10-black', 'Black Label Pristine', '10'],
    ['10', 'Pristine'],
    ['9.5', 'Gem Mint'],
    ['9', 'Mint'],
    ['8.5', 'NM-MT+'],
    ['8', 'NM-MT'],
    ['7.5', 'NM+'],
    ['7', 'NM'],
    ['6.5', 'EX-MT+'],
    ['6', 'EX-MT'],
    ['5.5', 'EX+'],
    ['5', 'EX'],
    ['4.5', 'VG-EX+'],
    ['4', 'VG-EX'],
    ['3.5', 'VG+'],
    ['3', 'VG'],
    ['2.5', 'Good+'],
    ['2', 'Good'],
    ['1.5', 'Fair'],
    ['1', 'Poor'],
  ]),
  CGC: scale([
    ['10-pristine', 'Pristine', '10'],
    ['10', 'Gem Mint'],
    ['9.5', 'Mint+'],
    ['9', 'Mint'],
    ['8.5', 'NM/Mint+'],
    ['8', 'NM/Mint'],
    ['7.5', 'Near Mint+'],
    ['7', 'Near Mint'],
    ['6.5', 'Ex/NM+'],
    ['6', 'Ex/NM'],
    ['5.5', 'Excellent+'],
    ['5', 'Excellent'],
    ['4.5', 'VG/Ex+'],
    ['4', 'VG/Ex'],
    ['3.5', 'Very Good+'],
    ['3', 'Very Good'],
    ['2.5', 'Good+'],
    ['2', 'Good'],
    ['1.5', 'Fair'],
    ['1', 'Poor'],
  ]),
  TAG: scale([
    ['10-pristine', 'Pristine', '10'],
    ['10', 'Gem Mint'],
    ['9', 'Mint'],
    ['8.5', 'NM MT+'],
    ['8', 'NM MT'],
    ['7.5', 'NM+'],
    ['7', 'NM'],
    ['6.5', 'EX MT+'],
    ['6', 'EX MT'],
    ['5.5', 'EX+'],
    ['5', 'EX'],
    ['4.5', 'VG EX+'],
    ['4', 'VG EX'],
    ['3.5', 'VG+'],
    ['3', 'VG'],
    ['2.5', 'Good+'],
    ['2', 'Good'],
    ['1.5', 'Fair'],
    ['1', 'Poor'],
  ]),
});

export function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

// Formats a Date as YYYY-MM-DD using the *local* calendar date (not UTC),
// so a sale entered at 00:30 in Amsterdam is stored under that same day.
export function localDateISO(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function todayISO(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  return localDateISO(date);
}

function buildValidDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  // Reject impossible dates like 2026-02-31.
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

// Excel stores dates as serial day numbers counted from 1899-12-30.
// Only values in this range (≈1927–2173) are treated as dates.
const EXCEL_SERIAL_MIN = 10000;
const EXCEL_SERIAL_MAX = 99999;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

export function excelSerialToISO(serial) {
  const value = Number(serial);
  if (!Number.isFinite(value) || value < EXCEL_SERIAL_MIN || value > EXCEL_SERIAL_MAX) return null;
  const date = new Date(EXCEL_EPOCH_MS + Math.floor(value) * 86400000);
  return date.toISOString().slice(0, 10);
}

export function normalizeDate(value, fallback = todayISO()) {
  if (typeof value === 'number') {
    return excelSerialToISO(value) ?? fallback;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : localDateISO(value);
  }
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;

  // Excel serial number stored as text, e.g. "46022" or "46022.5"
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return excelSerialToISO(trimmed) ?? fallback;
  }

  // ISO: 2026-10-26 (optionally followed by a time part)
  const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/);
  if (iso) return buildValidDate(iso[1], iso[2], iso[3]) ?? fallback;

  // Dutch/European: 26-10-2026, 26/10/2026, 26.10.2026 (day first)
  const european = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (european) return buildValidDate(european[3], european[2], european[1]) ?? fallback;

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? fallback : localDateISO(parsed);
}

export function normalizeQuantity(value) {
  const quantity = Number.parseInt(value, 10);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

export function normalizeTabName(name) {
  return String(name ?? '').trim();
}

// Phones and Cardmarket write Team Rocket’s, a keyboard Team Rocket's.
export function normalizeCardKey(cardName) {
  return normalizeTabName(cardName).toLocaleLowerCase().replace(/[’‘`´]/g, "'");
}

export function inferCardName(description = '') {
  const lines = String(description)
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  if (lines.length !== 1) return '';

  const line = lines[0].replace(/\s+#\d+\s*$/g, '').trim();
  // Strip optional quantity prefix like "2 x", "2x", "2 X"
  const stripped = line.replace(/^\d+\s*[xX×]\s*/, '');
  return stripped.trim();
}

export function inferQuantity(description = '') {
  const lines = String(description)
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  if (lines.length !== 1) return null;

  const match = lines[0].match(/^(\d+)\s*[xX×]\s*/);
  if (!match) return null;
  const qty = Number.parseInt(match[1], 10);
  return Number.isFinite(qty) && qty > 0 ? qty : null;
}

export function normalizeAmount(type, amount) {
  const value = Math.abs(Number(amount) || 0);
  return roundMoney(type === TYPE_BUY ? -value : value);
}

export function normalizeGradingCompany(value) {
  const company = String(value ?? '').trim().toUpperCase();
  return GRADING_COMPANY_OPTIONS.includes(company) ? company : '';
}

export function getGradingScale(company) {
  const normalizedCompany = normalizeGradingCompany(company);
  return GRADING_SCALE_BY_COMPANY[normalizedCompany] ?? [];
}

export function normalizeGradingValue(company, value) {
  const gradingValue = String(value ?? '').trim();
  if (!gradingValue) return '';
  const allowed = getGradingScale(company);
  return allowed.some(option => option.value === gradingValue) ? gradingValue : '';
}

// The number printed on the slab for a stored value ("10-pristine" -> "10").
export function getGradeNumber(company, value) {
  const normalizedValue = normalizeGradingValue(company, value);
  if (!normalizedValue) return '';
  const option = getGradingScale(company).find(item => item.value === normalizedValue);
  return option?.grade ?? normalizedValue;
}

// Human-readable grade, e.g. "PSA 10 · Gem Mint" or "CGC 10 · Pristine".
export function formatGrade(company, value) {
  const grade = getGradeNumber(company, value);
  if (!grade) return '';
  const label = getGradeLabel(company, value);
  return `${normalizeGradingCompany(company)} ${grade}${label ? ` · ${label}` : ''}`;
}

export function getGradeLabel(company, value) {
  const normalizedValue = normalizeGradingValue(company, value);
  if (!normalizedValue) return '';
  const option = getGradingScale(company).find(item => item.value === normalizedValue);
  return option?.label ?? '';
}

export function normalizeTransaction(transaction = {}, options = {}) {
  const type = transaction.type === TYPE_BUY ? TYPE_BUY : TYPE_SELL;
  const description = String(transaction.description ?? '').trim();
  // Only auto-infer card name when cardName is absent (null/undefined).
  // An explicitly empty string means "no card name" (user chose not to associate one).
  const cardName = transaction.cardName != null
    ? normalizeTabName(transaction.cardName)
    : inferCardName(description);
  const gradingCompany = normalizeGradingCompany(transaction.gradingCompany);
  const gradingValue = normalizeGradingValue(gradingCompany, transaction.gradingValue);

  const images = normalizeTransactionImages(transaction.images);
  return {
    id: transaction.id ?? null,
    type,
    amount: normalizeAmount(type, transaction.amount),
    description,
    cardName,
    quantity: normalizeQuantity(transaction.quantity),
    date: normalizeDate(transaction.date, todayISO(options.now)),
    gradingCompany,
    gradingValue,
    gradingLabel: getGradeLabel(gradingCompany, gradingValue),
    ...(images.length ? { images } : {}),
    ...normalizeCategory(transaction),
  };
}

function normalizeCategory(raw) {
  if (!PRODUCT_CATEGORIES.includes(raw?.category)) return {};
  if (raw.category !== 'sealed') return { category: raw.category };
  return { category: 'sealed', ...(SEALED_TYPES.includes(raw.sealedType) ? { sealedType: raw.sealedType } : {}) };
}

// The user's own category per product name, used for all its transactions and stock.
function normalizeProductCategories(raw) {
  const entries = Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})
    .map(([key, value]) => [key.slice(0, 300), { sealedType: '', ...normalizeCategory(value) }])
    .filter(([key, value]) => key && value.category);
  return entries.length ? { productCategories: Object.fromEntries(entries) } : {};
}

// ── Images attached to a transaction (photos of sealed product, accessories…) ──
// An entry is either the id of a file stored by the self-hosted server
// ("img-<uuid>.webp") or, without a server, a small data: URL kept inline.
export const MAX_TRANSACTION_IMAGES = 12;
export const SERVER_IMAGE_ID_PATTERN = /^img-[a-f0-9-]{36}\.(?:webp|jpg|png|gif)$/;

export function isValidTransactionImage(value) {
  if (typeof value !== 'string') return false;
  return SERVER_IMAGE_ID_PATTERN.test(value) || /^data:image\/(?:webp|jpeg|png|gif);base64,[A-Za-z0-9+/=]+$/.test(value);
}

export function normalizeTransactionImages(images) {
  if (!Array.isArray(images)) return [];
  const unique = [];
  for (const image of images) {
    if (isValidTransactionImage(image) && !unique.includes(image)) unique.push(image);
    if (unique.length >= MAX_TRANSACTION_IMAGES) break;
  }
  return unique;
}

export function normalizeTradeItem(item = {}) {
  const gradingCompany = normalizeGradingCompany(item.gradingCompany);
  const gradingValue = normalizeGradingValue(gradingCompany, item.gradingValue);
  return {
    cardName: normalizeTabName(item.cardName),
    quantity: normalizeQuantity(item.quantity),
    value: roundMoney(Math.abs(Number(item.value) || 0)),
    gradingCompany,
    gradingValue,
    gradingLabel: getGradeLabel(gradingCompany, gradingValue),
  };
}

export function computeTradeSideTotal(items = []) {
  return roundMoney(items.reduce((sum, item) => (
    sum + (normalizeQuantity(item.quantity) * roundMoney(Math.abs(Number(item.value) || 0)))
  ), 0));
}

export function normalizeTradeCashAmount(value) {
  const amount = Number(value) || 0;
  return amount > 0 ? roundMoney(amount) : 0;
}

export function parseTradeCashAmountInput(value) {
  const normalizedValue = String(value ?? '').trim().replace(/\s+/g, '');
  let normalizedNumber = normalizedValue;

  if (normalizedValue.includes('.') && normalizedValue.includes(',')) {
    normalizedNumber = normalizedValue.lastIndexOf(',') > normalizedValue.lastIndexOf('.')
      ? normalizedValue.replace(/\./g, '').replace(',', '.')
      : normalizedValue.replace(/,/g, '');
  } else if ((normalizedValue.match(/,/g) || []).length > 1) {
    normalizedNumber = normalizedValue.replace(/,/g, '');
  } else if (normalizedValue.includes(',')) {
    const [whole = '', decimal = ''] = normalizedValue.split(',');
    normalizedNumber = decimal.length === 3 ? `${whole}${decimal}` : normalizedValue.replace(',', '.');
  }

  const parsed = Number.parseFloat(normalizedNumber);
  return normalizeTradeCashAmount(Number.isFinite(parsed) ? parsed : 0);
}

export function resolveTradeDraftCashAmount(amount, rawInput = null) {
  return rawInput !== null
    ? parseTradeCashAmountInput(rawInput)
    : normalizeTradeCashAmount(amount);
}

function normalizeTradeItems(items = []) {
  return (Array.isArray(items) ? items : [])
    .map(normalizeTradeItem)
    .filter(item => item.cardName && item.value > 0);
}

export function normalizeTrade(trade = {}, options = {}) {
  const givenItems = normalizeTradeItems(trade.givenItems);
  const receivedItems = normalizeTradeItems(trade.receivedItems);
  const givenCashAmount = normalizeTradeCashAmount(trade.givenCashAmount);
  const receivedCashAmount = normalizeTradeCashAmount(trade.receivedCashAmount);
  const totalGiven = roundMoney(computeTradeSideTotal(givenItems) + givenCashAmount);
  const totalReceived = roundMoney(computeTradeSideTotal(receivedItems) + receivedCashAmount);
  const difference = roundMoney(totalReceived - totalGiven);
  const roi = totalGiven > 0 ? roundMoney((difference / totalGiven) * 100) : 0;

  return {
    id: trade.id ?? null,
    date: normalizeDate(trade.date, todayISO(options.now)),
    note: String(trade.note ?? '').trim(),
    givenItems,
    receivedItems,
    givenCashAmount,
    receivedCashAmount,
    totalGiven,
    totalReceived,
    difference,
    roi,
  };
}

export function makeId(prefix = 'id') {
  if (globalThis.crypto?.randomUUID) {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createTab(name = DEFAULT_TAB_NAME, options = {}) {
  return {
    id: options.id ?? makeId('tab'),
    name: normalizeTabName(name) || DEFAULT_TAB_NAME,
    createdAt: options.createdAt ?? new Date(options.now ?? Date.now()).toISOString(),
    archived: Boolean(options.archived),
    transactions: Array.isArray(options.transactions)
      ? options.transactions.map(txn => normalizeTransaction(txn, { now: options.now }))
      : [],
    trades: Array.isArray(options.trades)
      ? options.trades.map(trade => normalizeTrade(trade, { now: options.now }))
      : [],
  };
}

function uniquifyTabName(name, usedNames) {
  const baseName = normalizeTabName(name) || DEFAULT_TAB_NAME;
  let uniqueName = baseName;
  let counter = 2;

  while (usedNames.has(normalizeCardKey(uniqueName))) {
    uniqueName = `${baseName} (${counter})`;
    counter += 1;
  }

  usedNames.add(normalizeCardKey(uniqueName));
  return uniqueName;
}

// Gives every item a unique positive integer id. Existing unique ids are kept;
// missing, invalid or duplicate ids get a fresh id after the current maximum.
export function assignUniqueIds(items, startAfter = 0) {
  const list = Array.isArray(items) ? items : [];
  const used = new Set();
  let maxId = startAfter;
  for (const item of list) {
    if (Number.isInteger(item?.id) && item.id > 0) maxId = Math.max(maxId, item.id);
  }
  return list.map(item => {
    let id = item?.id;
    if (!Number.isInteger(id) || id <= 0 || used.has(id)) {
      maxId += 1;
      id = maxId;
    }
    used.add(id);
    return { ...item, id };
  });
}

function normalizeTabs(rawTabs, options = {}) {
  const tabs = [];
  const usedNames = new Set();

  for (const rawTab of Array.isArray(rawTabs) ? rawTabs : []) {
    const fallbackName = `Tab ${tabs.length + 1}`;
    const tab = createTab(rawTab?.name || fallbackName, {
      id: rawTab?.id ?? makeId('tab'),
      createdAt: rawTab?.createdAt,
      now: options.now,
      archived: rawTab?.archived,
      transactions: Array.isArray(rawTab?.transactions) ? rawTab.transactions : [],
      trades: Array.isArray(rawTab?.trades) ? rawTab.trades : [],
    });

    tab.name = uniquifyTabName(tab.name || fallbackName, usedNames);
    tabs.push(tab);
  }

  // Trades that used to be shared by all tabs (stored at the top level) move into
  // the first open tab, so no trade is lost when upgrading.
  const legacyTrades = Array.isArray(options.legacyTrades) ? options.legacyTrades : [];
  if (legacyTrades.length && tabs.length) {
    const target = tabs.find(tab => !tab.archived) || tabs[0];
    target.trades = [
      ...target.trades,
      ...legacyTrades.map(trade => normalizeTrade(trade, { now: options.now })),
    ];
  }

  // Trade ids are unique across all tabs too, so trades can move between tabs safely.
  const flatTrades = tabs.flatMap((tab, tabIndex) => tab.trades.map(trade => ({ trade, tabIndex })));
  const tradesWithIds = assignUniqueIds(flatTrades.map(entry => entry.trade));
  tabs.forEach(tab => { tab.trades = []; });
  tradesWithIds.forEach((trade, index) => { tabs[flatTrades[index].tabIndex].trades.push(trade); });

  // Transaction ids are unique across all tabs, because edit/delete look them up by id.
  const flat = tabs.flatMap((tab, tabIndex) => tab.transactions.map(txn => ({ txn, tabIndex })));
  const withIds = assignUniqueIds(flat.map(entry => entry.txn));
  tabs.forEach(tab => { tab.transactions = []; });
  withIds.forEach((txn, index) => { tabs[flat[index].tabIndex].transactions.push(txn); });

  return { tabs };
}

export function ensureAppState(rawState, options = {}) {
  let parsed = rawState;

  if (typeof rawState === 'string') {
    try {
      parsed = rawState ? JSON.parse(rawState) : null;
    } catch {
      parsed = null;
    }
  }

  if (Array.isArray(parsed)) {
    const defaultTab = createTab(DEFAULT_TAB_NAME, {
      id: options.defaultTabId,
      now: options.now,
      transactions: parsed,
    });
    return {
      tabs: [{ ...defaultTab, transactions: defaultTab.transactions.map((txn, index) => ({ ...txn, id: index + 1 })) }],
      activeTabId: defaultTab.id,
    };
  }

  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.transactions) && !Array.isArray(parsed.tabs)) {
    return ensureAppState(parsed.transactions, options);
  }

  const legacyTrades = Array.isArray(parsed?.trades) ? parsed.trades : [];
  const { tabs } = normalizeTabs(parsed?.tabs, { ...options, legacyTrades });
  const setNameFields = { ...normalizeSetNameFields(parsed), ...normalizeCardImageFields(parsed), ...normalizeProductCategories(parsed?.productCategories) };

  if (!tabs.length) {
    const defaultTab = createTab(DEFAULT_TAB_NAME, {
      id: options.defaultTabId,
      now: options.now,
      trades: legacyTrades,
    });
    defaultTab.trades = assignUniqueIds(defaultTab.trades);
    return { tabs: [defaultTab], activeTabId: defaultTab.id, ...setNameFields };
  }

  const firstAvailableTab = tabs.find(tab => !tab.archived) || tabs[0];
  const activeTabId = tabs.some(tab => tab.id === parsed?.activeTabId && !tab.archived)
    ? parsed.activeTabId
    : firstAvailableTab.id;

  return { tabs, activeTabId, ...setNameFields };
}

export function getActiveTab(state) {
  const activeTab = state.tabs.find(tab => tab.id === state.activeTabId && !tab.archived);
  if (activeTab) return activeTab;
  return state.tabs.find(tab => !tab.archived) || state.tabs[0];
}

export function getActiveTransactions(state) {
  return getActiveTab(state)?.transactions ?? [];
}

export function nextTransactionId(state) {
  return state.tabs.reduce((maxId, tab) => {
    const tabMax = tab.transactions.reduce((currentMax, transaction) => (
      Number.isInteger(transaction.id) ? Math.max(currentMax, transaction.id) : currentMax
    ), 0);
    return Math.max(maxId, tabMax);
  }, 0) + 1;
}

export function validateTabName(state, name, excludeTabId = null) {
  const trimmedName = normalizeTabName(name);
  if (!trimmedName) {
    return { valid: false, error: 'Voer een tabnaam in.' };
  }

  const duplicate = state.tabs.some(tab => (
    tab.id !== excludeTabId && normalizeCardKey(tab.name) === normalizeCardKey(trimmedName)
  ));

  if (duplicate) {
    return { valid: false, error: 'Er bestaat al een tab met deze naam.' };
  }

  return { valid: true, name: trimmedName };
}

export function setActiveTab(state, tabId) {
  if (!state.tabs.some(tab => tab.id === tabId && !tab.archived)) return ensureAppState(state);
  return { ...state, activeTabId: tabId };
}

export function addTab(state, name, options = {}) {
  const validation = validateTabName(state, name);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const tab = createTab(validation.name, {
    id: options.id,
    createdAt: options.createdAt,
    now: options.now,
  });

  return {
    state: {
      ...state,
      tabs: [...state.tabs, tab],
      activeTabId: tab.id,
    },
    tab,
  };
}

export function renameTab(state, tabId, nextName) {
  const validation = validateTabName(state, nextName, tabId);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  return {
    ...state,
    tabs: state.tabs.map(tab => (
      tab.id === tabId ? { ...tab, name: validation.name } : tab
    )),
  };
}

// Moves a tab to a new position among the open (non-archived) tabs.
// Archived tabs keep their relative order after the open ones.
export function moveTab(state, tabId, toIndex) {
  const openTabs = state.tabs.filter(tab => !tab.archived);
  const from = openTabs.findIndex(tab => tab.id === tabId);
  if (from === -1) return state;

  const target = Math.max(0, Math.min(openTabs.length - 1, Math.trunc(Number(toIndex)) || 0));
  if (target === from) return state;

  const reordered = openTabs.slice();
  const [moved] = reordered.splice(from, 1);
  reordered.splice(target, 0, moved);

  return {
    ...state,
    tabs: [...reordered, ...state.tabs.filter(tab => tab.archived)],
  };
}

export function deleteTab(state, tabId, options = {}) {
  const index = state.tabs.findIndex(tab => tab.id === tabId);
  if (index === -1) return ensureAppState(state, options);

  const remainingTabs = state.tabs.filter(tab => tab.id !== tabId);

  if (!remainingTabs.length) {
    const defaultTab = createTab(DEFAULT_TAB_NAME, {
      id: options.defaultTabId,
      now: options.now,
    });
    return {
      ...state,
      tabs: [defaultTab],
      activeTabId: defaultTab.id,
    };
  }

  const fallbackTab = remainingTabs[Math.min(index, remainingTabs.length - 1)];
  const activeTabId = state.activeTabId === tabId ? fallbackTab.id : (
    remainingTabs.some(tab => tab.id === state.activeTabId) ? state.activeTabId : remainingTabs[0].id
  );

  return {
    ...state,
    tabs: remainingTabs,
    activeTabId,
  };
}

export function archiveTab(state, tabId) {
  const tab = state.tabs.find(entry => entry.id === tabId);
  if (!tab || tab.archived) return ensureAppState(state);

  const nextState = {
    ...state,
    tabs: state.tabs.map(entry => (
      entry.id === tabId ? { ...entry, archived: true } : entry
    )),
  };
  return ensureAppState(nextState);
}

export function restoreTab(state, tabId) {
  const tab = state.tabs.find(entry => entry.id === tabId);
  if (!tab || !tab.archived) return ensureAppState(state);

  return ensureAppState({
    ...state,
    tabs: state.tabs.map(entry => (
      entry.id === tabId ? { ...entry, archived: false } : entry
    )),
  });
}

export function replaceActiveTabTransactions(state, transactions, options = {}) {
  const activeTab = getActiveTab(state);
  const normalizedTransactions = transactions.map((transaction, index) => {
    const normalized = normalizeTransaction(transaction, { now: options.now });
    return {
      ...normalized,
      id: Number.isInteger(transaction.id) ? transaction.id : nextTransactionId(state) + index,
    };
  });

  return {
    ...state,
    tabs: state.tabs.map(tab => (
      tab.id === activeTab.id ? { ...tab, transactions: normalizedTransactions } : tab
    )),
  };
}

export function appendTransaction(state, transaction, options = {}) {
  const activeTab = getActiveTab(state);
  const normalized = normalizeTransaction(transaction, { now: options.now });
  const nextId = nextTransactionId(state);

  return {
    ...state,
    tabs: state.tabs.map(tab => (
      tab.id === activeTab.id
        ? { ...tab, transactions: [...tab.transactions, { ...normalized, id: nextId }] }
        : tab
    )),
  };
}

export function appendTransactions(state, transactions, options = {}) {
  let nextId = nextTransactionId(state);
  const additions = transactions.map(transaction => {
    const normalized = normalizeTransaction(transaction, { now: options.now });
    const withId = { ...normalized, id: nextId };
    nextId += 1;
    return withId;
  });

  const activeTab = getActiveTab(state);
  return {
    ...state,
    tabs: state.tabs.map(tab => (
      tab.id === activeTab.id
        ? { ...tab, transactions: [...tab.transactions, ...additions] }
        : tab
    )),
  };
}

export function deleteTransaction(state, transactionId) {
  const activeTab = getActiveTab(state);

  return {
    ...state,
    tabs: state.tabs.map(tab => (
      tab.id === activeTab.id
        ? { ...tab, transactions: tab.transactions.filter(transaction => transaction.id !== transactionId) }
        : tab
    )),
  };
}

export function updateTransaction(state, transactionId, transaction, options = {}) {
  const activeTab = getActiveTab(state);
  const normalized = normalizeTransaction(transaction, { now: options.now });

  return {
    ...state,
    tabs: state.tabs.map(tab => (
      tab.id === activeTab.id
        ? {
            ...tab,
            transactions: tab.transactions.map(txn =>
              txn.id === transactionId ? { ...normalized, id: transactionId } : txn
            ),
          }
        : tab
    )),
  };
}

export function clearAllData(options = {}) {
  return ensureAppState(null, options);
}

// Trades belong to a tab, like transactions; these work on the active tab.
export function getTrades(state) {
  const tab = getActiveTab(state);
  return Array.isArray(tab?.trades) ? tab.trades : [];
}

// Trade ids are unique across all tabs.
export function nextTradeId(state) {
  return state.tabs.reduce((maxId, tab) => (
    (Array.isArray(tab.trades) ? tab.trades : []).reduce((currentMax, trade) => (
      Number.isInteger(trade.id) ? Math.max(currentMax, trade.id) : currentMax
    ), maxId)
  ), 0) + 1;
}

function mapActiveTabTrades(state, update) {
  const activeTab = getActiveTab(state);
  if (!activeTab) return state;
  return {
    ...state,
    tabs: state.tabs.map(tab => (
      tab.id === activeTab.id
        ? { ...tab, trades: update(Array.isArray(tab.trades) ? tab.trades : []) }
        : tab
    )),
  };
}

export function appendTrade(state, trade, options = {}) {
  const normalized = normalizeTrade(trade, { now: options.now });
  const id = nextTradeId(state);
  return mapActiveTabTrades(state, trades => [...trades, { ...normalized, id }]);
}

export function appendTrades(state, trades, options = {}) {
  let id = nextTradeId(state);
  const additions = (Array.isArray(trades) ? trades : []).map(trade => {
    const normalized = normalizeTrade(trade, { now: options.now });
    const withId = { ...normalized, id };
    id += 1;
    return withId;
  });

  if (!additions.length) return state;
  return mapActiveTabTrades(state, current => [...current, ...additions]);
}

export function updateTrade(state, tradeId, trade, options = {}) {
  const normalized = normalizeTrade(trade, { now: options.now });
  return mapActiveTabTrades(state, trades => trades.map(entry => (
    entry.id === tradeId ? { ...normalized, id: tradeId } : entry
  )));
}

export function deleteTrade(state, tradeId) {
  return mapActiveTabTrades(state, trades => trades.filter(trade => trade.id !== tradeId));
}

export function computeTradeAnalytics(trades = []) {
  const normalizedTrades = (Array.isArray(trades) ? trades : []).map(trade => normalizeTrade(trade));
  const totalTrades = normalizedTrades.length;
  const totalGiven = roundMoney(normalizedTrades.reduce((sum, trade) => sum + trade.totalGiven, 0));
  const totalReceived = roundMoney(normalizedTrades.reduce((sum, trade) => sum + trade.totalReceived, 0));
  const totalDifference = roundMoney(totalReceived - totalGiven);
  const averageDifference = totalTrades ? roundMoney(totalDifference / totalTrades) : 0;
  const averageRoi = totalTrades
    ? roundMoney(normalizedTrades.reduce((sum, trade) => sum + trade.roi, 0) / totalTrades)
    : 0;
  const positiveTrades = normalizedTrades.filter(trade => trade.difference > 0).length;
  const negativeTrades = normalizedTrades.filter(trade => trade.difference < 0).length;

  return {
    totalTrades,
    totalGiven,
    totalReceived,
    totalDifference,
    averageDifference,
    averageRoi,
    positiveTrades,
    negativeTrades,
  };
}

export function computeTradePerformanceSeries(trades = []) {
  const normalizedTrades = (Array.isArray(trades) ? trades : [])
    .map(trade => normalizeTrade(trade))
    .sort((left, right) => {
      if (left.date !== right.date) return left.date.localeCompare(right.date);
      return left.id - right.id;
    });

  let cumulativeDifference = 0;
  return normalizedTrades.map(trade => {
    cumulativeDifference = roundMoney(cumulativeDifference + trade.difference);
    return {
      id: trade.id,
      date: trade.date,
      difference: trade.difference,
      cumulativeDifference,
    };
  });
}

export function computeSummary(transactions) {
  const totalSold = roundMoney(transactions
    .filter(transaction => transaction.type === TYPE_SELL)
    .reduce((sum, transaction) => sum + transaction.amount, 0));
  const totalBought = roundMoney(transactions
    .filter(transaction => transaction.type === TYPE_BUY)
    .reduce((sum, transaction) => sum + transaction.amount, 0));

  return {
    totalSold,
    totalBought,
    profit: roundMoney(totalSold + totalBought),
    count: transactions.length,
  };
}

function compareTransactionsForFifo(left, right) {
  if (left.date !== right.date) return left.date.localeCompare(right.date);
  return left.index - right.index;
}

// Parse a multi-line description into per-card entries with proportional amounts.
// Returns null if description is single-line (no splitting needed).
export function splitMultiLineDescription(description, amount) {
  const lines = String(description).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length <= 1) return null;

  const parsedLines = lines.map(line => {
    const match = line.match(/^(\d+)\s*[xX×]\s*/);
    const qty = match ? Number.parseInt(match[1], 10) : 1;
    const cardName = line.replace(/^\d+\s*[xX×]\s*/, '').replace(/\s+#\d+\s*$/g, '').trim();
    return { cardName, qty };
  }).filter(entry => entry.cardName);

  if (!parsedLines.length) return null;

  const totalQty = parsedLines.reduce((sum, entry) => sum + entry.qty, 0);
  const absAmount = Math.abs(amount);
  const sign = amount < 0 ? -1 : 1;

  return parsedLines.map(entry => ({
    cardName: entry.cardName,
    quantity: entry.qty,
    amount: roundMoney(sign * absAmount * entry.qty / totalQty),
    description: entry.cardName,
  }));
}

export function computeProfitByCard(transactions) {
  const groups = new Map();

  // Graded copies are a different product than raw copies (and a PSA 10 differs
  // from a PSA 9), so each card + grading combination gets its own FIFO pool.
  function addRecord(record) {
    const gradingCompany = record.gradingCompany || '';
    const gradingValue = gradingCompany ? (record.gradingValue || '') : '';
    const key = `${normalizeCardKey(record.cardName)}|${gradingCompany}|${gradingValue}`;
    if (!groups.has(key)) {
      groups.set(key, { cardName: record.cardName, gradingCompany, gradingValue, records: [] });
    }
    groups.get(key).records.push(record);
  }

  transactions.forEach((transaction, index) => {
    const normalized = normalizeTransaction(transaction);
    const hasExplicitCardName = transaction.cardName !== null && transaction.cardName !== undefined;
    const cardName = hasExplicitCardName
      ? normalizeTabName(transaction.cardName)
      : inferCardName(normalized.description);

    if (cardName) {
      // Has an explicit (or single-line-inferred) card name
      addRecord({ ...normalized, cardName, index });
      return;
    }

    // cardName was explicitly set to '' by the user (no card association).
    // Do not try to extract virtual per-card records in this case.
    if (hasExplicitCardName) return;

    // cardName is '': no explicit card name was stored.
    // For backward compatibility, try splitting a multi-line description into
    // per-card virtual records (handles entries imported or added before the
    // per-line splitting was introduced).
    const split = splitMultiLineDescription(normalized.description, normalized.amount);
    if (!split) return;

    for (const part of split) {
      addRecord({
        ...normalized,
        cardName: part.cardName,
        quantity: part.quantity,
        amount: part.amount,
        description: part.description,
        index,
      });
    }
  });

  const rows = [];

  groups.forEach(group => {
    const inventory = [];
    let boughtQty = 0;
    let boughtValue = 0;
    let soldQty = 0;
    let soldValue = 0;
    let allocatedBuyCost = 0;

    const ordered = group.records.slice().sort(compareTransactionsForFifo);

    for (const transaction of ordered) {
      const quantity = normalizeQuantity(transaction.quantity);
      const absoluteAmount = Math.abs(transaction.amount);

      if (transaction.type === TYPE_BUY) {
        boughtQty += quantity;
        boughtValue = roundMoney(boughtValue + absoluteAmount);
        inventory.push({
          quantity,
          unitCost: absoluteAmount / quantity,
        });
        continue;
      }

      soldQty += quantity;
      soldValue = roundMoney(soldValue + absoluteAmount);
      let remainingToMatch = quantity;

      while (remainingToMatch > 0 && inventory.length) {
        const lot = inventory[0];
        const matchedQuantity = Math.min(remainingToMatch, lot.quantity);
        allocatedBuyCost = roundMoney(allocatedBuyCost + (matchedQuantity * lot.unitCost));
        lot.quantity -= matchedQuantity;
        remainingToMatch -= matchedQuantity;

        if (lot.quantity === 0) {
          inventory.shift();
        }
      }
    }

    const remainingQty = inventory.reduce((sum, lot) => sum + lot.quantity, 0);
    const remainingCost = roundMoney(inventory.reduce((sum, lot) => sum + (lot.quantity * lot.unitCost), 0));

    const gradeNumber = getGradeNumber(group.gradingCompany, group.gradingValue);
    const isSpecialTen = gradeNumber && gradeNumber !== group.gradingValue;
    const gradeText = group.gradingCompany && gradeNumber
      ? `${group.gradingCompany} ${gradeNumber}${isSpecialTen ? ` ${getGradeLabel(group.gradingCompany, group.gradingValue)}` : ''}`
      : '';
    rows.push({
      cardName: group.cardName,
      gradingCompany: group.gradingCompany,
      gradingValue: group.gradingValue,
      displayName: gradeText ? `${group.cardName} [${gradeText}]` : group.cardName,
      boughtQty,
      soldQty,
      boughtValue: roundMoney(boughtValue),
      soldValue: roundMoney(soldValue),
      allocatedBuyCost: roundMoney(allocatedBuyCost),
      realizedProfit: roundMoney(soldValue - allocatedBuyCost),
      profitMargin: allocatedBuyCost > 0
        ? roundMoney(((soldValue - allocatedBuyCost) / allocatedBuyCost) * 100)
        : null,
      remainingQty,
      remainingCost,
    });
  });

  return rows.sort((left, right) => left.displayName.localeCompare(right.displayName, 'nl', { sensitivity: 'base' }));
}

// Fields that identify "the same" transaction when re-importing a spreadsheet.
// The date is only compared when the imported row actually had a date; rows
// without one get today's date on import, which would differ on every re-import.
function importSignature(transaction, includeDate) {
  const t = normalizeTransaction(transaction);
  return [
    t.type,
    t.amount.toFixed(2),
    t.description.toLocaleLowerCase(),
    normalizeCardKey(t.cardName),
    t.quantity,
    includeDate ? t.date : '',
  ].join('\u0001');
}

// Splits incoming rows into new ones and ones already present in `existing`.
// Each existing row can absorb at most one incoming row, so a file that
// legitimately contains two identical rows still imports both the first time.
// Incoming rows may set `importHasDate: false` to skip the date comparison.
export function filterDuplicateTransactions(existing = [], incoming = []) {
  const pools = { dated: new Map(), undated: new Map() };
  const take = (map, key) => {
    const count = map.get(key) || 0;
    if (!count) return false;
    map.set(key, count - 1);
    return true;
  };
  const existingList = Array.isArray(existing) ? existing : [];
  for (const transaction of existingList) {
    const dated = importSignature(transaction, true);
    const undated = importSignature(transaction, false);
    pools.dated.set(dated, (pools.dated.get(dated) || 0) + 1);
    pools.undated.set(undated, (pools.undated.get(undated) || 0) + 1);
  }

  const added = [];
  let skipped = 0;
  for (const transaction of Array.isArray(incoming) ? incoming : []) {
    const hasDate = transaction?.importHasDate !== false;
    const dated = importSignature(transaction, true);
    const undated = importSignature(transaction, false);
    const isDuplicate = hasDate
      ? take(pools.dated, dated) && (take(pools.undated, undated) || true)
      : take(pools.undated, undated);
    if (isDuplicate) {
      skipped += 1;
    } else {
      added.push(transaction);
    }
  }

  return { added, skipped };
}

export function isBulkTransaction(transaction) {
  return /\bbulk\b/i.test(String(transaction?.description ?? ''));
}

export function computeAverageCardProfitMargin(transactions) {
  const margins = computeProfitByCard(transactions.filter(transaction => !isBulkTransaction(transaction)))
    .map(row => row.profitMargin)
    .filter(Number.isFinite);

  return margins.length
    ? roundMoney(margins.reduce((sum, margin) => sum + margin, 0) / margins.length)
    : null;
}

// ── Sets ────────────────────────────────────────────────────────────────
// Cardmarket set abbreviations → full set names. Only codes that were checked
// against a source are listed; anything else shows as its bare code.
export const SET_NAMES = Object.freeze({
  // Mega Evolution
  MEG: 'Mega Evolution',
  PFL: 'Phantasmal Flames',
  ASC: 'Ascended Heroes',
  POR: 'Perfect Order',
  CRI: 'Chaos Rising',
  PBL: 'Pitch Black',
  '30C': '30th Celebration',
  DLR: 'Delta Reign',
  MEP: 'Mega Evolution Black Star Promos',
  // Scarlet & Violet
  SVI: 'Scarlet & Violet',
  PAL: 'Paldea Evolved',
  OBF: 'Obsidian Flames',
  MEW: '151',
  PAR: 'Paradox Rift',
  PAF: 'Paldean Fates',
  TEF: 'Temporal Forces',
  TWM: 'Twilight Masquerade',
  SFA: 'Shrouded Fable',
  SCR: 'Stellar Crown',
  SSP: 'Surging Sparks',
  PRE: 'Prismatic Evolutions',
  JTG: 'Journey Together',
  DRI: 'Destined Rivals',
  BLK: 'Black Bolt',
  WHT: 'White Flare',
  SVP: 'Scarlet & Violet Black Star Promos',
  // Sword & Shield
  SSH: 'Sword & Shield',
  RCL: 'Rebel Clash',
  DAA: 'Darkness Ablaze',
  CPA: "Champion's Path",
  VIV: 'Vivid Voltage',
  SHF: 'Shining Fates',
  BST: 'Battle Styles',
  CRE: 'Chilling Reign',
  EVS: 'Evolving Skies',
  CEL: 'Celebrations',
  FST: 'Fusion Strike',
  BRS: 'Brilliant Stars',
  ASR: 'Astral Radiance',
  PGO: 'Pokémon GO',
  LOR: 'Lost Origin',
  SIT: 'Silver Tempest',
  CRZ: 'Crown Zenith',
  SWSH: 'Sword & Shield Black Star Promos',
  // Sun & Moon
  SUM: 'Sun & Moon',
  GRI: 'Guardians Rising',
  BUS: 'Burning Shadows',
  SLG: 'Shining Legends',
  CIN: 'Crimson Invasion',
  UPR: 'Ultra Prism',
  FLI: 'Forbidden Light',
  CES: 'Celestial Storm',
  DRM: 'Dragon Majesty',
  LOT: 'Lost Thunder',
  TEU: 'Team Up',
  DET: 'Detective Pikachu',
  UNB: 'Unbroken Bonds',
  UNM: 'Unified Minds',
  HIF: 'Hidden Fates',
  CEC: 'Cosmic Eclipse',
  SM: 'Sun & Moon Black Star Promos',
  // XY
  KSS: 'Kalos Starter Set',
  XY: 'XY',
  FLF: 'Flashfire',
  FFI: 'Furious Fists',
  PHF: 'Phantom Forces',
  PRC: 'Primal Clash',
  DCR: 'Double Crisis',
  ROS: 'Roaring Skies',
  AOR: 'Ancient Origins',
  BKT: 'BREAKthrough',
  BKP: 'BREAKpoint',
  GEN: 'Generations',
  FCO: 'Fates Collide',
  STS: 'Steam Siege',
  EVO: 'Evolutions',
  // Black & White
  BLW: 'Black & White',
  EPO: 'Emerging Powers',
  NVI: 'Noble Victories',
  NXD: 'Next Destinies',
  DEX: 'Dark Explorers',
  DRX: 'Dragons Exalted',
  DRV: 'Dragon Vault',
  BCR: 'Boundaries Crossed',
  PLS: 'Plasma Storm',
  PLF: 'Plasma Freeze',
  PLB: 'Plasma Blast',
  LTR: 'Legendary Treasures',
  // HeartGold & SoulSilver / Call of Legends
  HS: 'HeartGold & SoulSilver',
  UL: 'Unleashed',
  UD: 'Undaunted',
  TM: 'Triumphant',
  CL: 'Call of Legends',
  // Diamond & Pearl / Platinum
  DP: 'Diamond & Pearl',
  MT: 'Mysterious Treasures',
  SW: 'Secret Wonders',
  GE: 'Great Encounters',
  MD: 'Majestic Dawn',
  LA: 'Legends Awakened',
  SF: 'Stormfront',
  PL: 'Platinum',
  RR: 'Rising Rivals',
  SV: 'Supreme Victors',
  AR: 'Arceus',
  // EX
  RS: 'Ruby & Sapphire',
  SS: 'Sandstorm',
  DR: 'Dragon',
  MA: 'Team Magma vs Team Aqua',
  HL: 'Hidden Legends',
  RG: 'FireRed & LeafGreen',
  TRR: 'Team Rocket Returns',
  DX: 'Deoxys',
  EM: 'Emerald',
  UF: 'Unseen Forces',
  DS: 'Delta Species',
  LM: 'Legend Maker',
  HP: 'Holon Phantoms',
  CG: 'Crystal Guardians',
  DF: 'Dragon Frontiers',
  PK: 'Power Keepers',
  // Wizards of the Coast era
  BS: 'Base Set',
  JU: 'Jungle',
  FO: 'Fossil',
  B2: 'Base Set 2',
  TR: 'Team Rocket',
  G1: 'Gym Heroes',
  G2: 'Gym Challenge',
  N1: 'Neo Genesis',
  N2: 'Neo Discovery',
  N3: 'Neo Revelation',
  N4: 'Neo Destiny',
  SI: 'Southern Islands',
  LC: 'Legendary Collection',
  EX: 'Expedition Base Set',
  AQ: 'Aquapolis',
  SK: 'Skyridge',
  // Promos and special products
  PR: 'Promos',
  DPPR: 'DP Black Star Promos',
  CLV: 'Pokémon Trading Card Game Classic: Venusaur & Lugia ex Deck',
  CSV5C: 'Dark Crystal Blaze',
  // Japanese/Korean sets, by their Japanese set name in English
  EC1: 'Base Expansion Pack',
  MFO: 'Mystery of the Fossils',
  XY5t: 'Tidal Storm',
  sm9b: 'Full Metal Wall',
  s9a: 'Battle Region',
  s10b: 'Pokémon GO',
  s12: 'Paradigm Trigger',
  s12a: 'VSTAR Universe',
  sv2a: 'Pokémon Card 151',
  sv4a: 'Shiny Treasure ex',
  sv4K: 'Ancient Roar',
  sv4M: 'Future Flash',
  sv5K: 'Wild Force',
  sv6: 'Mask of Change',
  sv7a: 'Paradise Dragona',
  sv8: 'Super Electric Breaker',
  sv10: 'The Glory of Team Rocket',
  sv11B: 'Black Bolt',
  sv11W: 'White Flare',
  m1L: 'Mega Brave',
  m1S: 'Mega Symphonia',
  m3: 'Nihil Zero',
  m5: 'Abyss Eye',
  m6: 'Storm Emeralda',
  smM: 'Tag Team GX Starter Sets',
});

const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];

// The set code is the first run of letters/digits after an opening bracket:
// "Gengar ex (30C 154)" → 30C, "Moltres (PPS9 PFL 014)" → PPS9.
// Brackets that are clearly not a set — "(Reverse Holo)", "(Korean)" — are
// skipped: a code needs a card number after it, or must be all caps/digits.
export function extractSetCode(cardName = '') {
  for (const match of String(cardName ?? '').matchAll(/\(([A-Za-z0-9]+(?:[-/.][A-Za-z0-9]+)*)((?:\s+[^\s()]+)*)\s*\)/g)) {
    const [, code, rest] = match;
    if (/\d/.test(rest) || /^[A-Z0-9]+$/.test(code)) return code;
  }
  return '';
}

// ── Card languages ──────────────────────────────────────────────────────
// Cardmarket's name for the language, the code of the card database, the Dutch
// label, and every way it is written in names, mails and the stock pages.
export const CARD_LANGUAGES = [
  ['English', 'en', 'Engels', /^(english|engels|englisch|anglais|inglese|inglés|en)$/i],
  ['French', '', 'Frans', /^(french|frans|französisch|français|francese|francés|fr)$/i],
  ['German', '', 'Duits', /^(german|duits|deutsch|allemand|tedesco|alemán|de)$/i],
  ['Spanish', '', 'Spaans', /^(spanish|spaans|spanisch|espagnol|spagnolo|español|es)$/i],
  ['Italian', '', 'Italiaans', /^(italian|italiaans|italienisch|italien|italiano|it)$/i],
  ['Portuguese', '', 'Portugees', /^(portuguese|portugees|portugiesisch|portugais|portoghese|portugués|pt)$/i],
  ['Japanese', 'ja', 'Japans', /^(japanese|japans|japanisch|japonais|giapponese|japonés|jp|ja|日本語)$/i],
  ['Korean', 'ko', 'Koreaans', /^(korean|koreaans|koreanisch|coréen|coreano|ko|kr|한국어)$/i],
  ['S-Chinese', 'zh-cn', 'Chinees (vereenvoudigd)', /^(s[- ]?chinese|simplified chinese|chinese simplified|s[- ]?chinees|vereenvoudigd chinees|chinees vereenvoudigd|chinesisch vereinfacht|vereinfachtes chinesisch|chinois simplifié|zh-cn|cn|简体中文|简中)$/i],
  ['T-Chinese', 'zh-tw', 'Chinees (traditioneel)', /^(t[- ]?chinese|traditional chinese|chinese traditional|t[- ]?chinees|traditioneel chinees|chinees traditioneel|chinesisch traditionell|traditionelles chinesisch|chinois traditionnel|zh-tw|zh-hk|tw|繁體中文|繁中)$/i],
  ['Thai', 'th', 'Thais', /^(thai|thais|thailändisch|thaï|tailandese|tailandés|ภาษาไทย)$/i],
  ['Indonesian', 'id', 'Indonesisch', /^(indonesian|indonesisch|indonésien|indonesiano|indonesio|bahasa indonesia)$/i],
  ['Dutch', '', 'Nederlands', /^(dutch|nederlands|niederländisch|nl)$/i],
  ['Polish', '', 'Pools', /^(polish|pools|polnisch|pl)$/i],
  ['Russian', '', 'Russisch', /^(russian|russisch|russe|russo|ruso|ru)$/i],
];
const PLAIN_CHINESE = /^(chinese|chinees|chinesisch|chinois|cinese|chino|zh|中文)$/i;
// Simplified Chinese sets have codes of their own: CSV5C, CBB3C, CSM1aC, SV-P/CS.
const SIMPLIFIED_CHINESE_SET = /^(?:C(?:S|BB)[A-Za-z0-9.]*C|151C|.+\/CS)$/i;

// "Chinese" alone is one of two languages; the set tells which.
export function normalizeLanguage(value, setCode = '') {
  const text = String(value ?? '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (PLAIN_CHINESE.test(text)) return !setCode || SIMPLIFIED_CHINESE_SET.test(setCode) ? 'S-Chinese' : 'T-Chinese';
  return CARD_LANGUAGES.find(([, , , pattern]) => pattern.test(text))?.[0] || '';
}
export const languageLabel = name => CARD_LANGUAGES.find(([language]) => language === name)?.[2] || name || '';
export const languageCode = name => CARD_LANGUAGES.find(([language]) => language === name)?.[1] || '';

// The language in a card name: "Steelix (m1L 073) (Korean)", or a Chinese set.
export function cardLanguage(cardName = '') {
  const setCode = extractSetCode(cardName);
  for (const [, tag] of String(cardName ?? '').matchAll(/\(([^()]+)\)/g)) {
    const language = normalizeLanguage(tag, setCode);
    if (language) return language;
  }
  return SIMPLIFIED_CHINESE_SET.test(setCode) ? 'S-Chinese' : '';
}

// Adds the language to every card in a description that does not name one yet.
export function withLanguage(description, language) {
  if (!language || language === 'English') return description;
  return String(description).split('\n').map(line => (!line.trim() || cardLanguage(line) ? line : line.trimEnd().replace(/(\s+#\d+)?$/, order => ` (${language})${order}`))).join('\n');
}

export function getBuiltInSetName(code = '') {
  return getSetName(code, {});
}

// Names typed in by the user win over the built-in list.
export function getSetName(code = '', customNames = {}) {
  const value = String(code ?? '').trim();
  if (!value) return '';
  if (customNames && Object.hasOwn(customNames, value)) return customNames[value];
  if (Object.hasOwn(SET_NAMES, value)) return SET_NAMES[value];
  const prizePack = /^PPS(\d+)$/.exec(value);
  if (prizePack) {
    const number = Number(prizePack[1]);
    return `Play! Pokémon Prize Pack Series ${NUMBER_WORDS[number] ?? number}`;
  }
  const mcdonalds = /^MCD(\d{2})$/.exec(value);
  if (mcdonalds) return `McDonald's Collection 20${mcdonalds[1]}`;
  const gemPack = /^CBB(\d+)C$/.exec(value);
  if (gemPack) return `Gem Pack Vol. ${gemPack[1]}`;
  // Any set can be prefixed with a lowercase x for its "Additionals".
  if (value.length > 1 && value[0] === 'x') {
    const base = getSetName(value.slice(1), customNames);
    if (base) return `${base}: Additionals`;
  }
  return '';
}

// ── User-entered set names ──────────────────────────────────────────────
export const SET_CODE_PATTERN = /^[A-Za-z0-9]+(?:[-/.][A-Za-z0-9]+)*$/;
export const SET_NAMES_REMINDER_DAYS = 30;
const SET_NAME_MAX_LENGTH = 120;

function addDaysISO(iso, days) {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDateISO(date);
}

// Keeps only valid entries, and drops names that the built-in list now
// already gives the same way (they have been "hard implemented").
export function normalizeSetNames(raw) {
  const names = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return names;
  for (const [code, value] of Object.entries(raw)) {
    const name = typeof value === 'string' ? value.trim().slice(0, SET_NAME_MAX_LENGTH) : '';
    if (!SET_CODE_PATTERN.test(code) || !name) continue;
    if (name === getBuiltInSetName(code)) continue;
    names[code] = name;
  }
  return names;
}

function normalizeSetNameFields(parsed) {
  const setNames = normalizeSetNames(parsed?.setNames);
  const fields = { setNames };
  const reminder = parsed?.setNamesReminderAt;
  if (typeof reminder === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(reminder) && Object.keys(setNames).length) {
    fields.setNamesReminderAt = reminder;
  }
  return fields;
}

// Sets (or, with an empty name, removes) the user's own name for a set code.
// The first own name starts the monthly "send these to Claude" reminder.
export function setCustomSetName(state, code, name, options = {}) {
  const value = String(code ?? '').trim();
  if (!SET_CODE_PATTERN.test(value)) return state;
  const setNames = { ...(state.setNames || {}) };
  const trimmed = String(name ?? '').trim().slice(0, SET_NAME_MAX_LENGTH);
  if (!trimmed || trimmed === getBuiltInSetName(value)) {
    delete setNames[value];
  } else {
    setNames[value] = trimmed;
  }
  const next = { ...state, setNames };
  if (!Object.keys(setNames).length) {
    delete next.setNamesReminderAt;
  } else if (!next.setNamesReminderAt) {
    next.setNamesReminderAt = addDaysISO(todayISO(options.now), SET_NAMES_REMINDER_DAYS);
  }
  return next;
}

export function isSetNamesReminderDue(state, now = new Date()) {
  if (!Object.keys(state?.setNames || {}).length || !state.setNamesReminderAt) return false;
  return state.setNamesReminderAt <= todayISO(now);
}

export function snoozeSetNamesReminder(state, days = SET_NAMES_REMINDER_DAYS, now = new Date()) {
  if (!Object.keys(state?.setNames || {}).length) return state;
  return { ...state, setNamesReminderAt: addDaysISO(todayISO(now), days) };
}

// "CODE = Name" lines, ready to paste to Claude.
export function formatSetNamesForExport(setNames = {}) {
  return Object.entries(setNames)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([code, name]) => `${code} = ${name}`)
    .join('\n');
}

// Sales per set, built on the per-card FIFO rows so profit matches the
// "Winst per kaart" view. Only sets with at least one sale are returned,
// best-selling (highest revenue) first.
export function computeSetSales(transactions = [], customNames = {}, cardRows = computeProfitByCard(transactions.filter(transaction => !isBulkTransaction(transaction)))) {
  const sets = new Map();

  for (const row of cardRows) {
    if (!row.soldQty) continue;
    const code = extractSetCode(row.cardName);
    if (!code) continue;
    if (!sets.has(code)) {
      sets.set(code, { code, name: getSetName(code, customNames), isCustom: Boolean(customNames && Object.hasOwn(customNames, code)), soldQty: 0, soldValue: 0, allocatedBuyCost: 0, realizedProfit: 0, cards: new Set() });
    }
    const set = sets.get(code);
    set.soldQty += row.soldQty;
    set.soldValue = roundMoney(set.soldValue + row.soldValue);
    set.allocatedBuyCost = roundMoney(set.allocatedBuyCost + row.allocatedBuyCost);
    set.realizedProfit = roundMoney(set.realizedProfit + row.realizedProfit);
    set.cards.add(normalizeCardKey(row.cardName));
  }

  return Array.from(sets.values())
    .map(({ cards, ...set }) => ({
      ...set,
      cardCount: cards.size,
      profitMargin: set.allocatedBuyCost > 0
        ? roundMoney((set.realizedProfit / set.allocatedBuyCost) * 100)
        : null,
    }))
    .sort((left, right) => right.soldValue - left.soldValue
      || right.soldQty - left.soldQty
      || left.code.localeCompare(right.code));
}

export function extractCardmarketOrderIds(description = '') {
  const ids = [];
  const seen = new Set();

  for (const match of String(description).matchAll(/#(\d+)/g)) {
    const id = match[1];
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }

  return ids;
}

export function buildCardmarketOrderUrl(orderId) {
  return `https://www.cardmarket.com/en/Pokemon/Orders/${orderId}`;
}

export function getCardmarketOrderLinks(transaction) {
  if (transaction.type !== TYPE_SELL && transaction.type !== TYPE_BUY) return [];
  return extractCardmarketOrderIds(transaction.description).map(id => ({
    id,
    url: buildCardmarketOrderUrl(id),
  }));
}

export function computeCardmarketSurplus(transactions) {
  const filtered = transactions.filter(t =>
    String(t.description ?? '').includes('Overschot Cardmarket')
  );
  const totalSold = roundMoney(filtered
    .filter(t => t.type === TYPE_SELL)
    .reduce((sum, t) => sum + Math.abs(t.amount), 0));
  const totalBought = roundMoney(filtered
    .filter(t => t.type === TYPE_BUY)
    .reduce((sum, t) => sum + Math.abs(t.amount), 0));
  return {
    totalSold,
    totalBought,
    net: roundMoney(totalSold - totalBought),
    count: filtered.length,
  };
}

// ── Card images (TCGdex) ────────────────────────────────────────────────
// Matches are stored per card name in state.cardImages:
//   { id: 'sv03-125', image: 'https://assets.tcgdex.net/en/sv/sv03/125',
//     name, setName, source: 'auto' | 'user' | 'none' }
// 'auto' = found unambiguously, 'user' = picked by hand, 'none' = user chose
// "no image". Hand-picked matches can be sent to Claude to become built-in.

// Built-in matches, keyed by card key (see cardImageKey). Add entries here
// from the "Eigen kaartkeuzes doorsturen" export.
export const CARD_IMAGES = Object.freeze({
  // Sent in on 2026-11-15
  'charizard ex (sv2a 185)': { id: 'SV2a-185', image: 'https://assets.tcgdex.net/ja/SV/SV2a/185', name: 'Charizard ex', setName: 'Pokémon Card 151', category: 'Pokemon' },
  'charmeleon (pps9 pfl 012)': { id: 'me02-012', image: 'https://assets.tcgdex.net/en/me/me02/012', name: 'Charmeleon', setName: 'Phantasmal Flames', category: 'Pokemon' },
  'moltres (pps9 pfl 014)': { id: 'me02-014', image: 'https://assets.tcgdex.net/en/me/me02/014', name: 'Moltres', setName: 'Phantasmal Flames', category: 'Pokemon' },
  'piplup (s-p 232)': { id: 'SP-232', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/SP/SP_232_R_JP', name: 'Piplup', setName: 'Sword & Shield Promos', category: 'Pokemon' },
  'sharpedo ex (xy5t 044)': { id: 'XY5t-44', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/XY5t/XY5t_44_R_JP', name: 'Sharpedo EX', setName: 'Tidal Storm', category: 'Pokemon' },
  // Sent in on 2026-12-29
  'arctozolt (shf sv46)': { id: 'SHF-SV46', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SHF/SHF_SV46_R_EN', name: 'Arctozolt', setName: 'Shining Fates', category: 'Pokemon' },
  'blastoise gx (sm9b 010)': { id: 'SM9b-10', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/SM9b/SM9b_10_R_JP', name: 'Blastoise GX', setName: 'Full Metal Wall', category: 'Pokemon' },
  'buzzwole gx (30c cin 57)': { id: '30th-c-013', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/30C/30C_CC24_R_EN.png', name: 'Buzzwole GX', setName: '30th Classic Collection', category: 'Pokemon' },
  'cresselia (sfa 071)': { id: 'sv06.5-071', image: 'https://assets.tcgdex.net/en/sv/sv06.5/071', name: 'Cresselia', setName: 'Shrouded Fable', category: 'Pokemon' },
  'crobat [g] lv.44 (30c pl 47)': { id: '30th-c-011', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/30C/30C_CC14_R_EN.png', name: 'Crobat G', setName: '30th Classic Collection', category: 'Pokemon' },
  'galarian articuno (swsh 282)': { id: 'swshp-SWSH282', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SP/SP_282_R_EN.png', name: 'Galarian Articuno', setName: 'SWSH Black Star Promos', category: 'Pokemon' },
  'galarian zapdos (swsh 283)': { id: 'swshp-SWSH283', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SP/SP_283_R_EN.png', name: 'Galarian Zapdos', setName: 'SWSH Black Star Promos', category: 'Pokemon' },
  'gyarados gx (sm 212)': { id: 'smp-SM212', image: 'https://assets.tcgdex.net/en/sm/smp/SM212', name: 'Gyarados GX', setName: 'SM Black Star Promos', category: 'Pokemon' },
  'larvesta (sv8 108)': { id: 'SV8-108', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/SV8/SV8_108_R_JP', name: 'Larvesta', setName: 'Super Electric Breaker', category: 'Pokemon' },
  'litleo (m1s 066)': { id: 'M1S-66', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/M1S/M1S_66_R_JP', name: 'Litleo', setName: 'Mega Symphonia', category: 'Pokemon' },
  "lt. surge's bargain (m1l 090) (korean)": { id: 'M1L-90', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/M1L/M1L_90_R_JP', name: "Lt. Surge's Bargain", setName: 'Mega Brave', category: 'Trainer' },
  'magnezone (crz gg18)': { id: 'CRZ-GG18', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/CRZ/CRZ_GG18_R_EN', name: 'Magnezone', setName: 'Crown Zenith', category: 'Pokemon' },
  'mew ex (mew 205)': { id: 'sv03.5-205', image: 'https://assets.tcgdex.net/en/sv/sv03.5/205', name: 'Mew ex', setName: '151', category: 'Pokemon' },
  'mewtwo ex (xypr 183)': { id: 'xyp-XY183', image: 'https://assets.tcgdex.net/en/xy/xyp/XY183', name: 'Mewtwo EX', setName: 'XY Black Star Promos', category: 'Pokemon' },
  'mewtwo lv.x (dppr 28)': { id: 'dpp-DP28', image: 'https://assets.tcgdex.net/en/dp/dpp/DP28', name: 'Mewtwo Lv.X', setName: 'DP Black Star Promos', category: 'Pokemon' },
  'miltank (crz gg24)': { id: 'CRZ-GG24', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/CRZ/CRZ_GG24_R_EN', name: 'Miltank', setName: 'Crown Zenith', category: 'Pokemon' },
  'mr. mime (mew 179)': { id: 'sv03.5-179', image: 'https://assets.tcgdex.net/en/sv/sv03.5/179', name: 'Mr. Mime', setName: '151', category: 'Pokemon' },
  'octillery (brs tg03)': { id: 'swsh9tg-TG03', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/BRS/BRS_TG3_R_EN.png', name: 'Octillery', setName: 'Brilliant Stars Trainer Gallery', category: 'Pokemon' },
  'oricorio (crz gg04)': { id: 'swsh12.5gg-GG04', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/CRZ/CRZ_GG4_R_EN.png', name: 'Oricorio', setName: 'Crown Zenith Galarian Gallery', category: 'Pokemon' },
  'pikachu v (swsh 198)': { id: 'swshp-SWSH198', image: 'https://assets.tcgdex.net/en/swsh/swshp/SWSH198', name: 'Pikachu V', setName: 'SWSH Black Star Promos', category: 'Pokemon' },
  'pikachu vmax (swsh 286)': { id: 'swshp-SWSH286', image: 'https://assets.tcgdex.net/en/swsh/swshp/SWSH286', name: 'Pikachu VMAX', setName: 'SWSH Black Star Promos', category: 'Pokemon' },
  'raichu gx (slg 29)': { id: 'SLG-029', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SLG/SLG_029_R_EN', name: 'Raichu GX', setName: 'Shining Legends', category: 'Pokemon' },
  'raikou (30c viv 50)': { id: '30th-c-012', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/30C/30C_CC27_R_EN_LG.png', name: 'Raikou', setName: '30th Classic Collection', category: 'Pokemon' },
  'ralts (m-p 021)': { id: 'MP-21', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/MP/MP_21_R_JP', name: 'Ralts', setName: 'Mega Promos', category: 'Pokemon' },
  'shaymin lv.x (dppr 39)': { id: 'dpp-DP39', image: 'https://assets.tcgdex.net/en/dp/dpp/DP39', name: 'Shaymin Lv.X', setName: 'DP Black Star Promos', category: 'Pokemon' },
  "team rocket's orbeetle (sv10 104)": { id: 'SV10-104', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/SV10/SV10_104_R_JP', name: "Team Rocket's Orbeetle", setName: 'Glory of Team Rocket', category: 'Pokemon' },
  'toxel (shf sv41)': { id: 'SHF-SV41', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SHF/SHF_SV41_R_EN', name: 'Toxel', setName: 'Shining Fates', category: 'Pokemon' },
  'toxtricity ex (svp 215)': { id: 'svp-215', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/SVP/SVP_243_R_JP.png', name: 'Toxtricity ex', setName: 'SVP Black Star Promos', category: 'Pokemon' }, // hand-picked: Japanese print of this promo
  'uxie lv.55 (30c la 43)': { id: '30th-c-010', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/30C/30C_CC13_R_EN.png', name: 'Uxie', setName: '30th Classic Collection', category: 'Pokemon' },
  'vivillon (sv8 107)': { id: 'SV8-107', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/SV8/SV8_107_R_JP', name: 'Vivillon', setName: 'Super Electric Breaker', category: 'Pokemon' },
  'vulpix (m1l 067)': { id: 'M1L-67', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/M1L/M1L_67_R_JP', name: 'Vulpix', setName: 'Mega Brave', category: 'Pokemon' },
  'vulpix (m1l 067) (koreaans)': { id: 'M1L-67', image: 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/M1L/M1L_67_R_JP', name: 'Vulpix', setName: 'Mega Brave', category: 'Pokemon' },
});

export const CARD_PICKS_REMINDER_DAYS = 30;
const CARD_IMAGE_SOURCES = new Set(['auto', 'user', 'none']);
export const CARD_CATEGORIES = ['Pokemon', 'Trainer', 'Energy'];
const CARD_LANGS = ['en', 'ja', 'zh-tw', 'zh-cn', 'ko', 'th', 'id'];
// Image hosts used for automatic matches. A hand-picked image may also be any
// https link, a photo stored by the server, or (without server) a data: URL.
const CARD_IMAGE_HOST_PATTERN = /^https:\/\/(?:assets\.tcgdex\.net|limitlesstcg\.nyc3\.cdn\.digitaloceanspaces\.com)\/[A-Za-z0-9._%/-]+$/;
// images.pokemontcg.io answers with a picture of a card back for cards it has
// no image of, so its links can't be trusted; saved ones are dropped.
const UNRELIABLE_IMAGE_PATTERN = /^https:\/\/images\.pokemontcg\.io\//;
const FINISH_PATTERN = /\(\s*(?:reverse\s*holo(?:\s*version)?|holo(?:\s*version)?)\s*\)/gi;

function isUserCardImage(value) {
  return /^https:\/\/[^\s"'<>]+$/.test(value) || SERVER_IMAGE_ID_PATTERN.test(value)
    || /^data:image\/(?:webp|jpeg|png|gif);base64,[A-Za-z0-9+/=]+$/.test(value);
}

// Finish variants share one image: "Pikachu (SVI 063) (Reverse Holo)" uses
// the image of "Pikachu (SVI 063)", with the sheen drawn on top.
export function cardImageKey(cardName = '') {
  return normalizeCardKey(String(cardName ?? '').replace(FINISH_PATTERN, ' ')).replace(/\s+/g, ' ').trim();
}

// What to draw on top of a card image.
export function getCardFinish(cardName = '') {
  const text = String(cardName ?? '');
  const holo = /\(\s*holo(?:\s*version)?\s*\)/i.test(text);
  const prizePack = /\(\s*PPS\d+\b/i.test(text);
  return {
    reverseHolo: /\(\s*reverse\s*holo/i.test(text),
    holo,
    prizePack,
    // A Prize Pack "Holo Version" is a cosmos holo: pattern on the artwork and the border.
    cosmos: holo && prizePack,
  };
}

// "Charizard ex (OBF 125)" → { name: 'Charizard ex', setCode: 'OBF', number: '125' }
// "Moltres (PPS9 PFL 014)"  → { name: 'Moltres', setCode: 'PPS9', number: '014' }
export function parseCardReference(cardName = '') {
  const text = normalizeTabName(cardName).replace(/\s+#\d+\s*$/, '');
  const setCode = extractSetCode(text);
  let number = '';
  if (setCode) {
    const bracket = text.match(new RegExp(`\\(${setCode.replace(/[-]/g, '\\-')}((?:\\s+[^\\s()]+)*)\\s*\\)`));
    const tokens = (bracket?.[1] || '').trim().split(/\s+/).filter(Boolean);
    const numberToken = tokens.reverse().find(token => /\d/.test(token));
    if (numberToken) number = numberToken.split('/')[0];
  }
  const name = (setCode ? text.slice(0, text.indexOf('(')) : text.replace(/\([^)]*\)/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
  // A second code before the number names the card's original set.
  const inner = text.match(new RegExp(`\\(${setCode.replace(/[-]/g, '\\-')}\\s+([A-Za-z][A-Za-z0-9-]*)\\s+[^\\s()]*\\d`));
  // Prize Pack cards are stamped reprints: "(PPS9 PFL 068)" is PFL 068.
  if (inner && /^PPS\d+$/i.test(setCode)) return { name, setCode: inner[1], number, prizePack: setCode };
  // Classic Collection reprints: "Raikou (30C VIV 50)" is Raikou from the
  // 30th Celebration Classic Collection, originally Vivid Voltage 50.
  if (inner) return { name, setCode, number, originalSet: inner[1] };
  return { name, setCode, number };
}

export function normalizeCardImageEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const source = CARD_IMAGE_SOURCES.has(raw.source) ? raw.source : 'auto';
  if (source === 'none') return { source: 'none' };
  const image = String(raw.image ?? '');
  const id = String(raw.id ?? '').trim() || (source === 'user' ? 'eigen' : '');
  if (!id || UNRELIABLE_IMAGE_PATTERN.test(image)) return null;
  if (!(CARD_IMAGE_HOST_PATTERN.test(image) || (source === 'user' && isUserCardImage(image)))) return null;
  return {
    id: id.slice(0, 80),
    image,
    name: String(raw.name ?? '').trim().slice(0, 160),
    setName: String(raw.setName ?? '').trim().slice(0, 160),
    source,
    // Pokémon and Trainer cards have their artwork in a different place.
    ...(CARD_CATEGORIES.includes(raw.category) ? { category: raw.category } : {}),
    // TCGdex language of the card, to check it again later.
    ...(CARD_LANGS.includes(raw.lang) ? { lang: raw.lang } : {}),
    // "Keep my own image" was chosen when a database image became available.
    ...(raw.keepOwn === true ? { keepOwn: true } : {}),
  };
}

export function normalizeCardImages(raw) {
  const result = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [key, value] of Object.entries(raw)) {
    const cleanKey = cardImageKey(key);
    const entry = normalizeCardImageEntry(value);
    if (cleanKey && entry) result[cleanKey] = entry;
  }
  return result;
}

function normalizeCardImageFields(parsed) {
  const cardImages = normalizeCardImages(parsed?.cardImages);
  const fields = {};
  if (Object.keys(cardImages).length) fields.cardImages = cardImages;
  const reminder = parsed?.cardPicksReminderAt;
  if (typeof reminder === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(reminder) && Object.keys(getCustomCardPicks({ cardImages })).length) {
    fields.cardPicksReminderAt = reminder;
  }
  return fields;
}

function sameCardImage(left, right) {
  if (!left || !right) return false;
  if (left.source === 'none' || right.source === 'none') return left.source === right.source;
  return left.id === right.id && left.image === right.image;
}

// The match to show for a card: the user's own choice wins, then built-in,
// then an automatic match. Returns null when nothing is known yet.
export function getCardImage(state, cardName) {
  const key = cardImageKey(cardName);
  if (!key) return null;
  const own = state?.cardImages?.[key];
  if (own && own.source !== 'auto') return own;
  const builtIn = normalizeCardImageEntry(CARD_IMAGES[key] && { ...CARD_IMAGES[key], source: CARD_IMAGES[key].source ?? 'user' });
  if (builtIn) return { ...builtIn, builtIn: true };
  return own || null;
}

// Hand-picked choices that differ from the built-in list (to send to Claude).
export function getCustomCardPicks(state) {
  const picks = {};
  for (const [key, entry] of Object.entries(state?.cardImages || {})) {
    if (entry.source === 'auto') continue;
    const builtIn = CARD_IMAGES[key] ? normalizeCardImageEntry({ ...CARD_IMAGES[key], source: CARD_IMAGES[key].source ?? 'user' }) : null;
    if (!sameCardImage(entry, builtIn)) picks[key] = entry;
  }
  return picks;
}

export function setCardImage(state, cardName, match, source = 'user', options = {}) {
  const key = cardImageKey(cardName);
  if (!key) return state;
  const entry = normalizeCardImageEntry(match ? { ...match, source } : { source: 'none' });
  const cardImages = { ...(state.cardImages || {}) };
  if (entry) cardImages[key] = entry;
  else delete cardImages[key];
  const next = { ...state, cardImages };
  const hasPicks = Object.keys(getCustomCardPicks(next)).length > 0;
  if (!hasPicks) delete next.cardPicksReminderAt;
  else if (!next.cardPicksReminderAt) next.cardPicksReminderAt = addDaysISO(todayISO(options.now), CARD_PICKS_REMINDER_DAYS);
  return next;
}

// An image the user supplied (link or upload), not one from a card database.
export function isOwnCardImage(entry) {
  return Boolean(entry) && entry.source === 'user' && Boolean(entry.image) && !CARD_IMAGE_HOST_PATTERN.test(entry.image);
}

// Own images that could be replaced by a database image once one exists.
export function getOwnCardImages(state) {
  return Object.entries(state?.cardImages || {})
    .filter(([, entry]) => isOwnCardImage(entry) && !entry.keepOwn)
    .map(([key, entry]) => ({ key, entry }));
}

// Use the database image instead of the own one (frees the stored upload).
export function replaceOwnCardImage(state, cardName, match) {
  const key = cardImageKey(cardName);
  const entry = state.cardImages?.[key];
  if (!isOwnCardImage(entry)) return state;
  const next = setCardImage(state, cardName, { ...match, category: match.category || entry.category }, 'auto');
  return next.cardImages?.[key]?.source === 'auto' ? next : state;
}

// Keep the own image and don't suggest a database image for it again.
export function keepOwnCardImage(state, cardName) {
  const key = cardImageKey(cardName);
  const entry = state.cardImages?.[key];
  if (!isOwnCardImage(entry) || entry.keepOwn) return state;
  return { ...state, cardImages: { ...state.cardImages, [key]: { ...entry, keepOwn: true } } };
}

// Records whether a card is a Pokémon, Trainer or Energy card (keeps the image).
export function setCardImageCategory(state, cardName, category) {
  const key = cardImageKey(cardName);
  const entry = state.cardImages?.[key];
  if (!entry || entry.source === 'none' || !CARD_CATEGORIES.includes(category) || entry.category === category) return state;
  return { ...state, cardImages: { ...state.cardImages, [key]: { ...entry, category } } };
}

// Forget the choice for a card, so it is looked up automatically again.
export function clearCardImage(state, cardName) {
  const key = cardImageKey(cardName);
  if (!state.cardImages?.[key]) return state;
  const cardImages = { ...state.cardImages };
  delete cardImages[key];
  const next = { ...state, cardImages };
  if (!Object.keys(getCustomCardPicks(next)).length) delete next.cardPicksReminderAt;
  return next;
}

// Several automatic matches in one state update (avoids one save per card).
export function addAutoCardImages(state, matches = {}) {
  const cardImages = { ...(state.cardImages || {}) };
  let changed = false;
  for (const [cardName, match] of Object.entries(matches)) {
    const key = cardImageKey(cardName);
    if (!key || (cardImages[key] && cardImages[key].source !== 'auto')) continue;
    const entry = normalizeCardImageEntry({ ...match, source: 'auto' });
    if (!entry || sameCardImage(cardImages[key], entry)) continue;
    cardImages[key] = entry;
    changed = true;
  }
  return changed ? { ...state, cardImages } : state;
}

export function isCardPicksReminderDue(state, now = new Date()) {
  if (!Object.keys(getCustomCardPicks(state)).length || !state.cardPicksReminderAt) return false;
  return state.cardPicksReminderAt <= todayISO(now);
}

export function snoozeCardPicksReminder(state, days = CARD_PICKS_REMINDER_DAYS, now = new Date()) {
  if (!Object.keys(getCustomCardPicks(state)).length) return state;
  return { ...state, cardPicksReminderAt: addDaysISO(todayISO(now), days) };
}

// One line per card, ready to paste to Claude.
export function formatCardPicksForExport(picks = {}) {
  return Object.entries(picks)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => {
      if (entry.source === 'none') return `${key} = geen afbeelding`;
      if (!/^https:/.test(entry.image)) return `${key} = eigen upload`;
      return `${key} = ${entry.id} | ${entry.image}${entry.setName ? ` | ${entry.setName}` : ''}`;
    })
    .join('\n');
}
