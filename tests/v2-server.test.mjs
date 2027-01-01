import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLIENT = '00001111-aaaa-2222-bbbb-3333cccc4444';
const mail = (id, lines, total) => `Order #${id}\n${lines.join('\n')}\nArticle value: ${total} EUR\nShipping: 1,60 EUR`;

// Stands in for Cardmarket's price files and for Microsoft.
async function fakes(messages) {
  const server = http.createServer((req, res) => {
    const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    if (pathname.includes('price_guide')) return json({ createdAt: '2027-01-01T02:00:00+0100', priceGuides: [{ idProduct: 5, trend: 20, low: 15, avg30: 19, 'trend-holo': 0 }] });
    if (pathname.includes('products_')) return json({ products: pathname.includes('nonsingles') ? [{ idProduct: 9, name: 'Base Set Booster Box', categoryName: 'Display' }] : [] });
    if (pathname.endsWith('/devicecode')) return json({ device_code: 'd', user_code: 'ABC123', verification_uri: 'https://microsoft.com/link', expires_in: 900, interval: 0.1 });
    if (pathname.endsWith('/token')) return json({ access_token: 'a', refresh_token: 'geheim-token', expires_in: 3600 });
    if (req.headers.authorization !== 'Bearer a') return json({ error: { message: 'no' } }, 401);
    if (pathname.endsWith('/mailFolders')) return json({ value: [{ id: 'f1', displayName: 'Orders', totalItemCount: 1, childFolderCount: 0 }] });
    if (pathname.endsWith('/messages')) {
      assert.match(searchParams.get('$filter'), /^receivedDateTime ge 20/);
      return json({ value: messages });
    }
    return json({}, 404);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, stop: () => server.close() };
}

async function start(env = {}, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-v2-'))) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(root, 'server.mjs')], { env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, PUID: '', BACKGROUND: '0', ...env }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(`${base}/api/${url}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { base, dataDir, call, stop: () => new Promise(resolve => { child.once('exit', resolve); child.kill(); }) };
}

const stock = (rows, complete = true) => ({ category: 'Singles', complete, startedAt: new Date().toISOString(), rows });
const card = { articleId: '1', idProduct: 5, name: 'Charizard ex (OBF 125)', condition: 'NM', language: 'English', price: 12, quantity: 3 };
const later = () => new Date(Date.now() + 60000).toISOString();
const from = address => ({ emailAddress: { address } });

test('stock import, Outlook orders, booking, merging and undo', async () => {
  const messages = [
    { internetMessageId: 'm1', subject: 'Sold', from: from('noreply@cardmarket.com'), receivedDateTime: later(), body: { content: mail('1111111', ['2x Charizard ex (Obsidian Flames) - D - English - NM 12,00 EUR'], '24,00') } },
    { internetMessageId: 'm2', subject: 'Sold', from: from('noreply@cardmarket.com'), receivedDateTime: later(), body: { content: mail('2222222', ['1x Mewtwo (MEW 150) - NM - English - 5,00 EUR'], '5,00') } },
    { internetMessageId: 'm3', subject: 'Sold', from: from('noreply@cardmarket.com.evil.example'), receivedDateTime: later(), body: { content: mail('3333333', ['1x Charizard ex (OBF 125) - 12,00 EUR'], '12,00') } },
  ];
  messages.push({ internetMessageId: 'm4', subject: 'Cardmarket message from testkoper', from: from('noreply@cardmarket.com'), receivedDateTime: later(), body: { content: '<p>Is de kaart al verstuurd?</p>' } });
  const fake = await fakes(messages);
  const app = await start({ CARDMARKET_FILES: fake.url, MS_LOGIN_URL: `${fake.url}/login`, MS_GRAPH_URL: `${fake.url}/graph` });
  try {
    const state = { tabs: [{ id: 't1', name: 'Main', transactions: [{ id: 1, type: 'Gekocht', amount: -15, cardName: card.name, description: card.name, quantity: 3, date: '2026-12-01' }] }], activeTabId: 't1' };
    await app.call('PUT', 'state', { state, baseRevision: 0 });

    let { body: view } = await app.call('GET', 'v2/overview');
    assert.equal((await app.call('POST', 'import/stock', stock([card]), { 'X-Import-Key': 'fout' })).status, 401);
    const key = { 'X-Import-Key': view.importKey };
    assert.equal((await app.call('POST', 'import/stock', stock([card]), key)).body.added, 1);
    assert.equal((await app.call('POST', 'import/stock', stock([]), key)).status, 400);

    view = (await app.call('POST', 'v2/prices/refresh')).body;
    assert.equal(view.items[0].trend, 20);
    assert.equal(view.items[0].unitCost, 5);
    assert.equal(view.summary.unrealized, 45);
    assert.equal(view.history.length, 1);
    assert.equal((await app.call('GET', 'v2/products?q=base%20box')).body[0].idProduct, 9);

    view = (await app.call('POST', 'v2/mail/connect', { clientId: CLIENT })).body;
    assert.equal(view.mail.login.userCode, 'ABC123');
    for (let i = 0; i < 40 && !view.mail.connected; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 50));
      view = (await app.call('GET', 'v2/overview')).body;
    }
    assert.equal(view.mail.connected, true);
    assert.ok(!JSON.stringify(view).includes('geheim-token'));
    const [folder] = (await app.call('GET', 'v2/mail/folders')).body;
    view = (await app.call('PATCH', 'v2/mail', { folderId: folder.id, folderName: folder.name, since: '2026-12-01' })).body;
    assert.equal(view.mail.error, null);

    // Fully recognised: off the stock, sold once shipped. Not in stock: waits. Wrong sender: ignored.
    const find = id => view.orders.find(order => order.id === id);
    assert.equal(view.orders.length, 2);
    assert.equal(find('1111111').status, 'open');
    assert.equal(view.items[0].quantity, 1);
    assert.equal((await app.call('GET', 'state')).body.state.tabs[0].transactions.length, 1);
    view = (await app.call('POST', 'v2/orders/status', { keys: [find('1111111').key], shippedAt: '2027-01-02' })).body;
    assert.equal(find('1111111').status, 'booked');
    assert.equal(find('1111111').result.cost, 10);
    assert.equal(find('1111111').result.net, 12.8);
    assert.equal(find('2222222').status, 'review');
    assert.equal(view.items[0].quantity, 1);

    // Surplus (shipping income - postage) and commission are booked with the order and follow the real postage.
    const fees = async () => (await app.call('GET', 'state')).body.state.tabs[0].transactions.filter(row => ['surplus', 'commission'].includes(row.category)).map(row => row.amount);
    assert.deepEqual(await fees(), [-1.2]);
    await app.call('PATCH', `v2/orders/${find('1111111').key}`, { shippingCost: 1.1 });
    assert.deepEqual(await fees(), [0.5, -1.2]);
    await app.call('PATCH', `v2/orders/${find('2222222').key}`, {});
    view = (await app.call('GET', 'v2/overview')).body;
    assert.equal(find('2222222').result.shippingCost, 1.1);

    // A browser that still has the old copy saves: the booking survives.
    const edited = structuredClone(state);
    edited.tabs[0].transactions.push({ id: 2, type: 'Verkocht', amount: 3, description: 'Vinted', date: '2027-01-01' });
    const saved = await app.call('PUT', 'state', { state: edited, baseRevision: 1 });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.merged, true);
    const descriptions = saved.body.state.tabs[0].transactions.map(row => row.description);
    assert.ok(descriptions.includes('Vinted'));
    assert.equal(descriptions.filter(text => text.includes('#1111111')).length, 3);

    // Same mails again: nothing is counted twice.
    view = (await app.call('POST', 'v2/mail/sync')).body;
    assert.equal(view.orders.length, 2);
    assert.equal(view.items[0].quantity, 1);

    view = (await app.call('POST', `v2/orders/${find('1111111').key}/undo`)).body;
    assert.equal(view.items[0].quantity, 3);
    const after = (await app.call('GET', 'state')).body.state.tabs[0].transactions;
    assert.ok(!after.some(row => row.description.includes('#1111111')));

    assert.equal((await app.call('PATCH', 'v2/settings', { bookSurplus: false }, { Origin: 'https://evil.example' })).status, 403);
  } finally {
    await app.stop();
    fake.stop();
  }
  const again = await start({}, app.dataDir);
  try {
    const { body: view } = await again.call('GET', 'v2/overview');
    assert.equal(view.items[0].quantity, 3);
    assert.equal(view.orders.length, 2);
  } finally { await again.stop(); }
});

