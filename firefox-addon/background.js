// Walks through the stock pages in the tab the user started it in, at the pace
// of a person, and sends the result to the user's own Profit Monitor.
const PAUSE_MS = 3500;
let job = { running: false, message: '', kind: '' };
let stopRequested = false;

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function report(message, kind = '') {
  job = { ...job, message, kind };
  browser.runtime.sendMessage({ type: 'status', job }).catch(() => {});
}

async function openPage(tabId, url) {
  await browser.tabs.update(tabId, { url });
  const deadline = Date.now() + 45000;
  await pause(700);
  while (Date.now() < deadline) {
    const tab = await browser.tabs.get(tabId);
    if (tab.status === 'complete' && tab.url === url) return;
    await pause(300);
  }
  throw new Error('De volgende pagina laadt niet.');
}

const read = async tabId => (await browser.tabs.executeScript(tabId, { file: 'reader.js' }))[0];

async function send(payload) {
  const { server, key } = await browser.storage.local.get(['server', 'key']);
  const response = await fetch(`${server}/api/import/stock`, {
    method: 'POST', credentials: 'omit',
    headers: { 'Content-Type': 'application/json', 'X-Import-Key': key },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `De server gaf fout ${response.status}.`);
  return body;
}

async function run(tabId, allPages) {
  if (job.running) return;
  job = { running: true, message: '', kind: '' };
  stopRequested = false;
  const startedAt = new Date().toISOString();
  try {
    report('Pagina lezen…');
    const tab = await browser.tabs.get(tabId);
    const start = new URL(tab.url);
    let result = await read(tabId);
    if (!result?.isStock) throw new Error('Open eerst je voorraad op Cardmarket (Verkopen → Mijn aanbiedingen).');
    if (allPages && result.page !== 1) {
      start.searchParams.delete('site');
      await pause(PAUSE_MS);
      await openPage(tabId, start.href);
      result = await read(tabId);
    }
    const { category, filtered, total } = result;
    const rows = new Map();
    let unreadable = 0;
    let page = result.page;
    for (;;) {
      if (!result?.isStock || result.category !== category) throw new Error('Cardmarket toont een andere pagina (misschien een controle). Los die op en begin opnieuw; er is niets verstuurd.');
      if (!result.rows.length) throw new Error(`Geen kaarten gevonden op pagina ${page}. Er is niets verstuurd.`);
      unreadable += result.unreadable;
      result.rows.forEach((row, index) => rows.set(row.articleId || `${page}-${index}`, row));
      report(`Pagina ${page} van ${result.lastPage} · ${rows.size} aanbiedingen`);
      if (!allPages || page >= result.lastPage) break;
      await pause(PAUSE_MS);
      if (stopRequested) throw new Error('Gestopt. Er is niets verstuurd.');
      page += 1;
      start.searchParams.set('site', page);
      await openPage(tabId, start.href);
      result = await read(tabId);
    }
    // Only a full, unfiltered list may mark missing cards as sold.
    const complete = allPages && !filtered && unreadable === 0 && (total === null || rows.size >= total);
    report('Versturen naar Profit Monitor…');
    const saved = await send({ category, complete, startedAt, rows: [...rows.values()] });
    const notes = [`${saved.added} nieuw, ${saved.updated} bijgewerkt, ${saved.removed} niet meer te koop.`];
    if (unreadable) notes.push(`${unreadable} aanbiedingen waren niet goed leesbaar.`);
    if (allPages && !complete) notes.push(filtered ? 'Er stond een filter aan, dus verkochte kaarten zijn niet verwijderd.'
      : `Niet alles kwam door (${rows.size}${total ? ` van ${total}` : ''}), dus verkochte kaarten zijn niet verwijderd.`);
    report(notes.join(' '), complete || !allPages ? 'ok' : 'warn');
  } catch (error) {
    report(error instanceof TypeError ? 'Je Profit Monitor-server is niet bereikbaar.' : error.message, 'error');
  } finally {
    job.running = false;
    report(job.message, job.kind);
  }
}

browser.runtime.onMessage.addListener(message => {
  if (message.type === 'start') run(message.tabId, message.allPages);
  if (message.type === 'stop') stopRequested = true;
  if (message.type === 'job') return Promise.resolve(job);
  return undefined;
});
