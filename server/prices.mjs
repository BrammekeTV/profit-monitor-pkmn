// Cardmarket's public daily files (no login or API key needed):
//   priceGuide/price_guide_6.json          trend, low and averages per product
//   productList/products_*_6.json          names, to add products by hand
// They are refreshed once a day, so this checks a few times a day and only
// downloads a file when it has changed.
import fsp from 'node:fs/promises';
import path from 'node:path';

const BASE = (process.env.CARDMARKET_FILES || 'https://downloads.s3.cardmarket.com/productCatalog').replace(/\/$/, '');
const FILES = {
  prices: 'priceGuide/price_guide_6.json',
  singles: 'productList/products_singles_6.json',
  sealed: 'productList/products_nonsingles_6.json',
};

const positive = value => (typeof value === 'number' && value > 0 ? value : null);

export function createPrices({ dir, log = () => {}, writeAtomic }) {
  let guide = new Map();
  let products = [];
  const status = { date: null, checkedAt: null, error: null, products: 0 };
  let running = null;

  function usePrices(json) {
    const next = new Map();
    for (const row of json.priceGuides) {
      // Numbers only and in a fixed order: this is ~100,000 products.
      next.set(row.idProduct, [row.trend, row.low, row.avg30, row['trend-holo'], row['low-holo'], row['avg30-holo']].map(positive));
    }
    if (!next.size) throw new Error('Prijsbestand is leeg');
    guide = next;
    status.date = String(json.createdAt).slice(0, 10);
    status.products = next.size;
  }

  const useProducts = lists => {
    products = lists.flatMap(json => json.products.map(row => ({
      idProduct: row.idProduct, name: row.name, category: row.categoryName, search: row.name.toLowerCase(),
    })));
  };

  const local = key => path.join(dir, `${key}.json`);

  async function download(key) {
    const headers = {};
    try { headers['If-Modified-Since'] = (await fsp.stat(local(key))).mtime.toUTCString(); } catch { /* first time */ }
    const response = await fetch(`${BASE}/${FILES[key]}`, { headers, signal: AbortSignal.timeout(120000) });
    if (response.status === 304) return false;
    if (!response.ok) throw new Error(`Cardmarket gaf HTTP ${response.status}`);
    const body = await response.text();
    const json = JSON.parse(body);
    if (!Array.isArray(json.priceGuides || json.products)) throw new Error('Onverwachte inhoud in het prijsbestand');
    await writeAtomic(local(key), body);
    const modified = new Date(response.headers.get('last-modified') || Date.now());
    await fsp.utimes(local(key), modified, modified);
    return true;
  }

  async function load() {
    const read = async key => JSON.parse(await fsp.readFile(local(key), 'utf8'));
    try { usePrices(await read('prices')); } catch (error) { if (error.code !== 'ENOENT') log('Prijsbestand onleesbaar:', error.message); }
    try { useProducts([await read('singles'), await read('sealed')]); } catch (error) { if (error.code !== 'ENOENT') log('Productlijst onleesbaar:', error.message); }
  }

  function refresh() {
    running ||= (async () => {
      try {
        await fsp.mkdir(dir, { recursive: true });
        const changed = await Promise.all(Object.keys(FILES).map(download));
        if (changed.some(Boolean) || !guide.size) await load();
        status.error = null;
        log(`Cardmarket-prijzen van ${status.date}: ${status.products} producten`);
      } catch (error) {
        // Yesterday's prices stay in use.
        status.error = error.message;
        log('Cardmarket-prijzen ophalen mislukt:', error.message);
      } finally {
        status.checkedAt = new Date().toISOString();
        running = null;
      }
    })();
    return running;
  }

  return {
    load, refresh,
    status: () => ({ ...status, refreshing: Boolean(running) }),
    get(idProduct) {
      const row = guide.get(idProduct);
      if (!row) return null;
      const [trend, low, avg30, trendHolo, lowHolo, avg30Holo] = row;
      return { trend, low, avg30, trendHolo, lowHolo, avg30Holo };
    },
    search(query, limit = 30) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return [];
      return products.filter(row => words.every(word => row.search.includes(word)))
        .sort((a, b) => a.name.length - b.name.length)
        .slice(0, limit)
        .map(({ search, ...row }) => ({ ...row, trend: guide.get(row.idProduct)?.[0] ?? null }));
    },
  };
}