test('orders already in the transactions or older than the import are not counted twice', async () => {
  const app = await start();
  try {
    await app.call('PUT', 'state', { state: { tabs: [{ id: 't', name: 'M', transactions: [{ id: 1, type: 'Verkocht', amount: 12, description: 'Charizard #4444444', date: '2026-12-20' }] }] }, baseRevision: 0 });
    const { body } = await app.call('GET', 'v2/overview');
    await app.call('POST', 'import/stock', stock([card]), { 'X-Import-Key': body.importKey });
    const text = id => mail(id, ['1x Charizard ex (OBF 125) - NM - English - 12,00 EUR'], '12,00');
    let view = (await app.call('POST', 'v2/orders', { content: text('4444444') })).body;
    assert.equal(view.orders[0].status, 'existing');
    view = (await app.call('POST', 'v2/orders', { content: text('5555555') })).body;
    const order = view.orders.find(row => row.id === '5555555');
    assert.equal(order.status, 'review');
    await app.call('PATCH', `v2/orders/${order.key}`, { date: '2026-12-25' });
    view = (await app.call('POST', `v2/orders/${order.key}/book`)).body;
    assert.equal(view.orders.find(row => row.id === '5555555').status, 'open');
    assert.equal(view.items[0].quantity, 3);
  } finally { await app.stop(); }
});

