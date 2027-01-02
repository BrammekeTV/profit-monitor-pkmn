// Screens for the worklist, stock, orders, results and settings. Every list is a
// table that can be searched, sorted, totalled and exported.
// All figures come ready-made from the server (GET /api/v2/overview).
import { CATEGORY_LABELS, SEALED_LABELS, classifyItem, computeResult, productKey, productOverview, saleCosts, setProductCategory, spendingOverview } from '../result-core.mjs';
import { CARD_LANGUAGES, cardLanguage, formatGrade, languageLabel, orderLineName } from '../profit-monitor-core.mjs';
import { spreadCosts } from '../inventory-core.mjs';
import { gradingSwaps } from '../grading-core.mjs';
import { downloadCsv } from './csv.mjs';
import { createGrading } from './grading.mjs';
import { info, installInfo } from './terms.mjs';

// These only need the transactions, so they also work without a server.
export const LOCAL_VIEWS = ['result', 'cards', 'sort'];
export const V2_VIEWS = ['overview', 'stock', 'orders', 'grading', 'connections', ...LOCAL_VIEWS];

// Views that are about the same thing share one page and one place in the menu.
const PAGES = [
  ['Resultaat', { result: 'Totaal', cards: 'Per kaart', analyse: 'Per set' }],
  ['Transacties', { transactions: 'Alle transacties', sort: 'Indelen' }],
  ['Trades', { trades: 'Ruilen', 'trades-analysis': 'Wat het opleverde' }],
].map(([title, views]) => ({ title, views, main: Object.keys(views)[0] }));
export const pageGroup = view => PAGES.find(page => view in page.views);
export const pageTabs = view => Object.entries(pageGroup(view)?.views || {})
  .map(([key, label]) => `<button type="button" data-v2="${key}" ${key === view ? 'aria-current="page"' : ''}>${label}</button>`).join('');
const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
const PAGE = 250;

