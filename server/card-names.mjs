// Order mails name a card and its set, but not its number. A full name, like
// "Lapras (HS 24)", is needed to find its picture and its purchase, so the
// number is looked up in the set list of TCGdex.
import fs from 'node:fs';
import { SET_NAMES } from '../profit-monitor-core.mjs';

const API = (process.env.TCGDEX_API || 'https://api.tcgdex.net/v2').replace(/\/$/, '');
const plain = value => String(value ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\[[^\]]*\]|\blv\.\s*\d+/g, ' ')
  .replace(/&|\band\b/g, ' ').replace(/[^a-z0-9]+/g, '');
// "SV Black Star Promos" is called "SVP Black Star Promos" elsewhere.
const plainSet = value => plain(value).replace(/^([a-z]+?)p?(blackstarpromos)$/, '$1$2');

export function createCardNames({ table, fetchImpl = globalThis.fetch }) {
  const read = () => (table ||= JSON.parse(fs.readFileSync(new URL('../data/card-sets.json', import.meta.url), 'utf8')));
  const cards = new Map();

  async function cardsOf(setId) {
    if (!cards.has(setId)) {
      const response = await fetchImpl(`${API}/en/sets/${encodeURIComponent(setId)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`TCGdex ${response.status}`);
      cards.set(setId, (await response.json()).cards || []);
    }
    return cards.get(setId);
  }

  // Every full name this card can have; exactly one means that it is known.
  return async function fullNames(name, setName) {
    const wanted = plainSet(setName);
    if (!wanted) return [];
    const found = [];
    for (const set of read().tcgdex.filter(entry => entry.lang === 'en' && plainSet(entry.name) === wanted)) {
      const code = Object.keys(SET_NAMES).find(key => plainSet(SET_NAMES[key]) === wanted) || set.code || (/^[a-z]+p$/.test(set.id) ? set.id.slice(0, -1).toUpperCase() : '');
      if (!code) continue;
      const base = name.replace(/\s*\([^()]*\)\s*$/, '').trim();
      for (const card of await cardsOf(set.id)) {
        // Promos carry their set in the number: "SWSH198" is written as "SWSH 198".
        if (plain(card.name) === plain(base)) found.push(`${base} (${code} ${/^[a-z]+p$/.test(set.id) ? String(card.localId).replace(/^[A-Z]+/, '') : card.localId})`);
      }
    }
    return [...new Set(found)];
  };
}