test('orders count as sold once shipped, and above the limit once arrived', async () => {
  const messages = [];
  const status = (id, kind, state, cards, total) => messages.push({ internetMessageId: `${id}${kind}`, subject: `Shipment ${id} for testverkoper: ${kind}`, from: from('noreply@cardmarket.com'), receivedDateTime: later(), body: { content: `Shipment ${id}\nStatus: ${state}\n${cards.join('\n')}\nArticle value: ${total} EUR\nShipping: 1,60 EUR` } });
  const small = ['1x Charizard ex (OBF 125) - NM - English - 12,00 EUR'];
  const large = ['1x Mew ex (MEW 151) - NM - English - 40,00 EUR'];
  const fake = await fakes(messages);
  const app = await start({ CARDMARKET_FILES: fake.url, MS_LOGIN_URL: `${fake.url}/login`, MS_GRAPH_URL: `${fake.url}/graph` });
  try {
    await app.call('PUT', 'state', { state: { tabs: [{ id: 't', name: 'M', transactions: [{ id: 1, type: 'Verkocht', amount: 30, cardName: 'Jirachi ex (PAR 1)', quantity: 1, description: 'Jirachi', date: new Date().toISOString().slice(0, 10) }] }] }, baseRevision: 0 });
    let { body: view } = await app.call('GET', 'v2/overview');
    await app.call('POST', 'import/stock', stock([card, { ...card, articleId: '2', idProduct: 6, name: 'Mew ex (MEW 151)', price: 40, quantity: 1 }]), { 'X-Import-Key': view.importKey });
    await app.call('POST', 'v2/mail/connect', { clientId: CLIENT });
    for (let i = 0; i < 40 && !view.mail.connected; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 50));
      view = (await app.call('GET', 'v2/overview')).body;
    }
    const sync = async () => { view = (await app.call('POST', 'v2/mail/sync')).body; assert.equal(view.mail.error, null); };
    const order = id => view.orders.find(row => row.id === id);
    const sales = async () => (await app.call('GET', 'state')).body.state.tabs[0].transactions.filter(row => /#/.test(row.description) && !row.category).map(row => [row.amount, row.date]);
    const mark = async (ids, body) => { view = (await app.call('POST', 'v2/orders/status', { keys: ids.map(id => order(id).key), ...body })).body; };

    status('1111111', 'SOLD', 'Unpaid', small, '12,00');
    status('1111111', 'Please ship', 'Paid', small, '12,00');
    status('2222222', 'Please ship', 'Paid', large, '40,00');
    messages.push({ internetMessageId: 'w', subject: 'Your withdrawal is being processed', from: from('noreply@cardmarket.com'), receivedDateTime: later(), body: { content: 'You have withdrawn 100,00 EUR' } });
    await app.call('PATCH', 'v2/mail', { folderId: 'f1', folderName: 'Orders', since: '2026-12-01' });
    await sync();
    assert.deepEqual(view.orders.map(row => row.status), ['open', 'open']);
    assert.deepEqual(view.items.map(item => item.quantity), [2]);

    await mark(['1111111', '2222222'], { shippedAt: '2027-01-02' });
    assert.deepEqual([order('1111111').status, order('2222222').status], ['booked', 'open']);
    assert.deepEqual(await sales(), [[12, '2027-01-02']]);
    // Another day moves the sale; clearing it takes the sale back, not the cards.
    await mark(['1111111'], { shippedAt: '2027-01-03' });
    assert.deepEqual(await sales(), [[12, '2027-01-03']]);
    await mark(['1111111'], { shippedAt: '' });
    assert.deepEqual(await sales(), []);
    assert.deepEqual(view.items.map(item => item.quantity), [2]);
    assert.equal((await app.call('POST', 'v2/orders/status', { keys: [order('1111111').key], shippedAt: 'x' })).status, 400);

    // The postage given while shipping is in the booked surplus right away.
    const surplus = async () => (await app.call('GET', 'state')).body.state.tabs[0].transactions.filter(row => row.category === 'surplus').map(row => row.amount);
    const { key } = order('1111111');
    assert.equal((await app.call('POST', 'v2/orders/status', { keys: [key], shippedAt: '2027-01-03', postage: { [key]: 'x' } })).status, 400);
    await mark(['1111111'], { shippedAt: '2027-01-03', postage: { [key]: 1 } });
    assert.equal(order('1111111').shippingCost, 1);
    assert.deepEqual(await surplus(), [order('1111111').result.surplus]);
    await mark(['1111111'], { shippedAt: '' });

    // The arrival mail books both, also when shipping was never marked.
    status('1111111', 'Arrival', 'Arrived', small, '12,00');
    status('2222222', 'Arrival and payment', 'Arrived', large, '40,00');
    // Orders from before the connection: known by card and amount, or to be checked.
    status('3333333', 'Arrival and payment', 'Arrived', ['1x Jirachi ex (Paradox Rift) - NM - English - 30,00 EUR'], '30,00');
    status('4444444', 'Arrival', 'Arrived', small, '12,00');
    await sync();
    assert.deepEqual(['1111111', '2222222', '3333333', '4444444'].map(id => order(id).status), ['booked', 'booked', 'existing', 'review']);
    assert.ok(order('2222222').arrivedAt);
    assert.deepEqual((await sales()).map(([amount]) => amount).sort(), [12, 40]);

    view = (await app.call('POST', `v2/orders/${order('4444444').key}/existing`)).body;
    assert.deepEqual([order('4444444').status, (await sales()).length], ['existing', 2]);
    assert.equal((await app.call('POST', `v2/orders/${order('1111111').key}/existing`)).status, 409);
    assert.equal(order('3333333').result.cost, null);
    view = (await app.call('PATCH', `v2/orders/${order('3333333').key}`, { costs: [0] })).body;
    assert.equal(order('3333333').result.cost, 0);
    assert.equal((await app.call('PATCH', `v2/orders/${order('3333333').key}`, { costs: ['x'] })).status, 400);

    // A cancelled order that was not sold yet gives its cards back.
    status('5555555', 'Please ship', 'Paid', small, '12,00');
    await sync();
    assert.deepEqual(view.items.map(item => item.quantity), [1]);
    status('5555555', 'has been cancelled', 'Cancelled', small, '12,00');
    await sync();
    assert.deepEqual([order('5555555').status, order('5555555').cancelled], ['ignored', true]);
    assert.deepEqual(view.items.map(item => item.quantity), [2]);
  } finally { await app.stop(); fake.stop(); }
});

