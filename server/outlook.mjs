// Reads one mail folder of an Outlook.com account through Microsoft Graph.
// Signing in uses the device code flow: the user enters a short code on
// microsoft.com, so this app never sees the password. The only permission asked
// for is Mail.Read; nothing in the mailbox can be changed or sent.
import fs from 'node:fs';

const LOGIN = (process.env.MS_LOGIN_URL || 'https://login.microsoftonline.com/consumers/oauth2/v2.0').replace(/\/$/, '');
const GRAPH = (process.env.MS_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/$/, '');
const SCOPE = 'offline_access https://graph.microsoft.com/Mail.Read';
const EMPTY = { clientId: '', refreshToken: '', folderId: '', folderName: '', since: '', lastReceived: '', seen: [], lastSync: null, error: null };

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms).unref?.(); });

export function createOutlook({ file, writeAtomic, log = () => {}, onMail }) {
  let data = { ...EMPTY };
  let access = null;      // { token, until }
  let login = null;       // { userCode, url, expiresAt }
  let syncing = null;
  let round = 0;          // a sync stops when folder or account changed meanwhile
  let saving = Promise.resolve();

  try {
    data = { ...EMPTY, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    if (error.code !== 'ENOENT') log('mail.json onleesbaar, koppel Outlook opnieuw:', error.message);
  }

  function save() {
    const job = saving.then(async () => {
      await writeAtomic(file, JSON.stringify(data));
      await fs.promises.chmod(file, 0o600).catch(() => {});
    });
    saving = job.catch(() => {});
    return job;
  }

  async function stopSync() {
    round += 1;
    await syncing;
  }

  async function rewind(since) {
    const at = Date.parse(since);
    if (Number.isNaN(at) || !data.refreshToken) return;
    await stopSync();
    Object.assign(data, { seen: [], lastReceived: new Date(at).toISOString() });
    await save();
  }

  async function post(endpoint, params) {
    const response = await fetch(`${LOGIN}/${endpoint}`, {
      method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(30000),
    });
    return { ok: response.ok, body: await response.json().catch(() => ({})) };
  }

  const describe = body => String(body.error_description || body.error || 'Onbekende fout').split(/\r?\n/)[0].slice(0, 300);

  async function connect(clientId) {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId)) throw Object.assign(new Error('Dit is geen geldig client-id'), { status: 400 });
    const { ok, body } = await post('devicecode', { client_id: clientId, scope: SCOPE });
    if (!ok) throw Object.assign(new Error(describe(body)), { status: 502 });
    const attempt = { userCode: body.user_code, url: body.verification_uri, expiresAt: Date.now() + body.expires_in * 1000 };
    login = attempt;
    data.error = null;
    pollLogin(attempt, clientId, body.device_code, body.interval || 5).catch(error => {
      if (login === attempt) login = null;
      data.error = error.message;
    });
    return status();
  }

  async function pollLogin(attempt, clientId, deviceCode, interval) {
    let pause = interval;
    while (login === attempt && Date.now() < attempt.expiresAt) {
      await wait(pause * 1000);
      if (login !== attempt) return;
      const { ok, body } = await post('token', {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: deviceCode,
      });
      if (login !== attempt) return;
      if (ok) {
        login = null;
        await stopSync();
        access = { token: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 };
        // A new sign-in can be another account: folder and history start over.
        data = { ...EMPTY, clientId, refreshToken: body.refresh_token };
        await save();
        log('Outlook gekoppeld');
        return;
      }
      if (body.error === 'slow_down') pause += 5;
      else if (body.error !== 'authorization_pending') throw new Error(describe(body));
    }
    if (login === attempt) throw new Error('De inlogcode is verlopen, probeer het opnieuw');
  }

  async function token() {
    if (!data.refreshToken) throw Object.assign(new Error('Outlook is nog niet gekoppeld'), { status: 409 });
    if (access && Date.now() < access.until) return access.token;
    const { ok, body } = await post('token', {
      grant_type: 'refresh_token', client_id: data.clientId, refresh_token: data.refreshToken, scope: SCOPE,
    });
    if (!ok) {
      throw new Error(body.error === 'invalid_grant' ? 'De koppeling met Outlook is verlopen, koppel opnieuw' : describe(body));
    }
    access = { token: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 };
    if (body.refresh_token && body.refresh_token !== data.refreshToken) {
      data.refreshToken = body.refresh_token;
      await save();
    }
    return access.token;
  }

  async function graph(url) {
    // Next-page links come from the response; never send the token elsewhere.
    if (!url.startsWith(`${GRAPH}/`)) throw new Error('Onverwacht adres van Microsoft Graph');
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${await token()}`, Prefer: 'outlook.body-content-type="html"' },
      signal: AbortSignal.timeout(60000),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Outlook: ${body.error?.message || `HTTP ${response.status}`}`);
    return body;
  }

  async function all(url) {
    const rows = [];
    for (let next = url; next;) {
      const page = await graph(next);
      rows.push(...page.value);
      next = page['@odata.nextLink'];
    }
    return rows;
  }

  async function folders(parent = '', prefix = '', depth = 0) {
    const rows = await all(`${GRAPH}/me/mailFolders${parent ? `/${encodeURIComponent(parent)}/childFolders` : ''}?$top=100`);
    const result = [];
    for (const row of rows) {
      const name = prefix + row.displayName;
      result.push({ id: row.id, name, count: row.totalItemCount });
      if (row.childFolderCount && depth < 5) result.push(...await folders(row.id, `${name} / `, depth + 1));
    }
    return result;
  }

  async function configure({ folderId, folderName, since }) {
    if (!folderId || !/^\d{4}-\d{2}-\d{2}$/.test(since || '')) throw Object.assign(new Error('Kies een map en een startdatum'), { status: 400 });
    await stopSync();
    // Another folder or date: look again. Orders that are known stay untouched.
    if (folderId !== data.folderId || since !== data.since) Object.assign(data, { lastReceived: '', seen: [] });
    Object.assign(data, { folderId, folderName: String(folderName || '').slice(0, 200), since });
    await save();
  }

  function sync() {
    if (!data.refreshToken || !data.folderId) return Promise.resolve({ processed: 0 });
    syncing ||= (async () => {
      const mine = round;
      let processed = 0;
      try {
        // A day of overlap, because mails can be moved into the folder later.
        const from = data.lastReceived ? new Date(Date.parse(data.lastReceived) - 86400000).toISOString() : `${data.since}T00:00:00Z`;
        const query = new URLSearchParams({
          $filter: `receivedDateTime ge ${from}`, $orderby: 'receivedDateTime asc', $top: '50',
          $select: 'id,internetMessageId,subject,from,receivedDateTime,body',
        });
        const messages = await all(`${GRAPH}/me/mailFolders/${encodeURIComponent(data.folderId)}/messages?${query.toString().replace(/\+/g, "%20")}`);
        const seen = new Set(data.seen);
        for (const message of messages) {
          if (round !== mine) break;
          const key = message.internetMessageId || message.id;
          if (seen.has(key)) continue;
          const sender = String(message.from?.emailAddress?.address || '').toLowerCase();
          // Anyone can send a mail that looks like an order.
          if (/@(?:[\w-]+\.)*cardmarket\.com$/.test(sender)) {
            await onMail({ subject: message.subject || '', text: message.body?.content || '', receivedAt: message.receivedDateTime });
            processed += 1;
          }
          seen.add(key);
          data.seen = [...seen].slice(-2000);
          data.lastReceived = message.receivedDateTime;
          await save();
        }
        data.error = null;
      } catch (error) {
        data.error = error.message;
        log('Mail ophalen mislukt:', error.message);
      }
      data.lastSync = new Date().toISOString();
      await save();
      return { processed, error: data.error };
    })().finally(() => { syncing = null; });
    return syncing;
  }

  async function disconnect() {
    login = null;
    await stopSync();
    access = null;
    data = { ...EMPTY, clientId: data.clientId };
    await save();
  }

  function status() {
    return {
      connected: Boolean(data.refreshToken), clientId: data.clientId,
      folderId: data.folderId, folderName: data.folderName, since: data.since,
      lastSync: data.lastSync, error: data.error, syncing: Boolean(syncing),
      login: login && { userCode: login.userCode, url: login.url, expiresAt: login.expiresAt },
    };
  }

  return { connect, disconnect, folders: () => folders(), configure, rewind, sync, status };
}
