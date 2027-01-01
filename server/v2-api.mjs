// Routes for inventory, orders, prices and the Outlook connection.
import crypto from 'node:crypto';

const same = (a, b) => {
  const hash = value => crypto.createHash('sha256').update(String(value)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
};

const BACKUP_FORMAT = 'profit-monitor-v2';

export function createV2Api({ backups, service, prices, outlook, readJson, sendJson }) {
  const overview = () => ({ ...service.overview(), mail: outlook.status() });

  // The Firefox add-on has its own key, so it never needs the app's login.
  async function importStock(req, res) {
    if (!same(req.headers['x-import-key'] || '', service.importKey())) return sendJson(res, 401, { error: 'Koppelsleutel klopt niet' });
    if (req.method === 'GET') return sendJson(res, 200, { ok: true });
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
    return sendJson(res, 200, await service.importStock(await readJson(req)));
  }

  async function handle(req, res, pathname, query) {
    const parts = pathname.slice('/api/v2/'.length).split('/').map(decodeURIComponent);
    const [area, id, action] = parts;
    const route = `${req.method} ${area}${id ? '/:id' : ''}${action ? `/${action}` : ''}`;
    const named = `${req.method} ${parts.join('/')}`;
    const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readJson(req) : {};

    switch (named) {
      case 'GET overview': return sendJson(res, 200, overview());
      case 'GET backup': return sendJson(res, 200, { format: BACKUP_FORMAT, savedAt: new Date().toISOString(), state: backups.state(), inventory: service.exportData() });
      case 'POST backup': {
        if (body.format !== BACKUP_FORMAT || !Array.isArray(body.state?.tabs)) return sendJson(res, 400, { error: 'Dit is geen volledige back-up' });
        await backups.keep();
        await service.restoreData(body.inventory, () => backups.restore(body.state));
        // Orders that came in after the backup are read from the mail again.
        await outlook.rewind(body.savedAt);
        return sendJson(res, 200, overview());
      }
      case 'GET products': return sendJson(res, 200, prices.search(query.get('q') || ''));
      case 'PATCH items': await service.updateCosts(body.items); return sendJson(res, 200, overview());
      case 'PATCH settings': await service.updateSettings(body); return sendJson(res, 200, overview());
      case 'POST orders/status': await service.setOrderStatus(body.keys, body); return sendJson(res, 200, overview());
      case 'POST import-key': await service.renewKey(); return sendJson(res, 200, overview());
      case 'POST prices/refresh': await prices.refresh(); await service.daily(); return sendJson(res, 200, overview());
      case 'POST mail/connect': await outlook.connect(String(body.clientId || '').trim()); return sendJson(res, 200, overview());
      case 'GET mail/folders': return sendJson(res, 200, await outlook.folders());
      case 'PATCH mail': await outlook.configure(body); await outlook.sync(); return sendJson(res, 200, overview());
      case 'POST mail/sync': await outlook.sync(); return sendJson(res, 200, overview());
      case 'DELETE mail': await outlook.disconnect(); return sendJson(res, 200, overview());
    }
    switch (route) {
      case 'POST items': await service.addItem(body); return sendJson(res, 200, overview());
      case 'PATCH items/:id': await service.updateItem(id, body); return sendJson(res, 200, overview());
      case 'DELETE items/:id': await service.removeItem(id); return sendJson(res, 200, overview());
      case 'GET items/:id/prices': return sendJson(res, 200, service.priceHistory(id));
      case 'POST grading': await service.addSubmission(body); return sendJson(res, 200, overview());
      case 'PATCH grading/:id': await service.updateSubmission(id, body); return sendJson(res, 200, overview());
      case 'DELETE grading/:id': await service.removeSubmission(id); return sendJson(res, 200, overview());
      case 'POST grading/:id/stock': await service.stockSlab(id, body); return sendJson(res, 200, overview());
      case 'POST orders': { const key = await service.addOrder(body); return sendJson(res, 200, { ...overview(), key }); }
      case 'PATCH orders/:id': await service.updateOrder(id, body); return sendJson(res, 200, overview());
      case 'GET orders/:id/text': return sendJson(res, 200, { text: service.orderText(id) });
      case 'POST orders/:id/book': await service.bookOrder(id); return sendJson(res, 200, overview());
      case 'POST orders/:id/undo': await service.undoOrder(id); return sendJson(res, 200, overview());
      case 'POST orders/:id/existing': await service.markExisting(id); return sendJson(res, 200, overview());
      case 'POST orders/:id/ignore': await service.ignoreOrder(id, true); return sendJson(res, 200, overview());
      case 'POST orders/:id/restore': await service.ignoreOrder(id, false); return sendJson(res, 200, overview());
    }
    return sendJson(res, 404, { error: 'Not found' });
  }

  return { handle, importStock };
}