test('purchase prices for many cards are saved together or not at all', async () => {
  const fake = await fakes([]);
  const app = await start({ CARDMARKET_FILES: fake.url });
  try {
    for (const name of ['Mew ex (MEW 151)', 'Zapdos ex (MEW 145)']) await app.call('POST', 'v2/items', { name, quantity: 2 });
    const ids = (await app.call('GET', 'v2/overview')).body.items.map(item => item.id);
    const saved = await app.call('PATCH', 'v2/items', { items: [{ id: ids[0], cost: 3.5, acquiredAt: '2026-12-01' }, { id: ids[1], cost: 2 }] });
    assert.deepEqual(saved.body.items.map(item => [item.cost, item.unitCost, item.acquiredAt]), [[3.5, 3.5, '2026-12-01'], [2, 2, '']]);
    assert.equal(saved.body.summary.cost, 11);
    for (const [wrong, status] of [[{ id: ids[1], cost: -1 }, 400], [{ id: ids[1], cost: 'x' }, 400], [{ id: ids[1] }, 400], [{ id: 'weg', cost: 1 }, 404]]) {
      assert.equal((await app.call('PATCH', 'v2/items', { items: [{ id: ids[0], cost: 9 }, wrong] })).status, status);
    }
    assert.equal((await app.call('PATCH', 'v2/items', { items: [] })).status, 400);
    assert.equal((await app.call('GET', 'v2/overview')).body.items[0].cost, 3.5);
    const cleared = await app.call('PATCH', 'v2/items', { items: [{ id: ids[0], cost: null }] });
    assert.deepEqual([cleared.body.items[0].cost, cleared.body.items[0].acquiredAt], [null, '2026-12-01']);
  } finally { await app.stop(); fake.stop(); }
});