export function createV2({ root, esc, money: fmtMoney, date: fmtDate, thumb, media, go, pull, colors, chartOptions, tabs, getState, update, findProducts, online, newEntry }) {
  let data = null;
  let view = 'overview';
  let failure = '';
  let chart = null;
  let dialogChart = null;
  let dialogKey = null;
  const ui = { chart: 'balance', search: '', filter: 'all', kind: 'all', set: 'all', language: 'all', limit: PAGE, sorts: {}, orders: '', orderSearch: '', period: new Date().getDate() > 7 ? 'month' : 'last', tab: '', cardSearch: '', sortFilter: 'open', sortSearch: '', costMode: 'each', costAmount: '', costDate: '' };
  let listings = {};          // what each table on screen shows, for the export
  const picked = new Set();   // product keys ticked on the sorting screen
  const costing = { list: [], picked: new Set(), undo: null, last: null, queue: Promise.resolve() };

  const dialog = document.createElement('dialog');
  dialog.className = 'v2-dialog';
  const toast = Object.assign(document.createElement('div'), { className: 'v2-toast', hidden: true });
  toast.setAttribute('role', 'status');
  document.body.append(dialog, toast);
  installInfo();

  const money = value => (value === null || value === undefined ? '<span class="dim">–</span>' : value < 0 ? `<span class="neg">${esc(fmtMoney(value))}</span>` : esc(fmtMoney(value || 0)));   // never "-0,00"
  const costs = value => (Math.round((value || 0) * 100) < 0 ? `<span class="pos">${esc(fmtMoney(value))}</span>` : money(value === null || value === undefined ? value : Math.max(0, value)));   // costs below zero are money gained
  const signed = value => (value === null || value === undefined ? '<span class="dim">–</span>' : `<span class="${value < 0 ? 'neg' : value > 0 ? 'pos' : ''}">${value > 0 ? '+' : ''}${esc(fmtMoney(value || 0))}</span>`);
  const percent = value => `${value > 0 ? '+' : ''}${Math.round(value)}%`;
  const signedPercent = value => `<span class="${value < 0 ? 'neg' : value > 0 ? 'pos' : ''}">${percent(value)}</span>`;
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const when = iso => (iso ? new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'nog niet');
  const input = (name, value, extra = '') => `<input class="v2-input" name="${name}" value="${esc(value ?? '')}" ${extra}>`;
  const euro = (name, value, extra = '') => input(name, value, `type="number" min="0" step="0.01" inputmode="decimal" ${extra}`);
  const field = (label, control, hint = '') => `<label class="v2-field"><span>${label}</span>${control}${hint ? `<small>${hint}</small>` : ''}</label>`;
  const empty = (title, body, action = '') => `<div class="v2-panel v2-empty"><h2>${title}</h2><p>${body}</p>${action}</div>`;
  const head = (title, sub, actions = '') => {
    const page = pageGroup(view);
    return `<header class="v2-head"><h1>${page?.title || title}</h1>${page ? `<nav class="page-tabs" aria-label="Onderdelen van deze pagina">${pageTabs(view)}</nav>` : ''}${sub ? `<p>${sub}</p>` : ''}<div class="v2-actions">${actions}</div></header>`;
  };
  // Totals of a page on one line: [label, value, short explanation].
  const figures = list => `<dl class="v2-figs">${list.map(([label, value, note]) => `<div><dt>${label}</dt><dd>${value}</dd>${note ? `<dd class="note">${note}</dd>` : ''}</div>`).join('')}</dl>`;
  const exportButton = (list, label = 'Exporteren') => button(label, 'export', '', list);
  const button = (label, action, kind = '', value = '') => `<button type="button" class="v2-btn ${kind}" data-do="${action}" data-value="${esc(value)}">${label}</button>`;
  const chip = (label, key, value, active) => `<button type="button" class="v2-chip" data-set="${key}" data-value="${value}" aria-pressed="${active}">${label}</button>`;

  function notify(message) {
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => { toast.hidden = true; }, 5000);
    // An open dialog covers everything else on the page.
    (dialog.open ? dialog : document.body).append(toast);
  }

  async function call(method, path, body) {
    let response;
    try {
      response = await fetch(`api/v2/${path}`, {
        method, cache: 'no-store',
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
    } catch { throw new Error('De server is niet bereikbaar.'); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Serverfout ${response.status}`);
    return result;
  }

  // ── categories ─────────────────────────────────────────────────────────
  const rules = () => getState().productCategories || {};
  const kindOf = item => classifyItem(item, rules());
  const kindLabel = ({ category, sealedType }) => (category === 'sealed' ? SEALED_LABELS[sealedType] || 'Sealed' : CATEGORY_LABELS[category] || 'Nog in te delen');
  const openTabs = () => getState().tabs.filter(tab => !tab.archived);
  // The daily shop. Fairs and other tabs stay apart until they are imported into it.
  const mainTab = () => openTabs().find(tab => tab.id === data?.settings?.bookTabId) || openTabs()[0] || getState().tabs[0];
  const chosenTab = () => (ui.tab === 'all' || getState().tabs.some(tab => tab.id === ui.tab) ? ui.tab : mainTab()?.id);
  const transactionsOf = tabId => (tabId === 'all' ? openTabs() : getState().tabs.filter(tab => tab.id === tabId)).flatMap(tab => tab.transactions);

  const tradesOf = tabId => (tabId === 'all' ? openTabs() : getState().tabs.filter(tab => tab.id === tabId)).flatMap(tab => tab.trades || []).concat(gradingSwaps(data?.grading?.submissions));

  const MONTH = /^\d{4}-\d{2}$/;
  const monthName = (month, options = { month: 'short', year: 'numeric' }) => new Date(`${month}-15T12:00:00`).toLocaleDateString('nl-NL', options);
  const PERIODS = { month: 'Deze maand', last: 'Vorige maand', quarter: 'Dit kwartaal', year: 'Dit jaar', all: 'Alles' };
  function periodRange(period) {
    const now = new Date();
    const day = date => date.toLocaleDateString('sv-SE');
    const year = now.getFullYear();
    const month = now.getMonth();
    if (typeof period === 'object') return period;
    if (MONTH.test(period)) return { from: `${period}-01`, to: `${period}-31` };
    if (period === 'month') return { from: day(new Date(year, month, 1)), to: day(new Date(year, month + 1, 0)) };
    if (period === 'last') return { from: day(new Date(year, month - 1, 1)), to: day(new Date(year, month, 0)) };
    if (period === 'quarter') return { from: day(new Date(year, month - month % 3, 1)), to: day(new Date(year, month - month % 3 + 3, 0)) };
    if (period === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` };
    return {};
  }
  const shortDay = date => new Date(`${date}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
  // "+€ 12,00 (+5%)" against an earlier figure. Plain: more is neither good nor bad.
  function change(now, before, { plain = false, format = fmtMoney } = {}) {
    const step = Math.round(((now || 0) - (before || 0)) * 100) / 100;
    if (!step) return '<span class="v2-delta">gelijk</span>';
    const share = before ? step / Math.abs(before) * 100 : null;
    return `<span class="v2-delta ${plain ? '' : step < 0 ? 'neg' : 'pos'}">${step > 0 ? '▲ +' : '▼ '}${esc(format(step))}${share !== null && Math.abs(share) < 1000 ? ` (${percent(share)})` : ''}</span>`;
  }

  const resultFor = (period, tab = mainTab()?.id) => computeResult(transactionsOf(tab), { rules: rules(), orders: tab === 'all' || tab === mainTab()?.id ? data?.orders || [] : [], trades: tradesOf(tab), ...periodRange(period) });

  function accept(next) {
    const signature = JSON.stringify(next);
    if (signature === accept.last) return false;
    accept.last = signature;
    data = next;
    const review = data.orders.filter(order => order.status === 'review' || order.cancelled && order.status === 'booked').length;
    const ship = data.orders.filter(order => stageOf(order) === 'ship' && !(order.cancelled && order.status === 'booked')).length;
    const badge = document.getElementById('navOrders');
    badge.textContent = review + ship || '';
    badge.title = [review && `${review} te controleren`, ship && `${ship} te verzenden`].filter(Boolean).join(', ');
    return true;
  }

  // Changes data on the server, then shows the new situation.
  async function act(method, path, body, done = '') {
    const buttons = [...document.querySelectorAll('.v2 .v2-btn, .v2-dialog .v2-btn')].filter(element => !element.disabled);
    buttons.forEach(element => { element.disabled = true; });
    try {
      const next = await call(method, path, body);
      accept(next);
      render();
      // Redraws by itself when a booking changed the transactions.
      pull();
      if (done) notify(done);
      return next;
    } catch (error) {
      notify(error.message);
      return null;
    } finally {
      buttons.forEach(element => { element.disabled = false; });
    }
  }

  async function load({ quiet = false } = {}) {
    try {
      const next = await call('GET', 'overview');
      failure = '';
      if (accept(next) || !quiet) render();
    } catch (error) {
      failure = error.message;
      if (!quiet || !data) render();
    }
  }

  // ── shared pieces ──────────────────────────────────────────────────────
  const itemLanguage = item => item.language || cardLanguage(item.name);
  const shortLanguage = item => languageLabel(itemLanguage(item)).replace('vereenvoudigd', 'ver.').replace('traditioneel', 'trad.');
  const extras = item => [kindOf(item).category === 'sealed' && kindLabel(kindOf(item)), item.reverse && 'Reverse Holo', item.firstEdition && '1st Edition', item.signed && 'Gesigneerd', item.altered && 'Bewerkt', item.graded && 'Graded'].filter(Boolean).join(' · ');
  const attributes = item => [item.setName, item.condition, languageLabel(itemLanguage(item)), extras(item)].filter(Boolean).join(' · ');
  const smallPicture = (name, category = '') => `<span class="v2-thumb ${category === 'sealed' ? 'sealed' : ''}">${thumb(name)}</span>`;
  const cardCell = item => `<div class="v2-card">${smallPicture(item.name, kindOf(item).category)}<span><button type="button" class="name" data-do="item" data-value="${esc(item.id)}">${esc(item.name)}</button>${extras(item) ? ` <small>${esc(extras(item))}</small>` : ''}</span></div>`;
  const marketLink = item => item.url || (item.idProduct ? `https://www.cardmarket.com/en/Pokemon/Products?idProduct=${item.idProduct}` : '');

  // read: what is sorted and exported. sum: totalled below the table.
  const column = (label, read, html, cls = '', more = {}) => ({ label, read, html, cls, ...more });
  const amount = (label, read, more = {}) => column(label, read, row => money(read(row)), 'num', { sum: 'money', ...more });
  const plain = (label, read, cls = '', more = {}) => column(label, read, row => esc(read(row) ?? ''), cls, more);
  const COLUMNS = {
    // sold cards
    soldCard: column('Kaart', row => row.name, row => `<div class="v2-card">${smallPicture(row.name, row.category)}<strong>${esc(row.name)}</strong></div>`),
    soldGrade: plain('Cijfer', row => row.grade),
    soldLast: column('Laatst verkocht', row => row.last, row => esc(fmtDate(row.last)), 'num'),
    soldQty: plain('Aantal', row => row.quantity, 'num', { sum: 'count' }),
    revenue: amount('Opbrengst', row => row.revenue),
    soldCost: column('Inkoop', row => row.cost, row => (row.uncosted ? `<span class="v2-tag warn" title="Van ${row.uncosted} van de ${row.quantity} is geen aankoop bekend">onbekend</span> ` : '') + (row.uncosted && !row.cost ? '' : money(row.cost)), 'num', { sum: 'money' }),
    soldProfit: column('Winst', row => row.profit, row => signed(row.profit), 'num', { sum: 'signed' }),
    margin: column('Rendement', row => (row.cost ? row.profit / row.cost * 100 : null), row => (row.cost ? signedPercent(row.profit / row.cost * 100) : money(null)), 'num'),
    // stock
    pick: column('<input type="checkbox" id="v2CostAll" aria-label="Alles in deze lijst kiezen">', null, item => `<input type="checkbox" data-cost-pick="${esc(item.id)}" aria-label="${esc(item.name)} kiezen" ${costing.picked.has(item.id) ? 'checked' : ''}>`, 'pick'),
    name: column('Product', item => item.name, cardCell),
    kind: plain('Soort', item => kindLabel(kindOf(item))),
    set: column('Set', item => item.setName, item => `<span class="clip" title="${esc(item.setName)}">${esc(item.setName)}</span>`),
    language: plain('Taal', shortLanguage),
    condition: plain('Staat', item => item.condition),
    extra: plain('Bijzonderheden', extras),
    comment: plain('Opmerking', item => item.comment),
    quantity: plain('Aantal', item => item.quantity, 'num', { sum: 'count' }),
    cost: amount('Inkoop p.st.', item => item.unitCost),
    costInput: column('Inkoop p.st.', item => item.unitCost, item => `<input class="v2-input" data-cost="${esc(item.id)}" value="${item.cost === null ? '' : asText(item.cost)}" placeholder="${CALCULATED.includes(item.costSource) ? asText(item.unitCost) : ''}" title="${CALCULATED.includes(item.costSource) ? `Berekend uit je ${{ trades: 'trade', grading: 'grading' }[item.costSource] || 'transacties'}` : ''}" inputmode="decimal" autocomplete="off" aria-label="Inkoopprijs per stuk van ${esc(item.name)}">`, 'num cost'),
    price: amount('Vraagprijs', item => item.price, { sum: '' }),
    low: amount('Laagste', item => item.low, { sum: '' }),
    trend: column('Trend', item => item.trend, item => `${item.trendCorrected ? '<span class="dim" title="Gemiddelde van 30 dagen: de trendprijs van Cardmarket ligt onder het goedkoopste aanbod en klopt dus niet">30d</span> ' : ''}${money(item.trend)}`, 'num'),
    difference: column('Vraag/trend', item => item.difference, item => (item.difference === null ? money(null) : `<span class="${item.advice ? `v2-tag ${item.advice === 'low' ? 'bad' : 'warn'}` : ''}">${percent(item.difference)}</span>`), 'num'),
    value: amount('Waarde', item => (item.value === null ? null : item.value * item.quantity)),
    tied: amount('Inkoop totaal', tiedOf),
    profit: column('Winst', profitOf, item => signed(profitOf(item)), 'num', { sum: 'signed' }),
    age: column('Dagen', item => item.ageDays, item => item.ageDays ?? money(null), 'num'),
    since: plain('In bezit sinds', item => item.since),
    market: column('', null, item => (marketLink(item) ? `<a href="${esc(marketLink(item))}" target="_blank" rel="noopener" title="Open op Cardmarket" aria-label="${esc(item.name)} op Cardmarket">CM</a>` : ''), 'num'),
    link: plain('Link', item => marketLink(item)),
    // orders
    orderId: column('Order', order => order.id, order => `<button type="button" class="name" data-do="order" data-value="${esc(order.key)}">${order.id ? `#${esc(order.id)}` : 'Zonder nummer'}</button>`),
    orderDate: column('Datum', order => order.date, order => esc(fmtDate(order.date))),
    buyer: plain('Koper', order => order.buyer),
    products: column('Producten', order => orderCards(order), order => `<div class="v2-card">${order.lines.slice(0, 3).map(line => smallPicture(line.sale?.cardName || line.name)).join('')}<span class="clip wide" title="${esc(orderCards(order))}">${esc(orderCards(order))}</span></div>`),
    articles: amount('Artikelen', order => order.result.articles),
    orderFees: column('Kosten', order => order.result.articles - order.result.payout, order => costs(order.result.articles - order.result.payout), 'num', { sum: 'costs' }),
    orderCost: amount('Inkoop', order => order.result.cost),
    net: column('Netto', order => order.result.net, order => signed(order.result.net), 'num', { sum: 'signed' }),
    status: column('Status', order => statusText(order), order => statusTag(order)),
    counted: plain('In resultaat', order => (live(order) ? soldNote(order) : '')),
    postage: column('Porto', order => order.shippingCost, order => (noPostage(order) ? '<span class="v2-tag warn" title="Werkelijke portokosten niet ingevuld: klik op de order">Ontbreekt</span>' : money(order.shippingCost)), 'num'),
    shipIt: column('', null, order => (stageOf(order) === 'ship' ? button('Verzonden', 'order-shipped', 'small', order.key) : ''), 'num'),
    // months: sold - bought + other = balance
    month: column('Maand', row => row.month, row => `<button type="button" class="name" data-do="month" data-value="${row.month}">${esc(monthName(row.month))}</button>`),
    monthSold: amount('Verkocht', row => row.sold),
    monthBought: amount('Ingekocht', row => row.bought),
    monthOther: column('Kosten en overig', row => row.other, row => signed(row.other), 'num', { sum: 'signed' }),
    monthBalance: column('Saldo', row => row.balance, row => `<strong>${signed(row.balance)}</strong>`, 'num', { sum: 'signed' }),
    monthNet: column('Winst op verkopen', row => row.net, row => signed(row.net), 'num', { sum: 'signed' }),
  };
  const EXPLAINED = { soldProfit: 'cardProfit', margin: 'yield', trend: 'trend', difference: 'difference', value: 'value', profit: 'stockProfit', orderFees: 'fees', net: 'orderNet', counted: 'counted', monthOther: 'other', monthBalance: 'saldo', monthNet: 'net' };
  const STOCK_KEYS = ['pick', 'name', 'set', 'language', 'condition', 'quantity', 'costInput', 'tied', 'price', 'low', 'trend', 'difference', 'value', 'profit', 'age', 'market'];
  const CALCULATED = ['transactions', 'trades', 'grading'];
  const asText = amount => amount.toFixed(2).replace('.', ',');
  // Accepts "3,50", "3.50", "€ 3" and "1.250,00". Empty is null, nonsense is NaN.
  function readAmount(text) {
    const plain = String(text ?? '').replace(/[€\s]/g, '');
    if (!plain) return null;
    const number = plain.includes(',') ? plain.replace(/\./g, '').replace(',', '.') : plain;
    return /^\d+(\.\d*)?$|^\.\d+$/.test(number) ? Number(number) : NaN;
  }
  function profitOf(item) { return item.value === null || item.unitCost === null ? null : (item.value - item.unitCost) * item.quantity; }
  function tiedOf(item) { return item.unitCost === null ? null : item.unitCost * item.quantity; }

  // One table for every list. Each keeps its own order and can be exported whole.
  function listTable(list, rows, keys, { sort, attrs = () => '', also = [], foot = true }) {
    const order = ui.sorts[list] || { key: sort, desc: true };
    const { read } = COLUMNS[order.key];
    const sorted = rows.slice().sort((a, b) => {
      const x = read(a); const y = read(b);
      if (x === null || y === null) return (x === null) - (y === null);   // unknown always last
      return (typeof x === 'string' ? x.localeCompare(y, 'nl', { numeric: true }) : x - y) * (order.desc ? -1 : 1);
    });
    listings[list] = { rows: sorted, keys: [...keys, ...also].filter(key => COLUMNS[key].read) };
    const header = keys.map(key => {
      const { label, read: sortable, cls } = COLUMNS[key];
      const active = key === order.key;
      const about = EXPLAINED[key];
      return `<th class="${cls} ${about ? 'about' : ''}" ${active ? `aria-sort="${order.desc ? 'descending' : 'ascending'}"` : ''}>${sortable ? `<button type="button" data-sort="${key}">${label}${active ? (order.desc ? ' ↓' : ' ↑') : ''}</button>` : `<span>${label}</span>`}${about ? info(about) : ''}</th>`;
    }).join('');
    const body = sorted.slice(0, ui.limit).map(row => `<tr ${attrs(row)}>${keys.map(key => `<td class="${COLUMNS[key].cls}">${COLUMNS[key].html(row)}</td>`).join('')}</tr>`).join('');
    return `<div class="v2-table-wrap"><table class="v2-table" data-list="${list}"><thead><tr>${header}</tr></thead><tbody>${body}</tbody>${foot && rows.length > 1 ? `<tfoot><tr>${footCells(rows, keys)}</tr></tfoot>` : ''}</table></div>${moreButton(sorted.length)}`;
  }
  function footCells(rows, keys) {
    const first = keys.findIndex(key => key !== 'pick');
    return keys.map((key, index) => {
      const { sum, read, cls } = COLUMNS[key];
      const total = sum && rows.reduce((value, row) => value + (read(row) || 0), 0);
      return `<td class="${cls}">${index === first ? `Totaal (${rows.length})` : sum === 'money' ? money(total) : sum === 'costs' ? costs(total) : sum === 'signed' ? signed(total) : sum ? total : ''}</td>`;
    }).join('');
  }
  const moreButton = count => (count > ui.limit ? `<button type="button" class="v2-btn v2-more" data-do="more">Meer tonen (${count - ui.limit})</button>` : '');

  // Where the parcel is. Orders typed in by hand were shipped when they were entered.
  const live = order => ['open', 'booked', 'existing'].includes(order.status) && !order.cancelled;
  const stageOf = order => (!live(order) ? '' : order.arrivedAt ? 'arrived' : order.shippedAt || order.status === 'existing' ? 'transit' : 'ship');
  // Until it is filled in, the net result uses an estimate.
  const noPostage = order => Boolean(stageOf(order)) && (order.shippingCost ?? null) === null;
  const STAGE = { ship: ['Te verzenden', 'warn'], transit: ['Onderweg', ''], arrived: ['Aangekomen', 'ok'] };
  const onArrival = order => order.result.articles > data.settings.payOnArrivalAbove;
  const soldNote = order => (order.status === 'existing' ? 'Stond al in je transacties' : order.status === 'booked' ? `Verkocht op ${fmtDate(order.soldAt || order.date)}` : onArrival(order) ? 'Telt mee na aankomst' : 'Telt mee na verzending');
  const STATUS = { review: ['Te controleren', 'warn'], booked: ['Geboekt', 'ok'], existing: ['Stond er al in', ''], ignored: ['Genegeerd', ''], undone: ['Teruggedraaid', ''] };
  const statusTag = order => (stageOf(order) ? `<span class="v2-tag ${STAGE[stageOf(order)][1]}">${STAGE[stageOf(order)][0]}</span>` : order.cancelled ? '<span class="v2-tag bad">Geannuleerd</span>' : `<span class="v2-tag ${STATUS[order.status][1]}">${STATUS[order.status][0]}</span>`);
  const statusText = order => (stageOf(order) ? STAGE[stageOf(order)][0] : order.cancelled ? 'Geannuleerd' : STATUS[order.status][0]);
  const orderCards = order => order.lines.map(line => `${line.quantity > 1 ? `${line.quantity}x ` : ''}${orderLineName(line)}`).join(', ') || 'Geen kaarten herkend';

  const orderTable = (list, orders, keys = ['orderId', 'orderDate', 'buyer', 'products', 'articles', 'postage', 'orderFees', 'orderCost', 'net', 'status', 'counted', 'shipIt']) => listTable(list, orders, keys, { sort: 'orderDate', attrs: order => `data-open="${esc(order.key)}"` });

  const boughtIn = result => result.rows.filter(row => isProduct(row)).reduce((sum, row) => sum + row.purchases, 0);
  const noStock = () => empty('Nog geen voorraad', 'Importeer je aanbiedingen van Cardmarket met de Firefox-add-on, of voeg kaarten zelf toe.', button('Cardmarket koppelen', 'go', 'primary', 'connections'));

  const grading = createGrading({ esc, money, signed, plural, fmtMoney, fmtDate, thumb, input, euro, field, head, button, figures, exportButton, listing: (list, head, rows) => { listings[list] = { head, rows }; }, act, confirmed, notify, today: () => today(), openDialog, closeDialog: () => dialog.close(), title: (...args) => title(...args), getData: () => data });

  const isProduct = row => row.stock || row.category === 'bulk';
  const monthRows = months => months.map(({ month, rows, balance, net }) => {
    const total = (list, read) => list.reduce((value, row) => value + read(row), 0);
    const bought = total(rows.filter(isProduct), row => row.purchases);
    const other = total(rows.filter(row => !isProduct(row)), row => row.result);
    // Without the gain on a trade, which is no sale and not in the balance either.
    return { month, balance, net, bought, other, sold: total(rows.filter(isProduct), row => row.revenue - row.traded) };
  });
  const monthTable = (list, months) => listTable(list, monthRows(months), ['month', 'monthSold', 'monthBought', 'monthOther', 'monthBalance', 'monthNet'], { sort: 'month' });
  const monthNote = '<p class="v2-note">Saldo is al het geld dat binnenkwam min alles wat eruit ging. Winst op verkopen rekent alleen de inkoop van wat verkocht is.</p>';
  // One column per month around a shared zero line; the value stands on the column.
  const CHARTS = { balance: 'Saldo', net: 'Winst op verkopen' };
  function columns(months, key, label) {
    if (!months.length) return '<p class="v2-note">Nog geen verkopen of aankopen.</p>';
    const values = months.map(month => month[key] || 0);
    const top = Math.max(0, ...values);
    const bottom = Math.min(0, ...values);
    const span = top - bottom || 1;
    const rows = monthRows(months);
    const share = value => `${(Math.abs(value) / span * 100).toFixed(2)}%`;
    return `<div class="v2-columns" role="group" aria-label="${label} per maand" style="--zero:${(top / span * 100).toFixed(2)}%">${months.map(({ month }, index) => {
      const value = values[index];
      const row = rows[index];
      const facts = [['Verkocht', row.sold], ['Ingekocht', -row.bought], ['Kosten en overig', row.other], ['Saldo', row.balance], ['Winst op verkopen', row.net]];
      return `<button type="button" data-do="month" data-value="${month}" aria-label="${esc(`${monthName(month)}: ${label.toLowerCase()} ${fmtMoney(value)}`)}"><span class="plot"><i class="${value < 0 ? 'down' : 'up'}" style="height:${share(value)}"><b>${Math.round(value).toLocaleString('nl-NL').replace('-', '−')}</b></i></span><span class="month">${esc(monthName(month, { month: 'short' }))}${index && !month.endsWith('-01') ? '' : ` ’${month.slice(2, 4)}`}</span><span class="tip"><strong>${esc(monthName(month, { month: 'long', year: 'numeric' }))}</strong>${facts.map(([name, amount]) => `<span>${name}<em>${name === 'Verkocht' ? money(amount) : signed(amount || 0)}</em></span>`).join('')}</span></button>`;
    }).join('')}</div>`;
  }
  const soldIn = result => result.rows.filter(isProduct).reduce((sum, row) => sum + row.revenue - row.traded, 0);
  // Every tab on its own, so a fair can be looked up later.
  function tabTable() {
    const tabs = getState().tabs;
    if (tabs.length < 2) return '';
    return `<section class="v2-block"><header><h2>Per tab</h2></header><table class="v2-table"><thead><tr><th><span>Tab</span></th><th class="num"><span>Transacties</span></th><th class="num"><span>Trades</span></th><th class="num"><span>Verkocht</span></th><th class="num"><span>Ingekocht</span></th><th class="num"><span>Saldo</span></th></tr></thead><tbody>${tabs.map(tab => {
      const result = resultFor('all', tab.id);
      const mark = tab.archived ? '<span class="v2-tag">Archief</span>' : tab === mainTab() ? '<span class="v2-tag">Hoofdtab</span>' : '';
      return `<tr class="link" data-do="tab" data-value="${esc(tab.id)}"><td><button type="button" class="name">${esc(tab.name)}</button> ${mark}</td><td class="num">${tab.transactions.length}</td><td class="num">${(tab.trades || []).length}</td><td class="num">${money(soldIn(result))}</td><td class="num">${money(result.invested)}</td><td class="num">${signed(result.balance)}</td></tr>`;
    }).join('')}</tbody></table></section>`;
  }
  // What the money was spent on, each as a part of the total.
  function spending() {
    const { total, rows } = spendingOverview(transactionsOf(mainTab()?.id), rules());
    if (!rows.length) return '<p class="v2-note">Nog geen uitgaven.</p>';
    const months = [periodRange('last').from.slice(0, 7), today().slice(0, 7)];
    const spent = value => (value ? money(value) : money(null));
    const part = share => (share > 0 && share < 0.005 ? '&lt;1%' : `${Math.round(share * 100)}%`);
    return `<table class="v2-table v2-spending"><thead><tr><th><span>Uitgegeven aan</span></th><th><span>Deel</span></th>${months.map(month => `<th class="num"><span>${esc(monthName(month, { month: 'long' }))}</span></th>`).join('')}<th class="num"><span>Totaal</span></th></tr></thead><tbody>${rows.map(row => `<tr><td>${esc(row.label)}</td><td><span class="v2-share"><i><b style="width:${(row.share * 100).toFixed(1)}%"></b></i><em>${part(row.share)}</em></span></td>${months.map(month => `<td class="num">${spent(row.months[month])}</td>`).join('')}<td class="num">${money(row.total)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2">Totaal</td>${months.map(month => `<td class="num">${spent(rows.reduce((sum, row) => sum + (row.months[month] || 0), 0))}</td>`).join('')}<td class="num">${money(total)}</td></tr></tfoot></table>`;
  }
  const stockLabel = result => (result.stockChange > 0 ? 'Uit voorraad vrijgekomen' : 'In voorraad gestoken');

  function soldCards(period, tab) {
    const { from = '', to = '9' } = periodRange(period);
    const rows = new Map();
    for (const sale of saleCosts(transactionsOf(tab), tradesOf(tab), rules())) {
      if (sale.date < from || sale.date > to) continue;
      const grade = sale.gradingCompany ? formatGrade(sale.gradingCompany, sale.gradingValue) : '';
      const key = `${productKey(sale.name)}|${grade}`;
      if (!rows.has(key)) rows.set(key, { name: sale.name, grade, category: sale.category, quantity: 0, revenue: 0, cost: 0, uncosted: 0, last: '' });
      const row = rows.get(key);
      row.quantity += sale.quantity; row.revenue += sale.amount; row.cost += sale.cost; row.uncosted += sale.uncosted;
      if (sale.date > row.last) row.last = sale.date;
    }
    return [...rows.values()].map(row => ({ ...row, profit: row.revenue - row.cost }));
  }
  function periodBar() {
    const all = getState().tabs;
    const months = [...new Set(transactionsOf(chosenTab()).map(transaction => String(transaction.date).slice(0, 7)))].filter(month => MONTH.test(month)).sort().reverse();
    const tabSelect = all.length > 1 ? `<select class="v2-input" data-pick="tab" aria-label="Tab"><option value="all" ${ui.tab === 'all' ? 'selected' : ''}>Alle open tabs</option>${all.map(tab => `<option value="${esc(tab.id)}" ${chosenTab() === tab.id ? 'selected' : ''}>${esc(tab.name)}${tab.archived ? ' (archief)' : ''}</option>`).join('')}</select>` : '';
    return `${Object.entries(PERIODS).map(([key, label]) => chip(label, 'period', key, ui.period === key)).join('')}<select class="v2-input" data-pick="period" aria-label="Maand"><option value="all">Kies een maand</option>${months.map(month => `<option value="${month}" ${ui.period === month ? 'selected' : ''}>${esc(monthName(month))}</option>`).join('')}</select>${tabSelect}`;
  }
  const searchField = (id, value, label) => `<input class="v2-input v2-search" id="${id}" type="search" placeholder="${label}" title="Sneltoets: /" aria-label="${label}" value="${esc(value)}">`;
  const options = (list, chosen) => list.map(([value, label]) => `<option value="${esc(value)}" ${String(value) === String(chosen) ? 'selected' : ''}>${esc(label)}</option>`).join('');
  const wordsOf = text => text.toLowerCase().split(/\s+/).filter(Boolean);

  // ── screens ────────────────────────────────────────────────────────────
  const screens = {
    // One headline figure, this month, the stock, what waits, and how the months went.
    overview() {
      const { summary, items, orders } = data;
      if (!items.length && !orders.length && !getState().tabs.some(tab => tab.transactions.length)) return head('Overzicht', '') + noStock();
      const month = resultFor('month');
      const all = resultFor('all');
      const count = (list, test) => list.filter(test).length;
      const stage = name => orders.filter(order => stageOf(order) === name);
      const handle = orders.filter(order => order.status === 'review' || order.cancelled && order.status === 'booked');
      const away = data.grading.submissions.filter(submission => ['sent', 'grading', 'graded'].includes(submission.stage));
      const ship = stage('ship');
      const transit = stage('transit');
      const box = (body, action, target, kind = '') => `<button type="button" class="v2-tile ${kind}" data-do="${action}" data-value="${target}">${body}</button>`;
      const tile = (label, value, note, action, target, kind = '') => box(`<span>${label}</span><strong>${value}</strong><small>${note || '&nbsp;'}</small>`, action, target, kind);
      // The explanation is a button of its own, so it stands beside the tile and not in it.
      const explained = (about, html, wide = '') => `<div class="v2-tilebox ${wide}">${html}${info(about)}</div>`;
      const overdue = data.grading.submissions.filter(submission => submission.overdue).length;
      const unbooked = data.grading.submissions.filter(submission => submission.cost && !submission.costBooked).length;
      const worth = list => esc(fmtMoney(list.reduce((sum, order) => sum + order.result.articles, 0)));
      // The daily work is always there, the rest only when there is something to do.
      const waiting = [
        [handle.length, 'Te controleren', handle.length ? 'orders niet herkend' : 'niets', 'orders', 'review', true],
        [ship.length, 'Te verzenden', ship.length ? worth(ship) : 'alles is verzonden', 'orders', 'ship', true],
        [transit.length, 'Onderweg', transit.length ? worth(transit) : 'niets', 'orders', 'transit'],
        [count(items, item => item.advice === 'low'), 'Te goedkoop', 'vraagprijs onder trend', 'stock', 'low'],
        [count(items, item => item.advice === 'high'), 'Te duur', 'vraagprijs boven trend', 'stock', 'high'],
        [count(items, item => item.ageDays >= 90), 'Lang in voorraad', '90 dagen of meer', 'stock', 'd90'],
        ...[
          [count(items, item => item.unitCost === null), 'Zonder inkoop', 'inkoopprijs invullen', 'stock', 'nocost', true],
          [resultFor('all', 'all').unassigned.count, 'Zonder categorie', 'transacties indelen', 'sortFilter', 'open', true],
          [orders.filter(noPostage).length, 'Porto ontbreekt', 'portokosten invullen', 'orders', 'postage', true],
          [overdue, 'Grading te laat', 'later dan verwacht', 'grading', '', true],
          [unbooked, 'Grading boeken', 'kosten nog niet geboekt', 'grading', '', true],
        ].filter(([total]) => total),
      ];
      const problems = [data.mail.error && `Outlook: ${data.mail.error}`, data.prices.error && `Cardmarket-prijzen: ${data.prices.error}`].filter(Boolean);
      const block = (label, body, action = '') => `<section class="v2-block"><header><h2>${label}</h2>${action}</header>${body}</section>`;
      const keys = ['orderId', 'orderDate', 'products', 'articles', 'net'];
      const SHOWN = 6;
      const line = order => `<tr data-open="${esc(order.key)}"><td><button type="button" class="name" data-do="order" data-value="${esc(order.key)}">${order.id ? `#${esc(order.id)}` : 'Zonder nummer'}</button></td><td class="what"><span title="${esc(orderCards(order))}">${esc(orderCards(order))}</span></td><td class="dim">${esc(shortDay(order.shippedAt || order.date))}</td><td class="num">${noPostage(order) ? '<span class="v2-tag warn" title="Portokosten niet ingevuld: klik op de order">porto?</span> ' : ''}${money(order.result.articles)}</td><td class="num">${stageOf(order) === 'ship' ? button('Verzonden', 'order-shipped', 'small', order.key) : ''}</td></tr>`;
      const group = (label, list, name, action = '') => `<tbody><tr class="group"><td colspan="3">${label} <span class="dim">${list.length ? `${list.length}, ${worth(list)}` : 'niets'}</span></td><td colspan="2" class="num">${action}</td></tr>${list.slice(0, SHOWN).map(line).join('')}${list.length > SHOWN ? `<tr><td colspan="5">${button(`Nog ${list.length - SHOWN} bekijken`, 'todo', 'small quiet', `orders:${name}`)}</td></tr>` : ''}</tbody>`;
      const now = monthName(today().slice(0, 7), { month: 'long' });
      const last = periodRange('last');
      const lastName = monthName(last.from.slice(0, 7), { month: 'long' });
      const previous = resultFor('last');
      const than = (value, before, options) => `${change(value, before, options)} <span class="than">${lastName}: ${esc(fmtMoney(before || 0))}</span>`;
      const earlier = resultFor({ to: last.to }).balance;
      // The stock at the end of last month, once the app has been keeping it that long.
      const then = (data.history || []).filter(point => point.date >= last.from && point.date <= last.to).at(-1);
      const since = (key, options) => (then ? `<small>${change(summary[key], then[key], options)} <span class="than">sinds ${esc(shortDay(then.date))}</span></small>` : '');
      const both = items.filter(item => item.value !== null && item.price > 0);
      const asked = both.reduce((sum, item) => sum + item.price * item.quantity, 0);
      const gap = both.reduce((sum, item) => sum + item.value * item.quantity, 0) - asked;
      const spent = items.filter(item => item.value !== null && item.unitCost !== null).reduce((sum, item) => sum + item.unitCost * item.quantity, 0);
      const versus = (amount, base) => `<span class="v2-delta ${amount < 0 ? 'neg' : amount > 0 ? 'pos' : ''}">${esc(fmtMoney(Math.abs(amount)))} ${amount < 0 ? 'lager' : 'hoger'}${base ? ` (${percent(amount / base * 100)})` : ''}</span>`;
      const months = all.months.slice(-12);
      return `${head('Overzicht', data.prices.date ? `Trendprijzen van ${esc(fmtDate(data.prices.date))}` : 'Er zijn nog geen trendprijzen opgehaald', button('Mail nu ophalen', 'sync') + button('Transactie invoeren', 'new-transaction', 'primary'))}
        ${problems.map(problem => `<p class="v2-error">${esc(problem)}</p>`).join('')}
        <div class="v2-tiles main">
          ${explained('saldo', tile(`Saldo totaal${openTabs().length > 1 ? ` ${esc(mainTab().name)}` : ''}`, signed(all.balance), `${change(all.balance, earlier)} <span class="than">sinds eind ${lastName}</span>`, 'month', 'all', 'hero'))}
          ${explained('compare', tile(`Saldo ${now}`, signed(month.balance), than(month.balance, previous.balance), 'month', 'month'))}
          ${explained('net', tile(`Winst op verkopen ${now}`, signed(month.net), than(month.net, previous.net), 'month', 'month'))}
          ${explained('sold', tile(`Verkocht ${now}`, money(soldIn(month)), than(soldIn(month), soldIn(previous)), 'month', 'month'))}
          ${explained('bought', tile(`Ingekocht ${now}`, money(boughtIn(month)), than(boughtIn(month), boughtIn(previous), { plain: true }), 'month', 'month'))}
        </div>
        <div class="v2-tiles">
          ${tile('Voorraad', plural(summary.count, 'stuk', 'stuks'), `${plural(items.length, 'product', 'producten')}</small>${since('count', { plain: true, format: String })}<small>`, 'todo', 'stock:all')}
          ${explained('stockCost', tile('Ingekocht voor', money(summary.cost), `${spent ? `trend ${versus(summary.unrealized, spent)}` : ''}${summary.uncosted ? ` · ${summary.uncosted} onbekend` : ''}</small>${since('cost', { plain: true })}<small>`, 'todo', 'stock:all'))}
          ${explained('asking', box(`<span class="pair"><span>Te koop voor<strong>${money(summary.asking)}</strong>${since('asking')}</span><span>Waard volgens trend<strong>${money(summary.value)}</strong>${since('value')}</span></span><small>${Math.abs(gap) >= 0.01 ? `Trend ligt ${versus(gap, asked)} dan je vraagprijzen` : both.length ? 'Trend is gelijk aan je vraagprijzen' : 'Nog niets om te vergelijken'}</small>`, 'todo', 'stock:all'), 'wide')}
          ${tile('Bij de grader', plural(away.reduce((total, submission) => total + submission.pieces, 0), 'kaart', 'kaarten'), plural(away.length, 'inzending', 'inzendingen'), 'go', 'grading')}
        </div>
        <div class="v2-waiting"><h2>Wacht op jou</h2>${waiting.map(([total, label, note, target, filter, urgent]) => `<button type="button" class="v2-chip ${total ? urgent ? 'urgent' : '' : 'done'}" data-do="todo" data-value="${target}:${filter}" title="${esc(note)}">${label} <b>${total}</b></button>`).join('')}</div>
        <div class="v2-split even"><div>
          ${handle.length ? block('Te controleren', orderTable('te-controleren', handle, keys)) : ''}
          ${block('Bestellingen', `<table class="v2-table v2-mini">${group('Te verzenden', ship, 'ship', ship.length > 1 ? button('Alles verzonden', 'orders-shipped', 'small') : '')}${group('Onderweg', transit, 'transit')}</table>`)}
        </div><div>
          ${block(`Per maand ${info(ui.chart === 'net' ? 'net' : 'saldo')}`, columns(months, ui.chart, CHARTS[ui.chart]), `<div class="v2-actions">${Object.entries(CHARTS).map(([key, label]) => chip(label, 'chart', key, ui.chart === key)).join('')}${button('Als tabel', 'month', 'small', 'all')}</div>`)}
          ${block(`Kosten ${info('spending')}`, spending())}
        </div></div>`;
    },

    grading: () => grading.screen(),

    // Every sold card with what it had cost, trades and grading included.
    cards() {
      const words = wordsOf(ui.cardSearch);
      const all = soldCards(ui.period, chosenTab());
      const rows = all.filter(row => words.every(word => `${row.name} ${row.grade}`.toLowerCase().includes(word)));
      const loss = rows.filter(row => row.profit < 0);
      const unknown = rows.filter(row => row.uncosted);
      return `${head('Per kaart', '', rows.length ? exportButton('verkochte-kaarten') : '')}
        <div class="v2-actions">${searchField('v2CardSearch', ui.cardSearch, 'Zoek een verkochte kaart')}${periodBar()}</div>
        ${figures([[`Ingekocht in deze periode ${info('bought')}`, money(resultFor(ui.period, chosenTab()).invested)], ['Met verlies verkocht', loss.length, loss.length ? signed(loss.reduce((sum, row) => sum + row.profit, 0)) : ''], ['Inkoop onbekend', unknown.length, unknown.length ? `${esc(fmtMoney(unknown.reduce((sum, row) => sum + row.revenue, 0)))} omzet` : '']])}
        ${rows.length ? listTable('verkochte-kaarten', rows, ['soldCard', 'soldGrade', 'soldLast', 'soldQty', 'revenue', 'soldCost', 'soldProfit', 'margin'], { sort: 'soldProfit' }) : empty(words.length ? 'Niets gevonden' : 'Niets verkocht in deze periode', words.length ? 'Pas je zoekopdracht aan.' : 'Kies hierboven een andere periode.')}`;
    },

    // One table for the whole stock: purchase prices are typed in the table, and
    // price advice and age are filters on it.
    stock() {
      if (!data.items.length) return head('Voorraad', '', button('Product toevoegen', 'add-item', 'primary')) + noStock();
      const { settings } = data;
      const words = wordsOf(ui.search);
      const tests = {
        all: ['Alles', () => true],
        nocost: ['Zonder inkoop', item => item.unitCost === null],
        noprice: ['Zonder trend', item => item.value === null],
        low: ['Te goedkoop', item => item.advice === 'low', `Mint en Near Mint, minstens ${settings.lowPercent}% onder trend en ${fmtMoney(settings.adviceMinimum)} verschil`],
        high: ['Te duur', item => item.advice === 'high', `Minstens ${settings.highPercent}% boven trend en ${fmtMoney(settings.adviceMinimum)} verschil`],
        ...Object.fromEntries([30, 60, 90].map(days => [`d${days}`, [`${days}+ dagen`, item => item.ageDays >= days, 'Geteld vanaf je oudste openstaande aankoop, anders vanaf de eerste import']])),
      };
      const kindKey = item => { const kind = kindOf(item); return kind.category === 'sealed' ? `sealed:${kind.sealedType}` : kind.category; };
      const found = data.items.filter(item => {
        const haystack = `${item.name} ${attributes(item)} ${item.comment}`.toLowerCase();
        return words.every(word => haystack.includes(word))
          && (ui.kind === 'all' || kindKey(item) === ui.kind || kindOf(item).category === ui.kind)
          && (ui.set === 'all' || item.setName === ui.set)
          && (ui.language === 'all' || itemLanguage(item) === ui.language);
      });
      const items = found.filter(tests[ui.filter][1]);
      costing.list = items;
      const counted = (read, label = value => value) => {
        const totals = new Map();
        for (const item of data.items) if (read(item)) totals.set(read(item), (totals.get(read(item)) || 0) + 1);
        return [...totals].map(([value, total]) => [value, `${label(value)} (${total})`]).sort((a, b) => a[1].localeCompare(b[1], 'nl'));
      };
      const kinds = counted(kindKey, value => (value.startsWith('sealed:') ? `Sealed: ${SEALED_LABELS[value.slice(7)]}` : CATEGORY_LABELS[value]));
      if (kinds.filter(([value]) => value.startsWith('sealed:')).length > 1) kinds.push(['sealed', 'Alle sealed']);
      const pick = (key, label, list) => (list.length > 1 || ui[key] !== 'all' ? `<select class="v2-input" data-pick="${key}" aria-label="${label}">${options([['all', label], ...list], ui[key])}</select>` : '');
      const mode = [['each', 'Zelfde bedrag per stuk'], ['total', 'Totaalbedrag verdelen'], ['trend', 'Percentage van trend'], ['asking', 'Percentage van vraagprijs']];
      const filtered = words.length || ['filter', 'kind', 'set', 'language'].some(key => ui[key] !== 'all');
      return `${head('Voorraad', `Laatste import ${esc(when(Object.values(data.imports).sort().at(-1)))}`, `${costing.undo?.length ? button('Invullen terugdraaien', 'cost-undo') : ''}${items.length ? exportButton('voorraad') : ''}${button('Product toevoegen', 'add-item', 'primary')}`)}
        <div class="v2-actions">${searchField('v2Search', ui.search, 'Zoek op naam, set, taal of staat')}${pick('kind', 'Alle soorten', kinds)}${pick('set', 'Alle sets', counted(item => item.setName))}${pick('language', 'Alle talen', counted(itemLanguage, languageLabel))}
          ${Object.entries(tests).map(([key, [label, test]]) => chip(`${label} <span class="n">${found.filter(test).length}</span>`, 'filter', key, ui.filter === key)).join('')}${filtered ? button('Wis filters', 'clear-stock', 'quiet') : ''}</div>
        ${tests[ui.filter][2] ? `<p class="v2-note">${esc(tests[ui.filter][2])}.</p>` : ''}
        ${items.length ? listTable('voorraad', items, STOCK_KEYS, { sort: 'value', attrs: () => 'class="pickable"', also: ['kind', 'extra', 'cost', 'comment', 'since', 'link'] }) : empty('Niets gevonden', 'Pas je zoekopdracht of filters aan.')}
        <form class="v2-assign v2-costbar" data-form="costs" hidden>
          <strong id="v2CostPicked"></strong>
          <select class="v2-input" name="mode" aria-label="Manier van invullen">${options(mode, ui.costMode)}</select>
          <span class="v2-unit"><input class="v2-input" name="amount" value="${esc(ui.costAmount)}" inputmode="decimal" autocomplete="off" aria-label="Bedrag of percentage"><span id="v2CostUnit"></span></span>
          <label class="v2-inline">Gekocht op <input class="v2-input" type="date" name="date" value="${esc(ui.costDate)}"></label>
          <button class="v2-btn primary">Inkoop invullen</button>${button('Selectie wissen', 'clear-picks', 'quiet')}
          <span class="v2-note" id="v2CostPreview" aria-live="polite"></span></form>`;
    },

    orders() {
      const within = filter => data.orders.filter(order => filter === 'all' || (filter === 'postage' ? noPostage(order) : filter in STAGE ? stageOf(order) === filter : order.status === filter));
      // Opens on what needs doing first, and then stays where the user is.
      ui.orders ||= ['review', 'ship'].find(filter => within(filter).length) || 'all';
      const words = wordsOf(ui.orderSearch);
      const orders = within(ui.orders).filter(order => words.every(word => `${order.id} ${order.buyer} ${orderCards(order)}`.toLowerCase().includes(word)));
      const { mail } = data;
      const { from, to } = periodRange('month');
      const month = data.orders.filter(order => order.status === 'booked' && (order.soldAt || order.date) >= from && (order.soldAt || order.date) <= to);
      const total = (list, read) => list.reduce((sum, order) => sum + (read(order.result) || 0), 0);
      const unknown = month.filter(order => order.result.net === null).length;
      const sub = mail.connected && mail.folderId ? `Map “${esc(mail.folderName)}”, laatst gekeken ${esc(when(mail.lastSync))}` : 'Outlook is nog niet gekoppeld';
      return `${head('Orders', sub, `${orders.length ? exportButton('orders') : ''}${button('Mail toevoegen', 'add-order')}${mail.connected && mail.folderId ? button('Nu ophalen', 'sync', 'primary') : button('Outlook koppelen', 'go', 'primary', 'connections')}`)}
        ${mail.error ? `<p class="v2-error">${esc(mail.error)}</p>` : ''}
        ${figures([['Verkocht deze maand', plural(month.length, 'order', 'orders'), esc(fmtMoney(total(month, result => result.articles)))], [`Netto ${info('orderNet')}`, signed(total(month, result => result.net)), unknown ? `${unknown} zonder inkoop` : ''], [`Verzending min porto ${info('surplus')}`, signed(total(month, result => result.surplus))], [`Commissie ${info('commission')}`, money(-total(month, result => result.commission))], [`Nog niet meegeteld ${info('counted')}`, money(total(data.orders.filter(order => order.status === 'open'), result => result.articles))]])}
        <div class="v2-actions">${searchField('v2OrderSearch', ui.orderSearch, 'Zoek op nummer, kaart of koper')}${[['review', 'Te controleren'], ...Object.entries(STAGE).map(([stage, [label]]) => [stage, label]), ['postage', 'Porto ontbreekt'], ['ignored', 'Genegeerd'], ['all', 'Alles']].map(([key, label]) => chip(`${label} <span class="n">${within(key).length}</span>`, 'orders', key, ui.orders === key)).join('')}${ui.orders === 'ship' && orders.length > 1 && !words.length ? button(`Alle ${orders.length} verzonden`, 'orders-shipped', 'primary') : ''}</div>
        ${orders.length ? orderTable('orders', orders) : empty(words.length ? 'Niets gevonden' : ui.orders === 'review' ? 'Niets te controleren' : 'Geen orders', words.length ? 'Pas je zoekopdracht aan.' : ui.orders === 'review' ? 'Orders die niet volledig herkend worden, komen hier te staan.' : 'Er zijn geen orders met deze status.')}`;
    },

    result() {
      const result = resultFor(ui.period, chosenTab());
      const { shipping, unassigned } = result;
      const uncosted = result.rows.reduce((total, row) => total + row.uncostedRevenue, 0);
      const line = row => `<tr><td>${CATEGORY_LABELS[row.category]}</td><td class="num">${isProduct(row) ? row.sold : ''}</td><td class="num">${money(row.revenue)}</td><td class="num">${costs(row.cost)}</td><td class="num">${signed(row.result)}</td><td class="num">${row.revenue > 0 && isProduct(row) ? signedPercent(row.result / row.revenue * 100) : ''}</td><td class="num">${row.stock ? money(row.purchases) : ''}</td></tr>`;
      const used = result.rows.filter(row => row.entries);
      listings.categorieen = { head: ['Categorie', 'Aantal verkocht', 'Opbrengst', 'Inkoop of kosten', 'Resultaat', 'Ingekocht'], rows: used.map(row => [CATEGORY_LABELS[row.category], isProduct(row) ? row.sold : null, row.revenue, row.cost, row.result, row.stock ? row.purchases : null]) };
      const block = (label, body, action = '') => `<section class="v2-block"><header><h2>${label}</h2>${action}</header>${body}</section>`;
      const small = rows => `<table class="v2-table"><tbody>${rows.map(([label, value]) => `<tr><td>${label}</td><td class="num">${value}</td></tr>`).join('')}</tbody></table>`;
      const perOrder = data?.packaging;
      const packaging = !perOrder ? '' : perOrder.perOrder !== null ? `Verpakking kost gemiddeld ${esc(fmtMoney(perOrder.perOrder))} per order (${esc(fmtMoney(perOrder.spent))} over ${perOrder.orders} orders).`
        : perOrder.unnumbered && !perOrder.spent ? 'Verpakking per order wordt berekend zodra je orders via de mail binnenkomen en je nieuw verpakkingsmateriaal boekt; tot dan geldt het bedrag bij Instellingen.'
          : perOrder.spent ? `Nog ${plural(Math.max(1, 10 - perOrder.orders), 'order', 'orders')} en dan wordt de verpakking per order automatisch berekend.` : 'Vink bij een inkoop “Verpakkingsmateriaal” aan om verpakking per order te berekenen.';
      const period = PERIODS[ui.period] || monthName(ui.period);
      return `${head('Resultaat', '')}
        <div class="v2-actions">${periodBar()}</div>
        ${unassigned.count ? `<p class="v2-alert"><span>${plural(unassigned.count, 'transactie telt', 'transacties tellen')} nog niet mee omdat de categorie onbekend is (${esc(fmtMoney(unassigned.sold))} verkocht, ${esc(fmtMoney(unassigned.bought))} gekocht).</span>${button('Nu indelen', 'todo', 'small', 'sortFilter:open')}</p>` : ''}
        ${figures([[`Saldo ${info('saldo')}`, signed(result.balance)], [`Winst op verkopen ${info('net')}`, signed(result.net)], ['Omzet uit producten', money(result.revenue), uncosted ? `${esc(fmtMoney(uncosted))} zonder bekende inkoop` : ''], [`Ingekocht voor voorraad ${info('bought')}`, money(result.invested)]])}
        <div class="v2-split even"><div>
          ${block(`Per categorie, ${esc(period.toLowerCase())}`, `<div class="v2-table-wrap"><table class="v2-table"><thead><tr>${['Categorie', 'Verkocht', 'Opbrengst', 'Inkoop/kosten', 'Resultaat', `Marge ${info('margin')}`, 'Ingekocht'].map((label, index) => `<th class="${index ? 'num' : ''}"><span>${label}</span></th>`).join('')}</tr></thead><tbody>${used.map(line).join('')}</tbody><tfoot><tr><td colspan="4">Winst op verkopen</td><td class="num">${signed(result.net)}</td><td></td><td></td></tr><tr><td colspan="4">${stockLabel(result)} ${info('stockChange')}</td><td class="num">${signed(result.stockChange)}</td><td></td><td></td></tr><tr><td colspan="4">Saldo</td><td class="num">${signed(result.balance)}</td><td></td><td></td></tr></tfoot></table></div>`, exportButton('categorieen'))}
          ${result.sealedTypes.length ? block('Sealed per soort', small(result.sealedTypes.map(type => [`${SEALED_LABELS[type.type]} <span class="dim">${type.sold}x</span>`, signed(type.result)]))) : ''}
          ${shipping.orders ? block('Uit je Cardmarket-orders', small([[`Verzending betaald door kopers <span class="dim">${shipping.orders} orders</span>`, money(shipping.income)], ['Werkelijke porto', money(-shipping.postage)], [`Overschot ${info('surplus')}`, signed(shipping.income - shipping.postage)], [`Commissie ${info('commission')}`, signed(-shipping.commission)]]) + (packaging ? `<p class="v2-note">${packaging}</p>` : '')) : ''}
        </div><div>
          ${block('Per maand', monthTable('maanden', resultFor('all', chosenTab()).months) + monthNote, exportButton('maanden'))}
          ${tabTable()}
          <section class="v2-block"><header><h2>Saldo en winst op verkopen ${info('saldo')}</h2></header><p class="v2-legend"><span><i class="in"></i><i class="out"></i>Saldo</span><span><i></i>Winst op verkopen</span></p><div class="v2-chart"><canvas id="v2Months" role="img" aria-label="Saldo en winst op verkopen per maand"></canvas></div></section>
        </div></div>`;
    },

    sort() {
      const rows = productOverview(transactionsOf('all'), data?.items || [], rules());
      const open = rows.filter(row => !row.category);
      const shown = ui.sortFilter === 'open' ? open : ui.sortFilter === 'all' ? rows : rows.filter(row => row.category === ui.sortFilter);
      const words = ui.sortSearch.toLowerCase().split(/\s+/).filter(Boolean);
      const list = shown.filter(row => words.every(word => row.key.includes(word))).sort((a, b) => b.bought + b.sold - a.bought - a.sold || a.name.localeCompare(b.name));
      const visible = list.slice(0, ui.limit);
      sorting.list = list;
      const count = category => rows.filter(row => row.category === category).length;
      const assign = (category, type, label) => `<button type="button" class="v2-chip" data-do="assign" data-value="${category}:${type}">${label}</button>`;
      return `${head('Indelen', 'De gekozen soort geldt voor alle transacties en voorraad met dezelfde naam')}
        <div class="v2-actions">${searchField('v2SortSearch', ui.sortSearch, 'Zoek op naam')}${chip(`Nog in te delen <span class="n">${open.length}</span>`, 'sortFilter', 'open', ui.sortFilter === 'open')}${['sealed', 'singles', 'slabs', 'bulk', 'packaging', 'grading', 'shipping', 'other'].filter(count).map(category => chip(`${CATEGORY_LABELS[category]} <span class="n">${count(category)}</span>`, 'sortFilter', category, ui.sortFilter === category)).join('')}${chip('Alles', 'sortFilter', 'all', ui.sortFilter === 'all')}</div>
        <div class="v2-assign"><div><strong id="v2Picked">${picked.size ? `${picked.size} gekozen` : 'Vink producten aan'}</strong><span class="dim">en klik op de soort</span></div>
          <div><span class="group">Sealed</span>${Object.entries(SEALED_LABELS).map(([type, label]) => assign('sealed', type, label)).join('')}</div>
          <div><span class="group">Overig</span>${['singles', 'slabs', 'bulk', 'packaging', 'grading', 'shipping', 'other'].map(category => assign(category, '', CATEGORY_LABELS[category])).join('')}${assign('', '', 'Automatisch')}</div></div>
        ${list.length ? `<div class="v2-table-wrap"><table class="v2-table"><thead><tr><th class="pick"><span><input type="checkbox" id="v2PickAll" aria-label="Alles in deze lijst kiezen" ${list.every(row => picked.has(row.key)) ? 'checked' : ''}></span></th><th><span>Product</span></th><th><span>Soort</span></th><th class="num"><span>Transacties</span></th><th class="num"><span>Gekocht</span></th><th class="num"><span>Verkocht</span></th><th class="num"><span>Op voorraad</span></th></tr></thead><tbody>${visible.map(row => `<tr class="pickable"><td class="pick"><input type="checkbox" data-product-key="${esc(row.key)}" aria-label="${esc(row.name)}" ${picked.has(row.key) ? 'checked' : ''}></td><td>${esc(row.name)}</td><td><span class="v2-tag ${row.category ? '' : 'warn'}">${row.category === 'sealed' ? 'Sealed: ' : ''}${kindLabel(row)}</span>${row.source === 'rule' ? ' <span class="dim">zelf gekozen</span>' : ''}</td><td class="num">${row.entries || ''}</td><td class="num">${row.bought ? money(row.bought) : ''}</td><td class="num">${row.sold ? money(row.sold) : ''}</td><td class="num">${row.stock || ''}</td></tr>`).join('')}</tbody></table></div>${list.length > ui.limit ? `<button type="button" class="v2-btn v2-more" data-do="more">Meer tonen (${list.length - ui.limit})</button>` : ''}`
    : empty(ui.sortFilter === 'open' && !ui.sortSearch ? 'Alles is ingedeeld' : 'Niets gevonden', ui.sortFilter === 'open' && !ui.sortSearch ? 'Nieuwe producten die niet vanzelf herkend worden, komen hier te staan.' : 'Pas je zoekopdracht of filter aan.')}`;
    },

    connections() {
      const { mail, settings, prices } = data;
      const imports = Object.entries(data.imports);
      let outlook;
      if (mail.login) {
        outlook = `<div class="stack"><p>Open <a href="${esc(mail.login.url)}" target="_blank" rel="noopener">${esc(mail.login.url)}</a> en vul deze code in:</p><p class="v2-code">${esc(mail.login.userCode)}</p><p class="v2-note">Dit scherm gaat vanzelf verder als je klaar bent. De app krijgt alleen leesrechten.</p></div>`;
      } else if (!mail.connected) {
        outlook = `<form data-form="mail-connect" class="stack"><ol class="v2-steps"><li>Open <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noopener">Microsoft Entra, App registrations</a> en kies New registration. Vraagt Microsoft om een directory, maak dan eerst een gratis <a href="https://azure.microsoft.com/free" target="_blank" rel="noopener">Azure-account</a>.</li><li>Kies bij Supported account types “Personal accounts only” en klik op Register.</li><li>Zet bij Authentication “Allow public client flows” op Yes en sla op.</li><li>Kopieer bij Overview de Application (client) ID hierheen.</li></ol>${field('Client-id', input('clientId', mail.clientId, 'required placeholder="00000000-0000-0000-0000-000000000000" autocomplete="off"'))}<div><button class="v2-btn primary">Koppelen</button></div></form>`;
      } else {
        outlook = `<form data-form="mail-folder" class="stack"><div class="v2-fields">${field('Map met orders', `<select class="v2-input" name="folderId" id="v2Folders" required>${mail.folderId ? `<option value="${esc(mail.folderId)}">${esc(mail.folderName)}</option>` : '<option value="">Mappen laden…</option>'}</select>`)}${field('Verwerken vanaf', input('since', mail.since || new Date().toLocaleDateString('sv-SE'), 'type="date" required'), 'Kies een dag na je laatste zelf ingevoerde verkoop. Orders worden alleen overgeslagen als hun ordernummer al in je transacties staat.')}</div><div class="v2-actions"><button class="v2-btn primary">Opslaan en ophalen</button>${button('Ontkoppelen', 'mail-off', 'danger')}</div></form>`;
      }
      return `${head('Instellingen', 'Koppelingen, kosten en back-up', button('Importeren en back-up', 'backup'))}
        <div class="v2-grid halves">
          <section class="v2-panel"><h2>Cardmarket-voorraad via Firefox</h2><div class="stack" style="display:grid;gap:14px"><p class="v2-note">Vul dit adres en deze sleutel in bij de add-on. Open daarna op Cardmarket je eigen aanbiedingen en klik op “Hele voorraad importeren”.</p>
            <div class="v2-fields">${field('Adres', input('address', location.origin, 'readonly'))}${field('Koppelsleutel', input('importKey', data.importKey, 'readonly'))}</div>
            <div class="v2-actions">${button('Sleutel kopiëren', 'copy-key')}${button('Nieuwe sleutel', 'new-key')}</div>
            <p class="dim">${imports.length ? imports.map(([category, at]) => `${esc(category)}: ${esc(when(at))}`).join(' · ') : 'Nog geen volledige import gedaan.'}</p></div></section>
          <section class="v2-panel"><h2>Orders uit Outlook</h2>${mail.error ? `<p class="v2-error" style="margin-bottom:12px">${esc(mail.error)}</p>` : ''}${outlook}</section>
          <section class="v2-panel"><h2>Trendprijzen</h2><p class="v2-note" style="margin-bottom:12px">${prices.date ? `Prijzen van ${esc(fmtDate(prices.date))} voor ${prices.products.toLocaleString('nl-NL')} producten. Cardmarket vernieuwt ze één keer per dag; dat gaat automatisch.` : 'Nog niet opgehaald.'}</p>${prices.error ? `<p class="v2-error" style="margin-bottom:12px">${esc(prices.error)}</p>` : ''}${button('Nu controleren', 'prices')}</section>
          <section class="v2-panel"><h2>Kosten en advies</h2><form data-form="settings" class="stack" style="display:grid;gap:14px"><div class="v2-fields">
            ${field('Commissie (%)', euro('commissionPercent', settings.commissionPercent, 'required'), 'Als de mail geen commissie noemt')}${field('Vast bedrag verpakking (€)', euro('packagingCost', settings.packagingCost, 'required'), 'Per order, zolang er nog geen gemiddelde is')}
            ${field('Te goedkoop vanaf (%)', euro('lowPercent', settings.lowPercent, 'required'), 'Onder trend')}${field('Te duur vanaf (%)', euro('highPercent', settings.highPercent, 'required'), 'Boven trend')}${field('Kleinste verschil (€)', euro('adviceMinimum', settings.adviceMinimum, 'required'), 'Minder verschil geeft geen advies')}
            ${field('Verkocht bij aankomst boven (€)', euro('payOnArrivalAbove', settings.payOnArrivalAbove, 'required'), 'Kaartwaarde; tot en met dit bedrag telt een order mee zodra je hem verzendt')}
            ${field('Hoofdtab', `<select class="v2-input" name="bookTabId">${tabs().map((tab, index) => `<option value="${esc(tab.id)}" ${tab.id === settings.bookTabId || (!tabs().some(other => other.id === settings.bookTabId) && index === 0) ? 'selected' : ''}>${esc(tab.name)}</option>`).join('')}</select>`, 'Hier komen je orders in; Overzicht en Resultaat tellen standaard deze tab')}</div>
            <label class="v2-check"><input type="checkbox" name="packagingAuto" ${settings.packagingAuto ? 'checked' : ''}> Verpakking per order automatisch berekenen uit mijn inkopen</label>
            <label class="v2-check"><input type="checkbox" name="bookSurplus" ${settings.bookSurplus ? 'checked' : ''}> Overschot (verzending min porto) en commissie als aparte transacties meeboeken</label>
            <div><button class="v2-btn primary">Opslaan</button></div></form></section>
        </div>`;
    },
  };

  // ── charts ─────────────────────────────────────────────────────────────
  function lineChart(canvas, points, lines) {
    if (!window.Chart) return null;
    return new Chart(canvas, {
      type: 'line',
      data: {
        labels: points.map(([day]) => new Date(`${day}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' })),
        datasets: lines.map(([label, index, color, dash]) => ({ label, data: points.map(point => point[index]), borderColor: color, backgroundColor: color, borderWidth: 2, borderDash: dash, pointRadius: points.length > 40 ? 0 : 2, tension: 0.2 })),
      },
      options: chartOptions(lines.length > 1),
    });
  }

  function bars(canvas, labels, ranges, amounts, fill, second) {
    const options = chartOptions(false);
    options.plugins.tooltip.callbacks.label = context => (context.datasetIndex ? `Winst op verkopen: ${fmtMoney(second[context.dataIndex])}` : `Saldo: ${fmtMoney(amounts[context.dataIndex])}`);
    Object.assign(options.scales.x.ticks, { autoSkip: false, maxRotation: 0 });
    Object.assign(options.scales.y, { grace: '8%', beginAtZero: true, suggestedMin: undefined, suggestedMax: undefined });
    options.layout = { padding: { top: 18 } };
    const values = { id: 'values', afterDatasetsDraw(target) {
      const { ctx, chartArea } = target;
      ctx.save();
      Object.assign(ctx, { font: '600 12px Inter, sans-serif', fillStyle: colors.text, textAlign: 'center', textBaseline: 'bottom' });
      target.getDatasetMeta(0).data.forEach((bar, index) => {
        if (amounts[index]) ctx.fillText(Math.max(...amounts.map(Math.abs)) < 100 ? fmtMoney(amounts[index]) : fmtMoney(Math.round(amounts[index])).replace(/,00$/, ''), bar.x, Math.max(chartArea.top, Math.min(bar.y, bar.base) - 4));
      });
      ctx.restore();
    } };
    return new Chart(canvas, { type: 'bar', plugins: [values], data: { labels, datasets: [{ data: ranges, backgroundColor: fill, borderRadius: 4, borderSkipped: false, maxBarThickness: 72 }, ...(second ? [{ data: second, backgroundColor: colors.tick, borderRadius: 4, maxBarThickness: 72 }] : [])] }, options });
  }

  const sorting = { list: [] };

  // ── purchase prices ────────────────────────────────────────────────────
  // Only what is ticked and in the current list counts, so nothing changes unseen.
  const costPicks = () => costing.list.filter(item => costing.picked.has(item.id)).map(item => data.items.find(now => now.id === item.id)).filter(Boolean);
  const pieces = items => items.reduce((total, item) => total + item.quantity, 0);
  function costPlan() {
    const items = costPicks();
    const amount = readAmount(ui.costAmount);
    const rows = amount === null || Number.isNaN(amount) ? [] : spreadCosts(items, { mode: ui.costMode, amount });
    return { items, amount, rows };
  }
  function drawCostBar() {
    const holder = document.getElementById('v2CostPreview');
    if (!holder) return;
    const { items, amount, rows } = costPlan();
    const share = ui.costMode === 'trend' || ui.costMode === 'asking';
    document.getElementById('v2CostUnit').textContent = share ? '%' : '€';
    document.getElementById('v2CostPicked').textContent = items.length ? `${plural(items.length, 'kaart', 'kaarten')} gekozen` : 'Geen kaarten gekozen';
    const bar = holder.closest('form');
    bar.hidden = !items.length;
    if (!items.length) { const all = document.getElementById('v2CostAll'); if (all) Object.assign(all, { checked: false, indeterminate: false }); return; }
    const all = document.getElementById('v2CostAll');
    if (all) { all.checked = items.length > 0 && items.length === costing.list.length; all.indeterminate = items.length > 0 && items.length < costing.list.length; }
    const byId = new Map(items.map(item => [item.id, item]));
    const sum = rows.reduce((total, row) => total + row.cost * byId.get(row.id).quantity, 0);
    const replaced = rows.filter(row => byId.get(row.id).unitCost !== null).length;
    holder.textContent = amount === null ? `${plural(pieces(items), 'stuk', 'stuks')}. ${ui.costMode === 'total' ? 'Vul in wat je voor alles samen betaalde; duurdere kaarten krijgen een groter deel.' : share ? 'Vul een percentage in.' : 'Vul een bedrag per stuk in.'}`
        : Number.isNaN(amount) ? 'Dit is geen geldig getal.'
          : [`${plural(pieces(items), 'stuk', 'stuks')}, samen ${fmtMoney(sum)} aan inkoop.`, replaced && `${plural(replaced, 'bekende prijs wordt', 'bekende prijzen worden')} vervangen.`, rows.length < items.length && `${plural(items.length - rows.length, 'kaart', 'kaarten')} zonder ${ui.costMode === 'trend' ? 'trendprijs' : 'vraagprijs'} blijven leeg.`].filter(Boolean).join(' ');
  }

  // Saves one typed price without redrawing, so you can keep typing.
  function saveCost(field) {
    const item = data.items.find(candidate => candidate.id === field.dataset.cost);
    const cost = readAmount(field.value);
    field.toggleAttribute('aria-invalid', Number.isNaN(cost));
    if (!item || Number.isNaN(cost)) { if (item) notify('Vul een bedrag in, bijvoorbeeld 3,50.'); return; }
    if (cost !== null) field.value = asText(cost);
    if (cost === item.cost) return;
    costing.queue = costing.queue.then(async () => {
      try {
        accept(await call('PATCH', 'items', { items: [{ id: item.id, cost }] }));
        // The table was redrawn in the meantime, with the old price.
        if (!field.isConnected) { render(); return; }
        field.classList.add('saved');
        // A price typed by hand afterwards is not part of the undo.
        costing.undo &&= costing.undo.filter(row => row.id !== item.id);
        showCost(field, item.id);
        drawCostBar();
      } catch (error) {
        field.classList.remove('saved');
        field.setAttribute('aria-invalid', 'true');
        notify(`${item.name} is niet opgeslagen. ${error.message}`);
      }
    });
  }
  // The figures that follow from the typed price, in its row and in the totals.
  function showCost(field, id) {
    const now = data.items.find(item => item.id === id);
    const table = field.closest('table');
    if (!now || !table) return;
    STOCK_KEYS.forEach((key, index) => { if (key === 'profit' || key === 'tied') field.closest('tr').cells[index].innerHTML = COLUMNS[key].html(now); });
    const fresh = new Map(data.items.map(item => [item.id, item]));
    costing.list = costing.list.map(item => fresh.get(item.id) || item);
    if (listings.voorraad) listings.voorraad.rows = listings.voorraad.rows.map(item => fresh.get(item.id) || item);
    if (table.tFoot) table.tFoot.rows[0].innerHTML = footCells(costing.list, STOCK_KEYS);
  }

  // Settings that were changed but not saved yet, kept when the page redraws.
  const edited = new Map();
  const typing = () => root.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
  const SEARCHES = { v2Search: 'search', v2SortSearch: 'sortSearch', v2CardSearch: 'cardSearch', v2OrderSearch: 'orderSearch' };
  function render() {
    chart?.destroy();
    chart = null;
    listings = {};
    if (!V2_VIEWS.includes(view) || root.style.display === 'none') return;
    if (!data && !LOCAL_VIEWS.includes(view)) {
      root.innerHTML = failure ? empty('Gegevens laden lukt niet', esc(failure), button('Opnieuw proberen', 'reload')) : '<p class="v2-note">Laden…</p>';
      return;
    }
    const searchId = Object.keys(SEARCHES).find(id => document.activeElement?.id === id);
    const focused = searchId ? document.activeElement.selectionStart : null;
    root.innerHTML = screens[view]();
    for (const [form, fields] of edited) {
      const elements = root.querySelector(`form[data-form="${form}"]`)?.elements;
      for (const [name, value] of fields) if (elements?.[name]) elements[name][typeof value === 'boolean' ? 'checked' : 'value'] = value;
    }
    if (focused !== null) {
      const search = document.getElementById(searchId);
      search?.focus();
      search?.setSelectionRange(focused, focused);
    }
    const perMonth = document.getElementById('v2Months');
    if (perMonth && window.Chart) {
      // Always the whole year, so one month can be seen in its context.
      const months = resultFor('all', chosenTab()).months.slice(-12);
      chart = bars(perMonth, months.map(({ month }) => monthName(month, { month: 'short', year: '2-digit' })), months.map(month => [0, month.balance]), months.map(month => month.balance), months.map(month => (month.balance < 0 ? colors.neg : colors.pos)), months.map(month => month.net));
    }
    if (view === 'connections' && data.mail.connected) loadFolders();
    if (view === 'stock') drawCostBar();
  }

  async function loadFolders() {
    try {
      loadFolders.cache ||= await call('GET', 'mail/folders');
    } catch (error) { notify(error.message); return; }
    const select = document.getElementById('v2Folders');
    if (!select) return;
    select.innerHTML = `<option value="">Kies een map</option>${loadFolders.cache.map(folder => `<option value="${esc(folder.id)}" ${folder.id === data.mail.folderId ? 'selected' : ''}>${esc(folder.name)} (${folder.count})</option>`).join('')}`;
  }

  // ── dialogs ────────────────────────────────────────────────────────────
  function openDialog(html) {
    dialogChart?.destroy();
    dialogChart = null;
    dialog.innerHTML = html;
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener('close', () => { dialogKey = null; dialogChart?.destroy(); dialogChart = null; document.body.append(toast); });
  // Only a click that starts and ends beside the dialog closes it, not selecting text or its edge.
  let outside = false;
  const beside = ({ target, clientX, clientY }) => {
    const box = dialog.getBoundingClientRect();
    return target === dialog && (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom);
  };
  dialog.addEventListener('pointerdown', event => { outside = beside(event); });
  dialog.addEventListener('click', event => { if (outside && beside(event)) dialog.close(); });
  const title = (heading, sub = '') => `<header><div><h2>${heading}</h2>${sub ? `<p class="dim">${sub}</p>` : ''}</div>${button('Sluiten', 'close')}</header>`;

  function kindField(item) {
    const rule = rules()[productKey(item.name || '')];
    const option = (value, label) => `<option value="${value}" ${rule && `${rule.category}:${rule.category === 'sealed' ? rule.sealedType : ''}` === value ? 'selected' : ''}>${label}</option>`;
    return field('Soort', `<select class="v2-input" name="kind"><option value="">Automatisch${item.name ? ` (${kindLabel(classifyItem(item))})` : ''}</option><optgroup label="Sealed">${Object.entries(SEALED_LABELS).map(([type, label]) => option(`sealed:${type}`, label)).join('')}</optgroup><optgroup label="Overig">${['singles', 'slabs', 'bulk', 'other'].map(category => option(`${category}:`, CATEGORY_LABELS[category])).join('')}</optgroup></select>`);
  }
  function saveKind(name, value) {
    if (value === undefined) return;
    const [category, type] = value.split(':');
    const before = rules()[productKey(name)];
    if (!category && !before) return;
    if (before && before.category === category && (category !== 'sealed' || before.sealedType === type)) return;
    update(state => setProductCategory(state, [name], category, type));
  }

  const languageField = (chosen = '') => field('Taal', `<select class="v2-input" name="language">${options([['', 'Niet ingevuld'], ...CARD_LANGUAGES.map(([name, , label]) => [name, label])], chosen)}</select>`);

  async function openItem(id) {
    const item = data.items.find(candidate => candidate.id === id);
    if (!item) return;
    const manual = item.source === 'manual';
    openDialog(`<form data-form="item" data-id="${esc(id)}">${title(esc(item.name), esc([attributes(item), item.comment].filter(Boolean).join(' · ')))}
      <div>${media(item.name)}</div>
      ${figures([[`${item.trendCorrected ? 'Gemiddelde 30 dagen' : 'Trend'} ${info('trend')}`, money(item.trend)], ['Laagste', money(item.low)], ['Vraagprijs', money(item.price)], [`Winst ${info('stockProfit')}`, signed(profitOf(item))]])}
      <div id="v2ItemChart"></div>
      <div class="v2-fields">${manual ? `${field('Naam', input('name', item.name, 'required'))}${field('Aantal', input('quantity', item.quantity, 'type="number" min="0" step="1" required'))}${field('Vraagprijs (€)', euro('price', item.price))}${languageField(item.language)}` : ''}
        ${kindField(item)}
        ${field('Inkoopprijs per stuk (€)', euro('cost', item.cost, ['transactions', 'trades', 'grading'].includes(item.costSource) ? `placeholder="${item.unitCost}"` : ''), { transactions: 'Leeg: uit je transacties', trades: 'Leeg: berekend uit je trade', grading: 'Leeg: de inkoop van de kaart die je liet graden' }[item.costSource] || '')}
        ${field('Gekocht op', input('acquiredAt', item.acquiredAt, 'type="date"'), item.since ? `Nu geteld vanaf ${esc(fmtDate(item.since))}` : '')}
        ${field('Eigen waarde (€)', euro('manualValue', item.manualValue), 'Vervangt de trendprijs, handig voor graded')}</div>
      <footer>${manual ? button('Verwijderen', 'delete-item', 'danger left', id) : ''}${marketLink(item) ? `<a class="v2-btn" href="${esc(marketLink(item))}" target="_blank" rel="noopener">Bekijk op Cardmarket</a>` : ''}<button class="v2-btn primary">Opslaan</button></footer></form>`);
    const points = await call('GET', `items/${encodeURIComponent(id)}/prices`).catch(() => []);
    const holder = document.getElementById('v2ItemChart');
    if (!holder || points.length < 2) return;
    holder.innerHTML = '<div class="v2-chart" style="height:170px"><canvas role="img" aria-label="Verloop van de trendprijs"></canvas></div>';
    dialogChart = lineChart(holder.querySelector('canvas'), points, [['Trendprijs', 1, colors.pos]]);
  }

  function openAddItem() {
    openDialog(`<form data-form="add-item">${title('Product toevoegen', 'Voor alles wat niet op Cardmarket te koop staat')}
      ${field('Zoek in Cardmarket', input('search', '', 'type="search" id="v2Product" autocomplete="off" placeholder="Bijvoorbeeld Phantom Forces Booster Box"'), 'Sealed vind je op naam. Typ een losse kaart als Naam (SET nummer), dan wordt precies die kaart gezocht.')}<div id="v2Products"></div>
      <input type="hidden" name="idProduct"><div class="v2-fields">${field('Naam', input('name', '', 'required'), 'Bij losse kaarten: Naam (SET 123)')}${field('Aantal', input('quantity', 1, 'type="number" min="1" step="1" required'))}${field('Inkoopprijs per stuk (€)', euro('cost', ''))}${field('Gekocht op', input('acquiredAt', '', 'type="date"'))}
      ${kindField({ name: '', category: 'Handmatig' })}${field('Staat', `<select class="v2-input" name="condition"><option value="">Niet van toepassing</option>${CONDITIONS.map(value => `<option>${value}</option>`).join('')}</select>`)}${languageField()}</div>
      <label class="v2-check"><input type="checkbox" name="reverse"> Reverse Holo</label><footer><button class="v2-btn primary">Toevoegen</button></footer></form>`);
  }

  function openAddOrder() {
    openDialog(`<form data-form="add-order">${title('Ordermail toevoegen', 'Plak de mail of kies een opgeslagen .eml-bestand')}
      ${field('Tekst van de mail', '<textarea class="v2-input" name="text" placeholder="Selecteer de hele mail, kopieer en plak hem hier"></textarea>')}${field('Of een bestand', '<input class="v2-input" type="file" name="file" accept=".eml,message/rfc822">')}
      <footer><button class="v2-btn primary">Uitlezen</button></footer></form>`);
  }

  function stockOptions(line) {
    const word = line.name.toLowerCase().split(/[\s(]/)[0];
    const near = data.items.filter(item => item.id === line.itemId || (word && item.name.toLowerCase().includes(word))).slice(0, 200);
    return `<option value="">Niet van voorraad afhalen</option>${near.map(item => `<option value="${esc(item.id)}" ${item.id === line.itemId ? 'selected' : ''}>${esc(`${item.name} · ${attributes(item)} · ${item.quantity} op voorraad`)}</option>`).join('')}`;
  }
  const lineRow = (line = { name: '', quantity: 1, total: '', itemId: null }) => `<tr data-line="${esc(JSON.stringify(line))}"><td style="width:62px">${input('quantity', line.quantity, 'type="number" min="1" step="1" required aria-label="Aantal"')}</td><td>${input('name', line.name, 'required aria-label="Kaart"')}<select class="v2-input" name="itemId" aria-label="Kaart in voorraad" style="margin-top:4px">${stockOptions(line)}</select>${line.problem ? `<span class="v2-sub neg">${esc(line.problem)}</span>` : ''}</td><td style="width:110px">${euro('total', line.total, 'required aria-label="Totaalbedrag"')}</td><td style="width:110px">${euro('manualCost', line.manualCost, `aria-label="Inkoopprijs per stuk" placeholder="${line.unitCost ?? 'onbekend'}"`)}</td><td style="width:40px">${button('×', 'remove-line')}</td></tr>`;

  const asksCost = line => line.unitCost === null || (line.manualCost ?? null) !== null;
  function openOrder(key) {
    const order = data.orders.find(candidate => candidate.key === key);
    if (!order) return;
    dialogKey = key;
    const review = order.status === 'review';
    const { result } = order;
    const row = (label, value) => `<li><div class="row"><span>${label}</span><strong>${value}</strong></div></li>`;
    openDialog(`<form data-form="order" data-id="${esc(key)}">${title(order.id ? `Order #${esc(order.id)}` : 'Order zonder nummer', esc([fmtDate(order.date), order.buyer, order.subject].filter(Boolean).join(' · ')))}
      ${order.problems.length ? `<ul class="v2-problems">${order.problems.map(problem => `<li>${esc(problem)}</li>`).join('')}</ul>` : ''}
      ${review ? `<div class="v2-fields">${field('Ordernummer', input('id', order.id, 'required inputmode="numeric" pattern="\\d{6,12}"'))}${field('Datum', input('date', order.date, 'type="date" required'))}</div>
        <div><table class="v2-table v2-lines"><thead><tr><th><span>Aantal</span></th><th><span>Kaart</span></th><th><span>Totaal (€)</span></th><th><span>Inkoop p.st.</span></th><th></th></tr></thead><tbody id="v2Lines">${order.lines.map(lineRow).join('')}</tbody></table>${button('Regel toevoegen', 'add-line')}</div>`
    : `<ul class="v2-list">${order.lines.map(line => row(`${line.quantity}x ${esc(orderLineName(line))}${line.unitCost === null ? ' <span class="dim">(inkoop onbekend)</span>' : ''}`, money(line.total))).join('')}</ul>`}
      ${stageOf(order) ? `<div class="v2-fields">${field('Verzonden op', input('shippedAt', order.shippedAt, 'type="date"'), esc(soldNote(order)))}${field('Aangekomen op', input('arrivedAt', order.arrivedAt, 'type="date"'), 'Wordt ingevuld uit de aankomstmail')}</div>` : ''}
      ${stageOf(order) && order.lines.some(asksCost) ? `<div class="v2-fields">${order.lines.map((line, index) => (asksCost(line) ? field(`Inkoop per stuk: ${esc(orderLineName(line))} (€)`, euro(`cost${index}`, line.manualCost), order.status === 'existing' ? 'Geldt alleen voor deze order. Voer een betaalde aankoop in bij Transacties, dan telt hij ook mee in je resultaat' : '') : '')).join('')}</div>` : ''}
      ${noPostage(order) ? '<p class="v2-alert">Je hebt nog geen portokosten genoteerd. Het nettobedrag is nu een schatting.</p>' : ''}
      <div class="v2-fields">${field('Verzending betaald door koper (€)', euro('shipping', order.shipping))}${field('Werkelijke portokosten (€)', euro('shippingCost', order.shippingCost, `placeholder="${result.shippingCost}"`), 'Leeg: geschat op je vorige order, anders gelijk aan de verzending')}${field('Commissie (€)', euro('commission', order.commission, `placeholder="${result.commission}"`), result.commissionEstimated ? 'Geschat, stond niet in de mail' : '')}${field('Verpakking (€)', euro('packagingCost', order.packagingCost, `placeholder="${result.packaging}"`))}</div>
      <ul class="v2-list">${row('Uitbetaling na kosten', money(result.payout))}${row('Inkoop', money(result.cost))}${row(`Nettowinst ${info('orderNet')}`, signed(result.net))}</ul>
      <div id="v2Raw"></div>
      <footer>${review ? button('Negeren', 'order-ignore', 'left', key) + button('Staat al in transacties', 'order-existing', '', key) : ''}${['open', 'booked'].includes(order.status) ? button(order.status === 'open' ? 'Order terugdraaien' : 'Boeking terugdraaien', 'order-undo', 'danger left', key) : ''}${['ignored', 'undone'].includes(order.status) ? button('Opnieuw controleren', 'order-restore', 'left', key) : ''}${order.hasText ? button('Mail bekijken', 'order-text', '', key) : ''}${order.id ? `<a class="v2-btn" href="https://www.cardmarket.com/en/Pokemon/Orders/${esc(order.id)}" target="_blank" rel="noopener">Cardmarket</a>` : ''}<button class="v2-btn ${review ? '' : 'primary'}" value="save">Opslaan</button>${review ? '<button class="v2-btn primary" value="book">Goedkeuren</button>' : ''}</footer></form>`);
  }

  const values = form => Object.fromEntries(new FormData(form));
  const numberOrNull = value => (value === '' || value === undefined ? null : Number(value));
  async function confirmed(message, label) {
    return new Promise(resolve => {
      const box = document.createElement('dialog');
      box.className = 'v2-dialog';
      box.style.width = 'min(440px, calc(100vw - 24px))';
      box.innerHTML = `<form method="dialog"><p>${esc(message)}</p><footer><button class="v2-btn" value="no">Annuleren</button><button class="v2-btn primary" value="yes">${esc(label)}</button></footer></form>`;
      box.addEventListener('close', () => { resolve(box.returnValue === 'yes'); box.remove(); });
      document.body.append(box);
      box.showModal();
    });
  }

  const today = () => new Date().toLocaleDateString('sv-SE');
  const shipped = (keys, postage = {}) => act('POST', 'orders/status', { keys, shippedAt: today(), postage }, `${plural(keys.length, 'order', 'orders')} op verzonden gezet.`);
  // Shipping is the moment the postage is known, so ask for what is missing.
  function askPostage(keys, missing) {
    const one = missing.length === 1;
    openDialog(`<form data-form="ship" data-keys="${esc(JSON.stringify(keys))}">${title('Portokosten ontbreken', one ? esc(`Order #${missing[0].id} · ${missing[0].buyer || orderCards(missing[0])}`) : `Bij ${missing.length} van de ${plural(keys.length, 'order', 'orders')}`)}
      <p>${one ? 'Je hebt bij deze order nog geen portokosten genoteerd. Wat kostte het versturen?' : 'Bij deze orders heb je nog geen portokosten genoteerd. Wat kostte het versturen?'}</p>
      ${one ? '' : `<div class="v2-actions"><label class="v2-inline">Zelfde bedrag voor lege velden ${input('same', '', 'type="number" min="0" step="0.01" inputmode="decimal" style="width:100px" data-same')}</label></div>`}
      <div class="v2-ship">${missing.map(order => `<label><span>${one ? 'Portokosten (€)' : `#${esc(order.id)} <small>${esc(orderCards(order))}</small>`}</span><small>${order.shipping ? `koper betaalde ${esc(fmtMoney(order.shipping))}` : ''}</small>${euro(`postage:${order.key}`, null, `required aria-label="Portokosten order ${esc(order.id)}" placeholder="${order.shippingEstimate ?? ''}"`)}</label>`).join('')}</div>
      <footer><button type="button" class="v2-btn left" data-do="close">Annuleren</button>${button('Verzonden, porto later', 'ship-unpaid')}<button class="v2-btn primary">Opslaan en verzonden</button></footer></form>`);
    dialog.querySelector('.v2-ship input').focus();
  }
  async function ship(keys) {
    const missing = data.orders.filter(order => keys.includes(order.key) && noPostage(order));
    if (missing.length) askPostage(keys, missing);
    else if (keys.length === 1 || await confirmed(`${plural(keys.length, 'order', 'orders')} vandaag verzonden?`, 'Verzonden')) shipped(keys);
  }

  // ── events ─────────────────────────────────────────────────────────────
  const actions = {
    ...grading.actions,
    backup: () => document.getElementById('settingsBtn').click(),
    go: value => go(value),
    reload: () => load(),
    more: () => { ui.limit += PAGE * 2; render(); },
    close: () => dialog.close(),
    item: openItem,
    order: openOrder,
    todo: value => {
      const [target, filter] = value.split(':');
      if (target === 'stock') Object.assign(ui, { filter, kind: 'all', set: 'all', language: 'all', search: '' });
      else ui[target] = filter;
      go(target === 'sortFilter' ? 'sort' : target);
    },
    month: value => { ui.period = value; if (view === 'result') render(); else { ui.tab = ''; go('result'); } },
    tab: value => { Object.assign(ui, { tab: value, period: 'all' }); render(); },
    'new-transaction': () => { go('transactions'); setTimeout(newEntry, 50); },
    'clear-stock': () => { Object.assign(ui, { search: '', filter: 'all', kind: 'all', set: 'all', language: 'all' }); render(); },
    'clear-picks': () => { costing.picked.clear(); render(); },
    export: list => {
      const { head: names, keys, rows } = listings[list];
      const label = key => (COLUMNS[key].label);
      if (!keys) { downloadCsv(list, names, rows); return; }
      const shown = keys.filter(key => key !== 'costInput');
      downloadCsv(list, shown.map(label), rows.map(row => shown.map(key => COLUMNS[key].read(row))));
    },
    assign: value => {
      if (!picked.size) { notify('Vink eerst één of meer producten aan.'); return; }
      const [category, type] = value.split(':');
      const count = picked.size;
      update(state => setProductCategory(state, [...picked], category, type));
      picked.clear();
      render();
      notify(category ? `${plural(count, 'product', 'producten')} ingedeeld als ${kindLabel({ category, sealedType: type })}.` : `${plural(count, 'product wordt', 'producten worden')} weer automatisch herkend.`);
    },
    'cost-undo': async () => {
      const items = costing.undo;
      costing.undo = null;
      if (!await act('PATCH', 'items', { items }, 'De vorige inkoopprijzen staan terug.')) { costing.undo = items; render(); }
    },
    'add-item': openAddItem,
    'add-order': openAddOrder,
    'add-line': () => document.getElementById('v2Lines').insertAdjacentHTML('beforeend', lineRow()),
    'remove-line': (_, element) => element.closest('tr').remove(),
    sync: async () => { const next = await act('POST', 'mail/sync'); if (next && !next.mail.error) notify('Je mail is bijgewerkt.'); },
    prices: () => act('POST', 'prices/refresh', undefined, 'Prijzen gecontroleerd.'),
    'copy-key': async () => {
      const element = root.querySelector('[name="importKey"]');
      element.select();
      // The clipboard API needs https; on a home network fall back to the old way.
      try { await navigator.clipboard.writeText(element.value); } catch { document.execCommand('copy'); }
      notify('Sleutel gekopieerd.');
    },
    'new-key': async () => { if (await confirmed('De add-on werkt pas weer als je daar de nieuwe sleutel invult.', 'Nieuwe sleutel maken')) act('POST', 'import-key', {}, 'Nieuwe sleutel gemaakt.'); },
    'mail-off': async () => { if (await confirmed('Nieuwe orders komen dan niet meer automatisch binnen. Verwerkte orders blijven staan.', 'Ontkoppelen')) { loadFolders.cache = null; act('DELETE', 'mail', undefined, 'Outlook is ontkoppeld.'); } },
    'delete-item': async id => { if (await confirmed('Deze kaart uit je voorraad verwijderen?', 'Verwijderen') && await act('DELETE', `items/${id}`, undefined, 'Verwijderd.')) dialog.close(); },
    'order-shipped': key => ship([key]),
    'ship-unpaid': async () => { if (await shipped(JSON.parse(dialog.querySelector('form').dataset.keys))) dialog.close(); },
    'orders-shipped': () => ship(data.orders.filter(order => stageOf(order) === 'ship').map(order => order.key)),
    'order-existing': async key => { if (await act('POST', `orders/${key}/existing`, {}, 'Order wordt gevolgd, er is niets geboekt.')) dialog.close(); },
    'order-ignore': async key => { if (await act('POST', `orders/${key}/ignore`, {}, 'Order genegeerd.')) dialog.close(); },
    'order-restore': async key => { if (await act('POST', `orders/${key}/restore`, {})) openOrder(key); },
    'order-undo': async key => { if (await confirmed('De transacties van deze order worden verwijderd en de kaarten gaan terug naar je voorraad.', 'Terugdraaien') && await act('POST', `orders/${key}/undo`, {}, 'Boeking teruggedraaid.')) dialog.close(); },
    'order-text': async key => {
      const { text } = await call('GET', `orders/${key}/text`).catch(() => ({ text: '' }));
      const holder = document.getElementById('v2Raw');
      // Parsed in a detached document: scripts and pictures in the mail stay inert.
      const plain = /<(html|body|table|div|br)\b/i.test(text) ? new DOMParser().parseFromString(text.replace(/<(br|\/p|\/div|\/tr)\b[^>]*>/gi, '\n$&'), 'text/html').body.textContent : text;
      holder.innerHTML = '<div class="v2-raw"></div>';
      holder.firstChild.textContent = plain.replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
    },
  };

  const forms = {
    grading: grading.save,
    costs: async form => {
      const { items, amount, rows } = costPlan();
      if (!items.length) { notify('Vink eerst één of meer kaarten aan.'); return; }
      if (amount === null || Number.isNaN(amount)) { notify('Vul eerst een bedrag of percentage in.'); form.elements.amount.focus(); return; }
      if (!rows.length) { notify('Van deze kaarten is geen prijs bekend om mee te rekenen.'); return; }
      const before = new Map(items.map(item => [item.id, { id: item.id, cost: item.cost, acquiredAt: item.acquiredAt }]));
      const previous = costing.undo;
      costing.undo = rows.map(row => before.get(row.id));
      if (!await act('PATCH', 'items', { items: rows.map(row => ({ ...row, ...(ui.costDate ? { acquiredAt: ui.costDate } : {}) })) }, `Inkoopprijs ingevuld voor ${plural(rows.length, 'kaart', 'kaarten')}.`)) { costing.undo = previous; return; }
      costing.picked.clear();
      ui.costAmount = '';
      render();
    },
    item: async (form, body) => {
      const patch = { cost: numberOrNull(body.cost), acquiredAt: body.acquiredAt, manualValue: numberOrNull(body.manualValue) };
      if ('quantity' in body) Object.assign(patch, { name: body.name, quantity: Number(body.quantity), price: numberOrNull(body.price), language: body.language });
      saveKind(body.name ?? data.items.find(item => item.id === form.dataset.id)?.name, body.kind);
      if (await act('PATCH', `items/${form.dataset.id}`, patch, 'Opgeslagen.')) dialog.close();
    },
    'add-item': async (form, body) => {
      saveKind(body.name, body.kind);
      if (await act('POST', 'items', { ...body, cost: numberOrNull(body.cost), reverse: body.reverse === 'on' }, 'Toegevoegd aan je voorraad.')) dialog.close();
    },
    'add-order': async form => {
      const file = form.elements.file.files[0];
      let body = { content: form.elements.text.value };
      if (file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        body = { eml: true, content: btoa(binary) };
      }
      const next = await act('POST', 'orders', body);
      if (next?.key) openOrder(next.key);
    },
    ship: async (form, body) => {
      const postage = Object.fromEntries(Object.entries(body).filter(([name, value]) => name.startsWith('postage:') && value !== '').map(([name, value]) => [name.slice(8), Number(value)]));
      if (await shipped(JSON.parse(form.dataset.keys), postage)) dialog.close();
    },
    order: async (form, body, submitter) => {
      const key = form.dataset.id;
      const patch = Object.fromEntries(['shipping', 'shippingCost', 'commission', 'packagingCost'].map(name => [name, numberOrNull(body[name])]));
      if (Object.keys(body).some(name => /^cost\d+$/.test(name))) patch.costs = data.orders.find(order => order.key === key).lines.map((_, index) => numberOrNull(body[`cost${index}`]));
      const lines = document.getElementById('v2Lines');
      if (lines) {
        Object.assign(patch, { id: body.id, date: body.date, lines: [...lines.rows].map(row => {
          const get = name => row.querySelector(`[name="${name}"]`).value;
          const old = JSON.parse(row.dataset.line);
          // A new name means another card: forget what the mail said about the old one.
          const details = old.name === get('name') ? old : {};
          return { ...details, name: get('name'), quantity: Number(get('quantity')), total: numberOrNull(get('total')), manualCost: numberOrNull(get('manualCost')), itemId: get('itemId') || null };
        }) });
      }
      const before = data.orders.find(order => order.key === key);
      if (!await act('PATCH', `orders/${key}`, patch)) return;
      const days = Object.fromEntries(['shippedAt', 'arrivedAt'].filter(name => name in body && body[name] !== (before?.[name] || '')).map(name => [name, body[name]]));
      if (Object.keys(days).length && !await act('POST', 'orders/status', { keys: [key], ...days })) return;
      if (submitter?.value !== 'book') { notify('Opgeslagen.'); openOrder(key); return; }
      if (await act('POST', `orders/${key}/book`, {}, 'Order goedgekeurd.')) dialog.close();
    },
    settings: (form, body) => act('PATCH', 'settings', { ...Object.fromEntries(['commissionPercent', 'packagingCost', 'lowPercent', 'highPercent', 'adviceMinimum', 'payOnArrivalAbove'].map(name => [name, Number(body[name])])), bookTabId: body.bookTabId, packagingAuto: body.packagingAuto === 'on', bookSurplus: body.bookSurplus === 'on' }, 'Opgeslagen.'),
    'mail-connect': (form, body) => act('POST', 'mail/connect', { clientId: body.clientId }),
    'mail-folder': async (form, body) => {
      const next = await act('PATCH', 'mail', { ...body, folderName: form.elements.folderId.selectedOptions[0].textContent.replace(/ \(\d+\)$/, '') });
      if (next && !next.mail.error) { notify('Map opgeslagen en orders opgehaald.'); go('orders'); }
    },
  };

  // / searches the list on screen, n starts a new transaction.
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open], .trade-detail-backdrop.open') || event.target.closest?.('input, select, textarea, [contenteditable]')) return;
    const search = [root.querySelector('.v2-search'), document.getElementById('searchInput')].find(field => field?.offsetParent);
    if (event.key === '/' && search) { event.preventDefault(); search.focus(); search.select(); }
    if (event.key === 'n') { event.preventDefault(); actions['new-transaction'](); }
  });

  let productTimer = null;
  let searchTimer = null;
  for (const area of [root, dialog]) {
    area.addEventListener('click', event => {
      // The image viewer and picker belong to the page, which a dialog covers.
      if (area === dialog && event.target.closest('[data-card-view], [data-card-pick]')) { dialog.close(); return; }
      const product = event.target.closest('[data-product]');
      if (product) {
        const form = product.closest('form');
        form.elements.name.value = product.dataset.name;
        form.elements.idProduct.value = product.dataset.product;
        document.getElementById('v2Products').innerHTML = `<p class="v2-note">Gekozen: ${esc(product.dataset.name)}</p>`;
        return;
      }
      const box = event.target.closest('[data-cost-pick]');
      if (box) {
        const boxes = [...root.querySelectorAll('[data-cost-pick]')];
        const index = boxes.indexOf(box);
        const from = (event.shiftKey || costing.shift) && boxes.findIndex(other => other.dataset.costPick === costing.last);
        const range = typeof from === 'number' && from >= 0 ? boxes.slice(Math.min(from, index), Math.max(from, index) + 1) : [box];
        for (const other of range) {
          other.checked = box.checked;
          if (box.checked) costing.picked.add(other.dataset.costPick); else costing.picked.delete(other.dataset.costPick);
        }
        costing.last = box.dataset.costPick;
        drawCostBar();
        return;
      }
      const target = event.target.closest('[data-do]');
      if (target) { event.preventDefault(); actions[target.dataset.do](target.dataset.value, target); return; }
      const set = event.target.closest('[data-set]');
      if (set) {
        if (set.dataset.set === 'sortFilter') picked.clear();
        ui[set.dataset.set] = set.dataset.value; ui.limit = PAGE;
        render(); return; }
      const sort = event.target.closest('[data-sort]');
      if (sort) {
        const { list } = sort.closest('table').dataset;
        const { sort: key } = sort.dataset;
        const active = sort.closest('th').getAttribute('aria-sort');
        ui.sorts[list] = { key, desc: active ? active === 'ascending' : typeof COLUMNS[key].read(listings[list].rows[0] || {}) !== 'string' || /date|month|last/i.test(key) };
        render();
        root.querySelector(`[data-list="${list}"] [data-sort="${key}"]`)?.focus();
        return;
      }
      const pickRow = event.target.closest('.pickable');
      if (pickRow && event.target.tagName !== 'INPUT' && !event.target.closest('a, [data-card-view], [data-card-pick]')) { costing.shift = event.shiftKey; pickRow.querySelector('input').click(); costing.shift = false; return; }
      const row = event.target.closest('[data-open]');
      if (row && !event.target.closest('a, [data-card-view], [data-card-pick]')) openOrder(row.dataset.open);
    });
    area.addEventListener('submit', event => {
      const handler = forms[event.target.dataset.form];
      if (!handler) return;
      event.preventDefault();
      edited.delete(event.target.dataset.form);
      handler(event.target, values(event.target), event.submitter);
    });
    area.addEventListener('change', event => {
      const { target } = event;
      if (view === 'connections' && area === root && target.name && target.form?.dataset.form) {
        const form = target.form.dataset.form;
        if (!edited.has(form)) edited.set(form, new Map());
        edited.get(form).set(target.name, target.type === 'checkbox' ? target.checked : target.value);
      }
      grading.changed(target);
      if (target.dataset.pick) { ui[target.dataset.pick] = target.value; ui.limit = PAGE; render(); return; }
      if (target.dataset.same !== undefined) { target.form.querySelectorAll('.v2-ship input').forEach(field => { if (field.value === '') field.value = target.value; }); return; }
      if (target.dataset.cost !== undefined) { saveCost(target); return; }
      if (target.id === 'v2CostAll') {
        for (const item of costing.list) { if (target.checked) costing.picked.add(item.id); else costing.picked.delete(item.id); }
        root.querySelectorAll('[data-cost-pick]').forEach(box => { box.checked = target.checked; });
        drawCostBar();
        return;
      }
      if (target.id === 'v2PickAll') {
        for (const row of sorting.list) { if (target.checked) picked.add(row.key); else picked.delete(row.key); }
        root.querySelectorAll('[data-product-key]').forEach(box => { box.checked = target.checked; });
      } else if (target.dataset.productKey !== undefined) {
        if (target.checked) picked.add(target.dataset.productKey); else picked.delete(target.dataset.productKey);
      } else return;
      document.getElementById('v2Picked').textContent = picked.size ? `${picked.size} gekozen` : 'Vink producten aan';
    });
    area.addEventListener('keydown', event => {
      if (event.target.dataset.cost === undefined || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      const fields = [...root.querySelectorAll('[data-cost]')];
      const next = fields[fields.indexOf(event.target) + (event.key === 'ArrowUp' ? -1 : 1)];
      if (next) { next.focus(); next.select(); next.scrollIntoView({ block: 'nearest' }); } else event.target.blur();
    });
    area.addEventListener('input', event => {
      const bar = event.target.closest('.v2-costbar');
      if (bar) {
        Object.assign(ui, { costMode: bar.elements.mode.value, costAmount: bar.elements.amount.value, costDate: bar.elements.date.value });
        drawCostBar();
        return;
      }
      if (event.target.dataset.cost !== undefined) { event.target.classList.remove('saved'); return; }
      grading.typing(event.target);
      if (SEARCHES[event.target.id]) {
        ui[SEARCHES[event.target.id]] = event.target.value;
        ui.limit = PAGE;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(render, 150);
      }
      if (event.target.id === 'v2Product') {
        clearTimeout(productTimer);
        productTimer = setTimeout(async () => {
          const query = event.target.value;
          const exact = await findProducts(query).catch(() => []);
          const found = exact.length ? exact : query.trim().length > 1 ? await call('GET', `products?q=${encodeURIComponent(query)}`).catch(() => []) : [];
          const holder = document.getElementById('v2Products');
          if (!holder || event.target.value !== query) return;
          holder.innerHTML = found.length ? `<ul class="v2-list" style="max-height:230px;overflow:auto">${found.map(row => `<li><button type="button" data-product="${row.idProduct}" data-name="${esc(row.name.replace(/\s*\[.*\]$/, ''))}"><span>${esc(row.name)}<small class="v2-sub">${esc(row.category)}</small></span><strong>${money(row.trend)}</strong></button></li>`).join('')}</ul>` : query.trim().length > 1 ? '<p class="v2-note">Geen product gevonden.</p>' : '';
        }, 250);
      }
    });
  }

  // Quietly keep up with new mail, prices and the add-on, but never redraw a
  // form somebody is typing in.
  let ticks = 0;
  setInterval(async () => {
    if (document.visibilityState !== 'visible' || !online()) return;
    const waiting = data?.mail.login;
    if (typing() && !waiting) return;
    ticks += 1;
    if (!waiting && ticks % 6) return;
    const before = accept.last;
    await load({ quiet: true });
    // An arrival mail may have booked a sale.
    if (accept.last !== before) pull();
  }, 5000);

  return {
    show(next) { if (next !== view) edited.clear(); view = next; ui.limit = PAGE; render(); if (online()) load({ quiet: Boolean(data) }); },
    redraw() { if (!typing()) render(); },
    mainTab,
    chosenTabName: () => (ui.tab === 'all' ? 'alle open tabs' : `tab "${getState().tabs.find(tab => tab.id === chosenTab())?.name || ''}"`),
    setRows: () => soldCards('all', chosenTab()).filter(row => row.category !== 'bulk').map(row => ({ cardName: row.name, soldQty: row.quantity, soldValue: row.revenue, allocatedBuyCost: row.cost, realizedProfit: row.profit })),
    refresh: () => load({ quiet: true }),
  };
}
