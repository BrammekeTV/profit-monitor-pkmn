const $ = id => document.getElementById(id);

function show({ running = false, message = '', kind = '' } = {}) {
  $('status').textContent = message;
  $('status').className = kind;
  $('all').disabled = $('one').disabled = running;
  $('stop').hidden = !running;
}

async function start(allPages) {
  const { server, key } = await browser.storage.local.get(['server', 'key']);
  if (!server || !key) {
    $('settings').open = true;
    show({ message: 'Vul eerst de koppeling in.', kind: 'error' });
    return;
  }
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!/^https:\/\/www\.cardmarket\.com\/[a-z]{2}\/Pokemon\/Stock\/Offers\//i.test(tab.url || '')) {
    show({ message: 'Open eerst je voorraad op Cardmarket (Verkopen → Mijn aanbiedingen).', kind: 'error' });
    return;
  }
  browser.runtime.sendMessage({ type: 'start', tabId: tab.id, allPages });
}

$('all').addEventListener('click', () => start(true));
$('one').addEventListener('click', () => start(false));
$('stop').addEventListener('click', () => browser.runtime.sendMessage({ type: 'stop' }));

$('form').addEventListener('submit', async event => {
  event.preventDefault();
  const url = new URL($('server').value);
  const key = $('key').value.trim();
  // Asked right away: Firefox only allows this directly after a click.
  // Firefox match patterns have no port, so the host alone is requested.
  const granted = await browser.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
  if (!granted) { show({ message: 'Zonder toestemming kan de add-on je server niet bereiken.', kind: 'error' }); return; }
  try {
    const response = await fetch(`${url.origin}/api/import/stock`, { headers: { 'X-Import-Key': key }, credentials: 'omit' });
    if (!response.ok) throw new Error(response.status === 401 ? 'De koppelsleutel klopt niet.' : `De server gaf fout ${response.status}.`);
    await browser.storage.local.set({ server: url.origin, key });
    $('settings').open = false;
    show({ message: 'Gekoppeld.', kind: 'ok' });
  } catch (error) {
    show({ message: error instanceof TypeError ? 'Geen verbinding met dit adres.' : error.message, kind: 'error' });
  }
});

browser.runtime.onMessage.addListener(message => { if (message.type === 'status') show(message.job); });
browser.storage.local.get(['server', 'key']).then(({ server = '', key = '' }) => {
  $('server').value = server;
  $('key').value = key;
  $('settings').open = !server;
});
browser.runtime.sendMessage({ type: 'job' }).then(show);