test('an order of which only the surplus has the number was typed in before', async () => {
  const app = await start();
  try {
    const row = (id, type, amount, description, cardName = '') => ({ id, type, amount, cardName, description, quantity: 1, date: '2026-12-31' });
    const transactions = [row(1, 'Verkocht', 12, card.name, card.name), row(2, 'Gekocht', -0.35, 'Overschot Cardmarket\n#1111111')];
    await app.call('PUT', 'state', { state: { tabs: [{ id: 't1', name: 'Main', transactions }], activeTabId: 't1' }, baseRevision: 0 });
    const { body: view } = await app.call('POST', 'v2/orders', { content: mail('1111111', ['1x Charizard ex (OBF 125) - NM - English - 12,00 EUR'], '12,00') });
    assert.equal(view.orders[0].status, 'existing');
    assert.equal((await app.call('GET', 'state')).body.state.tabs[0].transactions.length, 2);
  } finally { await app.stop(); }
});

test('own rows with an order number stay, and booked sales survive an older copy', async () => {
  const app = await start();
  try {
    const state = transactions => ({ tabs: [{ id: 't1', name: 'Main', transactions }, { id: 't2', name: 'Beurs', transactions: [] }], activeTabId: 't1' });
    const own = (id, description, amount = -4.25) => ({ id, type: 'Gekocht', amount, cardName: '', description, quantity: 1, date: '2026-12-31' });
    const rows = async (tab = 0) => (await app.call('GET', 'state')).body.state.tabs[tab].transactions.map(row => [row.description, row.amount, row.date]);
    await app.call('PUT', 'state', { state: state([own(1, 'Verzendlabel #1111111')]), baseRevision: 0 });
    let view = (await app.call('POST', 'v2/orders', { content: mail('1111111', ['1x Charizard ex (OBF 125) - NM - English - 12,00 EUR'], '12,00') })).body;
    const key = view.key;
    if (view.orders[0].status === 'review') view = (await app.call('POST', `v2/orders/${key}/book`)).body;
    const ship = shippedAt => app.call('POST', 'v2/orders/status', { keys: [key], shippedAt, postage: { [key]: 1 } });
    const sales = async () => (await rows()).filter(([name]) => name.startsWith('Charizard')).map(row => row.slice(1));

    // A purchase with the number is no sale yet.
    await ship('2027-01-02');
    assert.deepEqual(await sales(), [[12, '2027-01-02']]);

    // Another day moves the booking and leaves a refund alone; so does undoing it.
    const before = (await app.call('GET', 'state')).body;
    const refunded = structuredClone(before.state);
    refunded.tabs[0].transactions.push(own(90, 'Terugbetaling koper #1111111', -5));
    refunded.tabs[1].transactions.push(own(91, 'Porto #1111111'));
    await app.call('PUT', 'state', { state: refunded, baseRevision: before.revision });
    await ship('2027-01-03');
    assert.deepEqual(await sales(), [[12, '2027-01-03']]);
    assert.ok((await rows()).some(([name]) => name.startsWith('Terugbetaling')));
    assert.equal((await rows(1)).length, 1, 'no fees in another tab');

    // "Mijn versie bewaren" and an older back-up: the sale comes back.
    for (const extra of [{ force: true, forceSince: 1 }, { rebook: true }]) {
      const { revision } = (await app.call('GET', 'state')).body;
      const { body } = await app.call('PUT', 'state', { state: state([own(1, 'Oud')]), baseRevision: revision, ...extra });
      assert.ok(body.merged);
      assert.deepEqual(await sales(), [[12, '2027-01-03']]);
    }
    // Deleting it in a normal save stays possible.
    const { revision } = (await app.call('GET', 'state')).body;
    await app.call('PUT', 'state', { state: state([own(1, 'Oud')]), baseRevision: revision });
    assert.deepEqual(await sales(), []);

    // A browser that typed on during a merge knows its own save.
    const base = (await app.call('GET', 'state')).body.revision;
    await ship('');
    await ship('2027-01-04');
    const merged = (await app.call('PUT', 'state', { state: state([own(1, 'Oud')]), baseRevision: base })).body;
    assert.ok(merged.merged);
    const next = { state: state([own(1, 'Nieuw')]), baseRevision: base };
    assert.equal((await app.call('PUT', 'state', next)).status, 409);
    assert.equal((await app.call('PUT', 'state', { ...next, own: [merged.saved] })).status, 200);
    assert.deepEqual(await sales(), [[12, '2027-01-04']]);
  } finally { await app.stop(); }
});

test('files outside the public folders are not served', async () => {
  const app = await start();
  try {
    for (const url of ['assets/..%2fserver.mjs', 'assets/..%5cserver.mjs', 'v2/%2e%2e%2fserver.mjs', 'assets/..%2fdata-store/mail.json', 'assets//icon.svg']) assert.equal((await fetch(`${app.base}/${url}`)).status, 404, url);
    assert.equal((await fetch(`${app.base}/assets/icon.svg`)).status, 200);
  } finally { await app.stop(); }
});

test('messages from buyers and a restored back-up do not disturb the orders', async () => {
  const lines = ['1x Charizard ex (Obsidian Flames) - D - English - NM 12,00 EUR'];
  const message = (id, subject, number, day) => ({ internetMessageId: id, subject, from: from('noreply@cardmarket.com'), receivedDateTime: `2026-12-${day}T10:00:00Z`, body: { content: mail(number, lines, '12,00') } });
  const messages = [message('a', 'Cardmarket message from testkoper', '7777777', 10), message('b', 'Sold', '1111111', 11)];
  const fake = await fakes(messages);
  const app = await start({ MS_LOGIN_URL: `${fake.url}/login`, MS_GRAPH_URL: `${fake.url}/graph` });
  try {
    await app.call('PUT', 'state', { state: { tabs: [{ id: 't1', name: 'Main', transactions: [] }], activeTabId: 't1' }, baseRevision: 0 });
    let view = (await app.call('POST', 'v2/mail/connect', { clientId: CLIENT })).body;
    for (let i = 0; i < 60 && !view.mail.connected; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 50));
      view = (await app.call('GET', 'v2/overview')).body;
    }
    const ids = body => body.orders.map(order => order.id).sort();
    view = (await app.call('PATCH', 'v2/mail', { folderId: 'f1', folderName: 'Orders', since: '2026-12-01' })).body;
    assert.deepEqual(ids(view), ['1111111']);
    const { body: saved } = await app.call('GET', 'v2/backup');
    messages.push(message('c', 'Sold', '2222222', 12));
    assert.deepEqual(ids((await app.call('POST', 'v2/mail/sync')).body), ['1111111', '2222222']);
    assert.deepEqual(ids((await app.call('POST', 'v2/backup', saved)).body), ['1111111']);
    assert.deepEqual(ids((await app.call('POST', 'v2/mail/sync')).body), ['1111111', '2222222']);
  } finally { await app.stop(); fake.stop(); }
});

test('a full backup brings back transactions, stock and settings', async () => {
  const app = await start();
  const other = await start();
  try {
    const state = { tabs: [{ id: 't1', name: 'Main', transactions: [{ id: 1, type: 'Gekocht', amount: -15, cardName: card.name, description: card.name, quantity: 3, date: '2026-12-01' }] }], activeTabId: 't1' };
    await app.call('PUT', 'state', { state, baseRevision: 0 });
    await app.call('POST', 'v2/items', { name: 'Charizard ex (OBF 125)', quantity: 2, cost: 5 });
    await app.call('PATCH', 'v2/settings', { lowPercent: 12 });
    const { body: saved } = await app.call('GET', 'v2/backup');
    const key = (await app.call('GET', 'v2/overview')).body.importKey;
    assert.ok(!JSON.stringify(saved).includes(key));

    await other.call('POST', 'v2/items', { name: 'Weg', quantity: 1 });
    const own = (await other.call('GET', 'v2/overview')).body.importKey;
    for (const wrong of [state, { ...saved, inventory: {} }, { ...saved, state: null }]) assert.equal((await other.call('POST', 'v2/backup', wrong)).status, 400);
    const { body: view } = await other.call('POST', 'v2/backup', saved);
    assert.deepEqual(view.items.map(item => [item.name, item.quantity, item.cost]), [['Charizard ex (OBF 125)', 2, 5]]);
    assert.equal(view.settings.lowPercent, 12);
    assert.equal(view.importKey, own);
    assert.equal((await other.call('GET', 'state')).body.state.tabs[0].transactions.length, 1);
    assert.ok(fs.readdirSync(path.join(other.dataDir, 'backups')).some(name => name.startsWith('voor-herstel-')));
    // A page from before the restore cannot put its old version back.
    assert.equal((await other.call('PUT', 'state', { state: { tabs: [] }, baseRevision: 0 })).status, 409);
  } finally { await Promise.all([app.stop(), other.stop()]); }
});

test('every module the page imports is served', async () => {
  const app = await start();
  try {
    const seen = new Set();
    const visit = async url => {
      if (seen.has(url)) return;
      seen.add(url);
      const res = await fetch(url);
      assert.equal(res.status, 200, url);
      const source = await res.text();
      for (const [, next] of source.matchAll(/^(?:import|export)\b[^;]*?from '(\.[^']+)'/gm)) await visit(new URL(next, url).href);
    };
    await visit(`${app.base}/index.html`);
    assert.ok(seen.size > 4);
  } finally { await app.stop(); }
});

test('grading submissions: link a purchase, book the fee, grade and add the slab to the stock', async () => {
  const app = await start();
  try {
    const first = await app.call('GET', 'state');
    const state = { tabs: [{ id: 't', name: 'T', transactions: [
      { id: 1, type: 'Gekocht', amount: -20, description: 'Charizard ex (OBF 125)', cardName: 'Charizard ex (OBF 125)', quantity: 1, date: '2026-01-01' },
      { id: 2, type: 'Gekocht', amount: -30, description: 'Grading Costs', cardName: '', quantity: 1, date: '2026-01-02' },
    ] }], activeTabId: 't' };
    await app.call('PUT', 'state', { state, baseRevision: first.body.revision });
    assert.equal((await app.call('POST', 'v2/grading', { company: 'PSA', cards: [] })).status, 400);
    const made = await app.call('POST', 'v2/grading', { company: 'PSA', fee: 25, shipping: 5, sentAt: '2026-02-01', payment: 'book', cards: [{ name: 'Charizard ex (OBF 125)', purchase: 'Charizard ex (OBF 125)' }] });
    assert.equal(made.status, 200);
    const { submissions: [submission], purchases, loose } = made.body.grading;
    assert.deepEqual([submission.code, submission.cost, submission.costBooked, submission.purchase], ['G-1', 30, true, 20]);
    assert.equal(purchases[0].free, 0);
    assert.equal(loose.length, 1);
    const id = submission.id;
    assert.equal((await app.call('POST', `v2/grading/${id}/stock`, { index: 0 })).status, 400);
    const linked = await app.call('PATCH', `v2/grading/${id}`, { payment: 'tx:2', gradedAt: '2026-03-01', cards: [{ ...submission.cards[0], grade: '10', cert: '123', value: 200 }] });
    assert.deepEqual(linked.body.grading.submissions[0].paid.map(row => row.id), [2]);
    assert.equal((await app.call('GET', 'state')).body.state.tabs[0].transactions.length, 2);
    const stocked = await app.call('POST', `v2/grading/${id}/stock`, { index: 0 });
    const item = stocked.body.items[0];
    assert.deepEqual([item.graded, item.unitCost, item.costSource, item.value], [true, 20, 'grading', 200]);
    assert.equal((await app.call('POST', `v2/grading/${id}/stock`, { index: 0 })).status, 409);
    const removed = await app.call('DELETE', `v2/grading/${id}`);
    assert.deepEqual([removed.body.grading.submissions.length, removed.body.grading.loose.length], [0, 1]);
  } finally { await app.stop(); }
});
