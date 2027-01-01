import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addAutoCardImages,
  cardImageKey,
  clearCardImage,
  ensureAppState,
  formatCardPicksForExport,
  getCardImage,
  getCustomCardPicks,
  isCardPicksReminderDue,
  normalizeTransaction,
  normalizeTransactionImages,
  parseCardReference,
  setCardImage,
  snoozeCardPicksReminder,
} from '../profit-monitor-core.mjs';
import { cardImageUrl, createCardImageResolver, findSets, namesMatch, numberVariants, sameCardNumber } from '../card-images.mjs';
import { CARD_IMAGES, cardLanguage, getCardFinish, normalizeLanguage, setCardImageCategory, withLanguage } from '../profit-monitor-core.mjs';

const SERVER_IMG = 'img-0f8fad5b-d9cb-469f-a165-70867728950e.webp';

test('parseCardReference splits name, set code and number', () => {
  assert.deepEqual(parseCardReference('Charizard ex (OBF 125)'), { name: 'Charizard ex', setCode: 'OBF', number: '125' });
  assert.deepEqual(parseCardReference('Moltres (PPS9 PFL 014)'), { name: 'Moltres', setCode: 'PFL', number: '014', prizePack: 'PPS9' });
  assert.deepEqual(parseCardReference('Toxtricity (PPS9 PFL 068) (Holo Version)'), { name: 'Toxtricity', setCode: 'PFL', number: '068', prizePack: 'PPS9' });
  assert.deepEqual(parseCardReference('Umbreon VMAX (EVS 215/203) #123456789'), { name: 'Umbreon VMAX', setCode: 'EVS', number: '215' });
  assert.deepEqual(parseCardReference('Pikachu (Reverse Holo)'), { name: 'Pikachu', setCode: '', number: '' });
  assert.deepEqual(parseCardReference('Raikou (30C VIV 50)'), { name: 'Raikou', setCode: '30C', number: '50', originalSet: 'VIV' });
  assert.deepEqual(parseCardReference('Mega Gardevoir ex'), { name: 'Mega Gardevoir ex', setCode: '', number: '' });
});

test('transaction images survive normalization and reloads; junk is dropped', () => {
  const txn = normalizeTransaction({ type: 'Gekocht', amount: 10, description: 'Booster box', images: [SERVER_IMG, 'javascript:alert(1)', 'data:image/webp;base64,AAAA', SERVER_IMG] });
  assert.deepEqual(txn.images, [SERVER_IMG, 'data:image/webp;base64,AAAA']);
  assert.equal('images' in normalizeTransaction({ type: 'Gekocht', amount: 1, description: 'x' }), false);

  const state = ensureAppState({ tabs: [{ id: 't', name: 'Main', transactions: [{ id: 1, type: 'Gekocht', amount: -10, description: 'Box', images: [SERVER_IMG] }] }], activeTabId: 't' });
  assert.deepEqual(ensureAppState(JSON.parse(JSON.stringify(state))).tabs[0].transactions[0].images, [SERVER_IMG]);
  assert.equal(normalizeTransactionImages(Array(20).fill(0).map((_, i) => `data:image/png;base64,A${i}`)).length, 12);
});

test('card image choices: auto, user pick, none, reset and monthly reminder', () => {
  const card = { id: 'sv03-125', image: 'https://assets.tcgdex.net/en/sv/sv03/125', name: 'Charizard ex', setName: 'Obsidian Flames' };
  const now = new Date('2026-11-15T12:00:00');
  let state = ensureAppState(null);

  state = addAutoCardImages(state, { 'Charizard ex (OBF 125)': card, 'Bad': { id: 'x', image: 'https://evil.example/x' } });
  assert.equal(getCardImage(state, 'charizard ex  (obf 125)').source, 'auto');
  assert.equal(getCardImage(state, 'Bad'), null);
  assert.deepEqual(getCustomCardPicks(state), {});
  assert.equal(state.cardPicksReminderAt, undefined);

  state = setCardImage(state, 'Pikachu (SVP 101)', { ...card, id: 'svp-101', image: 'https://assets.tcgdex.net/en/sv/svp/101' }, 'user', { now });
  assert.equal(state.cardPicksReminderAt, '2026-12-15');
  assert.equal(isCardPicksReminderDue(state, now), false);
  assert.equal(isCardPicksReminderDue(state, new Date('2026-12-15T09:00:00')), true);
  assert.equal(snoozeCardPicksReminder(state, 30, new Date('2026-12-15T09:00:00')).cardPicksReminderAt, '2027-01-14');

  // An automatic match never overrides a hand-picked one.
  state = addAutoCardImages(state, { 'Pikachu (SVP 101)': card });
  assert.equal(getCardImage(state, 'Pikachu (SVP 101)').id, 'svp-101');

  state = setCardImage(state, 'Booster Bundle', null, 'none');
  assert.equal(getCardImage(state, 'Booster Bundle').source, 'none');
  assert.equal(formatCardPicksForExport(getCustomCardPicks(state)),
    'booster bundle = geen afbeelding\npikachu (svp 101) = svp-101 | https://assets.tcgdex.net/en/sv/svp/101 | Obsidian Flames');

  // Saved and loaded again (server / JSON export) keeps everything.
  const reloaded = ensureAppState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(reloaded.cardImages, state.cardImages);
  assert.equal(reloaded.cardPicksReminderAt, '2026-12-15');

  state = clearCardImage(clearCardImage(state, 'Pikachu (SVP 101)'), 'Booster Bundle');
  assert.equal(state.cardPicksReminderAt, undefined);
  assert.equal(cardImageKey('  A  B '), 'a b');
});

test('number helpers', () => {
  assert.deepEqual(numberVariants('014'), ['014', '14']);
  assert.deepEqual(numberVariants('7'), ['7', '007']);
  assert.deepEqual(numberVariants('TG05'), ['TG05', 'TG5', 'TG005']);
  assert.deepEqual(numberVariants('GG4'), ['GG4', 'GG04', 'GG004']);
  assert.ok(sameCardNumber('014', '14'));
  assert.ok(sameCardNumber('TG05', 'tg5'));
  assert.ok(!sameCardNumber('125', '126'));
});

const TABLE = {
  aliases: { EC1: 'E1', XY5t: 'XY5b' },
  tcgdex: [
    { lang: 'en', cards: 200, id: 'sv03', code: 'OBF', name: 'Obsidian Flames' },
    { lang: 'en', cards: 200, id: 'sv03.5', code: 'MEW', name: '151' },
    { lang: 'en', cards: 130, id: 'me02', code: 'PFL', name: 'Phantasmal Flames' },
    { lang: 'en', cards: 112, id: 'mep', code: 'MEP', name: 'MEP Black Star Promos' },
    { lang: 'en', cards: 25, id: '2021swsh', code: 'MCD21', name: "McDonald's Collection 2021" },
    { lang: 'en', cards: 161, id: '30th', code: '30C', name: '30th Celebration' },
    { lang: 'en', cards: 30, id: '30th-c', code: '30C', name: '30th Classic Collection' },
    { lang: 'en', cards: 186, id: 'ecard2', code: 'AQ', name: 'Aquapolis' },
    { lang: 'ja', cards: 92, id: 'M1L', code: '', name: 'メガブレイブ' },
    { lang: 'ja', cards: 69, id: 'SM9b', code: '', name: 'フルメタルウォール' },
    { lang: 'ja', cards: 128, id: 'E1', code: '', name: '基本拡張パック' },
    { lang: 'th', cards: 313, id: 'S-P', code: '', name: 'การ์ดโปรโม' },
  ],
  pokemontcg: [
    { id: 'mcd21', code: 'MCD21', name: "McDonald's Collection 2021" },
    { id: 'ecard2', code: 'AQ', name: 'Aquapolis' },
    { id: 'me55', code: '30C', name: '30th Celebration' },
    { id: 'me55c', code: '30C', name: '30th Celebration: Classic Collection' },
  ],
  numberedNames: { me55c: { 4: 'Charizard', 58: 'Pikachu' } },
};

const T = 'https://assets.tcgdex.net';
const L = 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com';

// A tiny fake TCGdex plus a fake "does this image load" check.
function fakeSources() {
  const calls = [];
  const card = (id, localId, name, image, set, category = 'Pokemon') => ({ id, localId, name, image, set, category });
  const cards = {
    'en/sv03-125': card('sv03-125', '125', 'Charizard ex', `${T}/en/sv/sv03/125`, { id: 'sv03', name: 'Obsidian Flames' }),
    'en/me02-068': card('me02-068', '068', 'Toxtricity', `${T}/en/me/me02/068`, { id: 'me02', name: 'Phantasmal Flames' }),
    'en/30th-154': card('30th-154', '154', 'Gengar ex', `${T}/en/me/30th/154`, { id: '30th', name: '30th Celebration' }),
    'en/30th-004': card('30th-004', '004', 'Bulbasaur', `${T}/en/me/30th/004`, { id: '30th', name: '30th Celebration' }),
    'en/30th-c-004': card('30th-c-004', '004', 'Blastoise', `${T}/en/me/30th-c/004`, { id: '30th-c', name: '30th Classic Collection' }),
    'en/2021swsh-25': card('2021swsh-25', '25', 'Pikachu', undefined, { id: '2021swsh' }),
    'en/mep-063': card('mep-063', '063', 'Quaxly', undefined, { id: 'mep' }),
    'ja/M1L-087': card('M1L-087', '087', 'メガサーナイトex', `${T}/ja/M/M1L/087`, { id: 'M1L', name: 'メガブレイブ' }),
    // Listed with an image address, but no file behind it:
    'ja/SM9b-010': card('SM9b-010', '010', 'カメックスGX', `${T}/ja/SM/SM9b/010`, { id: 'SM9b' }),
    'ja/E1-127': card('E1-127', '127', 'バンギラス', `${T}/ja/e/E1/127`, { id: 'E1' }),
    'en/swsh1-1': card('swsh1-1', '1', 'Core Memory', `${T}/en/me/me02/1`, { id: 'x' }, 'Trainer'),
  };
  const byName = {
    'Charizard ex': [
      { id: 'sv03-125', localId: '125', name: 'Charizard ex', image: `${T}/en/sv/sv03/125` },
      { id: 'sv03.5-6', localId: '6', name: 'Charizard ex', image: `${T}/en/sv/sv03.5/6` },
    ],
    'Mew ex': [{ id: 'sv03.5-151', localId: '151', name: 'Mew ex', image: `${T}/en/sv/sv03.5/151` }],
    'Core Memory': [{ id: 'swsh1-1', localId: '1', name: 'Core Memory', image: `${T}/en/me/me02/1` }],
    Quaxly: [{ id: 'sv1-52', localId: '52', name: 'Quaxly', image: `${T}/en/sv/sv1/52` }],
  };
  const sets = {
    'en/30th-c': { id: '30th-c', name: '30th Classic Collection', cards: [
      { id: '30th-c-001', localId: '001', name: 'Charizard', image: `${T}/en/me/30th-c/001` },
      { id: '30th-c-017', localId: '017', name: 'Raikou', image: `${T}/en/me/30th-c/017` },
      // In the set, but TCGdex has no picture yet:
      { id: '30th-c-010', localId: '010', name: 'Uxie' },
      { id: '30th-c-013', localId: '013', name: 'Buzzwole GX', image: `${T}/en/me/30th-c/013` },
    ] },
    'ja/M1L': { id: 'M1L', name: 'メガブレイブ', cards: [
      { id: 'M1L-001', localId: '001', name: 'フシギダネ', image: `${T}/ja/M/M1L/001` },
      { id: 'M1L-087', localId: '087', name: 'メガサーナイトex', image: `${T}/ja/M/M1L/087` },
    ] },
  };
  const fetchImpl = async url => {
    calls.push(url);
    const u = new URL(url);
    const [, , lang, kind, id] = u.pathname.split('/');
    const json = body => ({ ok: true, status: 200, json: async () => body });
    const missing = { ok: false, status: 404, json: async () => ({}) };
    if (kind === 'sets' && id) return sets[`${lang}/${decodeURIComponent(id)}`] ? json(sets[`${lang}/${decodeURIComponent(id)}`]) : missing;
    if (kind === 'cards' && id) {
      const found = cards[`${lang}/${decodeURIComponent(id)}`];
      return found ? json(found) : missing;
    }
    if (kind === 'cards') {
      const name = u.searchParams.get('name') || '';
      const exact = name.startsWith('eq:');
      const query = exact ? name.slice(3) : name;
      return json(lang === 'en' ? Object.entries(byName)
        .filter(([key]) => (exact ? key === query : key.toLowerCase().includes(query.toLowerCase())))
        .flatMap(([, value]) => value) : []);
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const loadable = new Set([
    ...Object.values(cards).filter(c => c.image && !/SM9b|E1\//.test(c.image)).map(c => `${c.image}/low.webp`),
    `${T}/en/sv/sv03.5/6/low.webp`,
    `${T}/en/me/30th-c/017/low.webp`,
    'https://images.pokemontcg.io/mcd21/25.png',
    'https://images.pokemontcg.io/ecard2/74.png',
    'https://images.pokemontcg.io/me55c/4.png',
    'https://images.pokemontcg.io/me55/4.png',
    `${L}/tpci/MEP/MEP_113_R_EN_SM.png`,
    `${L}/tpci/MEP/MEP_063_R_EN_SM.png`,
    `${L}/tpc/SM9b/SM9b_10_R_JP_SM.png`,
    `${L}/tpc/E1/E1_127_R_JP_SM.png`,
    `${L}/tpc/XY5t/XY5t_44_R_JP_SM.png`,
    `${L}/tpc/S-P/S-P_232_R_JP_SM.png`,
  ]);
  const probes = [];
  const probeImage = async url => { probes.push(url); return loadable.has(url); };
  return { fetchImpl, calls, probeImage, probes };
}

function memoryStorage() {
  const store = new Map();
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k), key: i => [...store.keys()][i], get length() { return store.size; } };
}

function newResolver(sources, storage = memoryStorage()) {
  return createCardImageResolver({ fetchImpl: sources.fetchImpl, storage, probeImage: sources.probeImage, loadSetTable: async () => TABLE });
}

test('findSets: codes, aliases, names and Asian sets', () => {
  assert.deepEqual(findSets(TABLE, 'MCD21').pokemontcg.map(set => set.id), ['mcd21']);
  assert.deepEqual(findSets(TABLE, 'm1L').asia.map(set => set.id), ['M1L']);
  assert.deepEqual(findSets(TABLE, 'EC1').asia.map(set => set.id), ['E1']);
  assert.deepEqual(findSets(TABLE, 'S-P').asia.map(set => set.lang), ['th']);
  assert.deepEqual(findSets(TABLE, '30C').en.map(set => set.id), ['30th', '30th-c']);
  assert.deepEqual(findSets(TABLE, 'MEP', { setName: 'Mega Evolution Black Star Promos' }).en.map(set => set.id), ['mep']);
  assert.ok(namesMatch('Mudkip Lv.7', 'Mudkip'));
  assert.ok(namesMatch('Sharpedo EX', 'Sharpedo-EX'));
  assert.ok(!namesMatch('Charizard', 'Bulbasaur'));
});

test('resolver: the cards that were reported missing', async () => {
  const sources = fakeSources();
  const resolver = newResolver(sources);
  const found = async (name, setName) => (await resolver.resolve(name, { setName })).match;

  assert.equal((await found('Charizard ex (OBF 125)', 'Obsidian Flames')).id, 'sv03-125');
  assert.equal((await found('Toxtricity (PPS9 PFL 068) (Holo Version)')).id, 'me02-068');
  assert.equal((await found('Mega Gardevoir ex (m1L 087)')).lang, 'ja');
  assert.equal((await found('Gengar ex (30C 154)')).id, '30th-154');
  // Same number in 30th Celebration and its Classic Collection: the name decides,
  // and a card whose name doesn't fit is never shown instead.
  assert.equal((await found('Blastoise (30C 004)')).id, '30th-c-004');
  assert.notEqual((await resolver.resolve('Charizard (30C 4)')).status, 'found');

  // Classic Collection in the "(30C VIV 50)" format: by name in the Classic Collection set.
  assert.equal((await found('Raikou (30C VIV 50)')).id, '30th-c-017');
  assert.equal((await resolver.resolve('Zapdos (30C FO 15)')).status, 'none', 'never a main-set card instead');
  assert.equal((await resolver.search('30C VIV 50', { name: 'Raikou' }))[0].id, '30th-c-017');

  // Known card without a picture (none in the set, or a listed one that doesn't load):
  // reported as such, and still offered in the picker so an own image can go with it.
  const uxie = await resolver.resolve('Uxie Lv.55 (30C LA 43)');
  assert.equal(uxie.status, 'noimage');
  assert.equal(uxie.card.id, '30th-c-010');
  assert.equal(uxie.card.image, '');
  assert.equal((await resolver.resolve('Buzzwole GX (30C CIN 57)')).status, 'noimage');
  const picked = await resolver.search('30C LA 43', { name: 'Uxie Lv.55' });
  assert.deepEqual(picked.map(card => card.id), ['30th-c-010']);
  // Unknown name: the whole Classic Collection to choose from, with and without pictures.
  assert.equal((await resolver.search('30C XY 1', { name: 'Somebody' })).length, 4);

  // pokemontcg.io images are never used (it shows a card back for missing ones).
  assert.notEqual((await resolver.resolve('Pikachu (MCD21 25)')).match?.source, 'pokemontcg');
  assert.ok(!sources.probes.some(url => url.includes('images.pokemontcg.io')));
  assert.equal((await found('Quaxly (MEP 063)')).source, 'limitless');
  assert.equal(cardImageUrl((await found('Enamorus (MEP 113)')).image, 'high'), `${L}/tpci/MEP/MEP_113_R_EN_LG.png`);

  // Japanese: TCGdex lists an image that isn't there → Limitless (plain numbers).
  assert.equal(cardImageUrl((await found('Blastoise GX (sm9b 010)')).image), `${L}/tpc/SM9b/SM9b_10_R_JP_SM.png`);
  assert.equal((await found('Tyranitar (EC1 127)')).source, 'limitless');
  assert.equal((await found('Sharpedo EX (XY5t 044)')).source, 'limitless');
  assert.equal((await found('Piplup (S-P 232)')).source, 'limitless');

  // Not in any source: nothing, never an English card with the same name.
  assert.equal((await resolver.resolve('Cubone (CBB3C 04)')).status, 'none');
  assert.equal((await resolver.resolve('Scyther (CLV 006)')).status, 'none');

  const ambiguous = await resolver.resolve('Charizard ex');
  assert.equal(ambiguous.status, 'ambiguous');
  assert.equal(ambiguous.candidates[1].setName, '151');
  assert.equal((await resolver.resolve('Mew ex')).status, 'found');
  assert.equal((await resolver.resolve('Nonexistent card')).status, 'none');
});

test('resolver: card type, caching, picker search', async () => {
  const sources = fakeSources();
  const storage = memoryStorage();
  const resolver = newResolver(sources, storage);

  assert.equal((await resolver.resolve('Charizard ex (OBF 125)', { setName: 'Obsidian Flames' })).match.category, 'Pokemon');
  assert.equal(await resolver.categoryFor('Core Memory'), 'Trainer');

  const before = sources.calls.length;
  await resolver.resolve('Charizard ex (OBF 125)', { setName: 'Obsidian Flames' });
  assert.equal(sources.calls.length, before, 'second lookup comes from the cache');
  await newResolver(sources, storage).resolve('Charizard ex (OBF 125)', { setName: 'Obsidian Flames' });
  assert.equal(sources.calls.length, before, 'a new page reuses the saved cache');

  const browse = await resolver.search('M1L 087');
  assert.equal(browse[0].id, 'M1L-087');
  assert.equal((await resolver.search('MEP 113', { name: 'Enamorus' }))[0].source, 'limitless');
  assert.equal((await resolver.search('sm9b 010'))[0].source, 'limitless');
  assert.equal((await resolver.search('chari')).length, 2);
});

test('finishes: Prize Pack stamp, reverse holo, holo and cosmos', () => {
  assert.deepEqual(getCardFinish('Moltres (PPS9 PFL 014)'), { reverseHolo: false, holo: false, prizePack: true, cosmos: false });
  assert.deepEqual(getCardFinish('Mudkip Lv.7 (GE 80) (Reverse Holo)'), { reverseHolo: true, holo: false, prizePack: false, cosmos: false });
  assert.deepEqual(getCardFinish('Toxtricity (PPS9 PFL 068) (Holo Version)'), { reverseHolo: false, holo: true, prizePack: true, cosmos: true });
  assert.deepEqual(getCardFinish('Pikachu (SVI 063) (Holo)'), { reverseHolo: false, holo: true, prizePack: false, cosmos: false });
  // Variants share one image choice.
  assert.equal(cardImageKey('Mudkip Lv.7 (GE 80) (Reverse Holo)'), cardImageKey('Mudkip Lv.7 (GE 80)'));
});

test('card type is kept and can be changed without losing the image', () => {
  let state = setCardImage(ensureAppState(null), 'Core Memory (POR 070)', { id: 'x', image: `${T}/en/me/x/70`, category: 'Pokemon' }, 'user');
  state = setCardImageCategory(state, 'Core Memory (POR 070)', 'Trainer');
  const entry = getCardImage(state, 'Core Memory (POR 070)');
  assert.equal(entry.category, 'Trainer');
  assert.equal(entry.source, 'user');
  assert.equal(ensureAppState(JSON.parse(JSON.stringify(state))).cardImages['core memory (por 070)'].category, 'Trainer');
});

test('own images: any https link or upload for hand-picked, never for automatic', () => {
  let state = ensureAppState(null);
  state = setCardImage(state, 'Venusaur (CLV 1)', { id: 'eigen', image: 'https://example.com/venusaur.jpg' }, 'user');
  assert.equal(getCardImage(state, 'Venusaur (CLV 1)').image, 'https://example.com/venusaur.jpg');
  state = setCardImage(state, 'Lugia (CLV 2)', { id: 'eigen', image: SERVER_IMG }, 'user');
  assert.equal(getCardImage(state, 'Lugia (CLV 2)').image, SERVER_IMG);
  assert.equal(addAutoCardImages(state, { X: { id: 'x', image: 'https://example.com/x.jpg' } }), state);
  assert.equal(setCardImage(state, 'Y', { id: 'y', image: 'javascript:alert(1)' }, 'user').cardImages.y, undefined);
  assert.match(formatCardPicksForExport(getCustomCardPicks(state)), /lugia \(clv 2\) = eigen upload/);
});

test('built-in picks, and pokemontcg.io links are dropped', () => {
  let state = ensureAppState(null);
  const builtIn = getCardImage(state, 'Piplup (S-P 232)');
  assert.equal(builtIn.builtIn, true);
  assert.equal(builtIn.image, CARD_IMAGES['piplup (s-p 232)'].image);
  // The same choice made by hand is not "own" anymore, so no reminder for it.
  state = setCardImage(state, 'Piplup (S-P 232)', CARD_IMAGES['piplup (s-p 232)'], 'user');
  assert.deepEqual(getCustomCardPicks(state), {});
  // Saved pokemontcg.io images (card backs) disappear, so the card is looked up again.
  const loaded = ensureAppState({ cardImages: {
    'raikou (30c viv 50)': { id: 'me55c-50', image: 'https://images.pokemontcg.io/me55c/50', source: 'user' },
    'eevee (mcd18 11)': { id: 'mcd18-11', image: 'https://images.pokemontcg.io/mcd18/11', source: 'auto' },
  } });
  assert.equal(loaded.cardImages, undefined);
  assert.equal(setCardImage(state, 'X', { id: 'x', image: 'https://images.pokemontcg.io/a/1' }, 'user').cardImages.x, undefined);
});

test('own image → database image once one exists', async () => {
  const { getOwnCardImages, keepOwnCardImage, replaceOwnCardImage } = await import('../profit-monitor-core.mjs');
  // Own upload attached to a TCGdex card that had no picture.
  let state = setCardImage(ensureAppState(null), 'Uxie Lv.55 (30C LA 43)',
    { id: '30th-c-010', image: SERVER_IMG, name: 'Uxie', setName: '30th Classic Collection', lang: 'en', category: 'Pokemon' }, 'user');
  state = setCardImage(state, 'Scyther (CLV 006)', { id: 'eigen', image: 'https://example.com/s.jpg' }, 'user');
  state = setCardImage(state, 'Mew ex', { id: 'sv03.5-151', image: `${T}/en/sv/sv03.5/151` }, 'user');
  assert.deepEqual(getOwnCardImages(state).map(item => item.key), ['uxie lv.55 (30c la 43)', 'scyther (clv 006)']);
  assert.equal(state.cardImages['uxie lv.55 (30c la 43)'].lang, 'en');

  // TCGdex now has Uxie's picture.
  const sources = fakeSources();
  const resolver = newResolver({
    ...sources,
    fetchImpl: async url => (url.endsWith('/en/cards/30th-c-010')
      ? { ok: true, status: 200, json: async () => ({ id: '30th-c-010', localId: '010', name: 'Uxie', image: `${T}/en/me/30th-c/010`, category: 'Pokemon', set: { id: '30th-c', name: '30th Classic Collection' } }) }
      : sources.fetchImpl(url)),
    probeImage: async url => url === `${T}/en/me/30th-c/010/low.webp` || sources.probeImage(url),
  });
  const own = state.cardImages['uxie lv.55 (30c la 43)'];
  const match = await resolver.findDatabaseImage('uxie lv.55 (30c la 43)', own);
  assert.equal(match.image, `${T}/en/me/30th-c/010`);
  assert.equal(await resolver.findDatabaseImage('scyther (clv 006)', state.cardImages['scyther (clv 006)']), null);

  const switched = replaceOwnCardImage(state, 'uxie lv.55 (30c la 43)', match);
  assert.equal(switched.cardImages['uxie lv.55 (30c la 43)'].image, `${T}/en/me/30th-c/010`);
  assert.equal(switched.cardImages['uxie lv.55 (30c la 43)'].source, 'auto');
  assert.ok(!JSON.stringify(switched).includes(SERVER_IMG), 'the upload is no longer referenced, so the server cleans it up');

  const kept = keepOwnCardImage(state, 'uxie lv.55 (30c la 43)');
  assert.equal(kept.cardImages['uxie lv.55 (30c la 43)'].keepOwn, true);
  assert.deepEqual(getOwnCardImages(kept).map(item => item.key), ['scyther (clv 006)']);
  assert.equal(ensureAppState(JSON.parse(JSON.stringify(kept))).cardImages['uxie lv.55 (30c la 43)'].keepOwn, true);
});

test('promos, galleries and Limitless codes learned from the 2026-12 picks', async () => {
  const table = {
    aliases: { SWSH: 'swshp', SM: 'smp' },
    tcgdex: [
      { lang: 'en', cards: 307, id: 'swshp', code: '', name: 'SWSH Black Star Promos' },
      { lang: 'en', cards: 248, id: 'smp', code: 'SMP', name: 'SM Black Star Promos' },
      { lang: 'en', cards: 186, id: 'swsh9', code: 'BRS', name: 'Brilliant Stars' },
      { lang: 'en', cards: 30, id: 'swsh9tg', code: 'BRS:TG', name: 'Brilliant Stars Trainer Gallery' },
      { lang: 'en', cards: 160, id: 'swsh12.5', code: 'CRZ', name: 'Crown Zenith' },
      { lang: 'en', cards: 70, id: 'swsh12.5gg', code: 'CRZ:GG', name: 'Crown Zenith Galarian Gallery' },
    ],
    pokemontcg: [],
  };
  const cards = {
    'en/swshp-SWSH198': { id: 'swshp-SWSH198', localId: 'SWSH198', name: 'Pikachu V', image: `${T}/en/swsh/swshp/SWSH198`, set: { id: 'swshp', name: 'SWSH Black Star Promos' } },
    'en/smp-SM212': { id: 'smp-SM212', localId: 'SM212', name: 'Gyarados-GX', image: `${T}/en/sm/smp/SM212`, set: { id: 'smp', name: 'SM Black Star Promos' } },
    'en/swsh9tg-TG03': { id: 'swsh9tg-TG03', localId: 'TG03', name: 'Octillery', image: `${T}/en/swsh/swsh9tg/TG03`, set: { id: 'swsh9tg', name: 'Brilliant Stars Trainer Gallery' } },
    // Galarian Gallery card without a TCGdex image → Limitless, number without the zero.
    'en/swsh12.5gg-GG04': { id: 'swsh12.5gg-GG04', localId: 'GG04', name: 'Oricorio', set: { id: 'swsh12.5gg', name: 'Crown Zenith Galarian Gallery' } },
  };
  const loadable = new Set([
    ...Object.values(cards).filter(card => card.image).map(card => `${card.image}/low.webp`),
    `${L}/tpci/SP/SP_282_R_EN_SM.png`,
    `${L}/tpci/CRZ/CRZ_GG4_R_EN_SM.png`,
  ]);
  const resolver = createCardImageResolver({
    loadSetTable: async () => table,
    probeImage: async url => loadable.has(url),
    fetchImpl: async url => {
      const [, , lang, kind, id] = new URL(url).pathname.split('/');
      const card = kind === 'cards' && id ? cards[`${lang}/${decodeURIComponent(id)}`] : null;
      if (card) return { ok: true, status: 200, json: async () => card };
      return id ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => [] };
    },
  });
  const found = async name => (await resolver.resolve(name)).match;
  assert.equal((await found('Pikachu V (SWSH 198)')).id, 'swshp-SWSH198');
  assert.equal((await found('Gyarados GX (SM 212)')).id, 'smp-SM212');
  assert.equal((await found('Octillery (BRS TG03)')).id, 'swsh9tg-TG03');
  assert.equal(cardImageUrl((await found('Oricorio (CRZ GG04)')).image), `${L}/tpci/CRZ/CRZ_GG4_R_EN_SM.png`);
  // SWSH promo TCGdex doesn't have: Limitless files it under SP.
  assert.equal(cardImageUrl((await found('Galarian Articuno (SWSH 282)')).image), `${L}/tpci/SP/SP_282_R_EN_SM.png`);
});

test('the 2026-12 picks are built in and no longer count as own picks', () => {
  const picks = {
    'galarian articuno (swsh 282)': 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/SP/SP_282_R_EN.png',
    'raikou (30c viv 50)': 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/30C/30C_CC27_R_EN_LG.png',
    "lt. surge's bargain (m1l 090) (korean)": 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/M1L/M1L_90_R_JP',
  };
  let state = ensureAppState(null);
  for (const [key, image] of Object.entries(picks)) {
    assert.equal(getCardImage(state, key).image, image);
    state = setCardImage(state, key, CARD_IMAGES[key], 'user');
  }
  assert.deepEqual(getCustomCardPicks(state), {});
  assert.equal(getCardImage(state, "Lt. Surge's Bargain (m1L 090) (Korean)").category, 'Trainer');
});

test('built-in picks: every entry is usable under its own key', () => {
  for (const [key, entry] of Object.entries(CARD_IMAGES)) {
    assert.equal(cardImageKey(key), key);
    const found = getCardImage(ensureAppState(null), key);
    assert.equal(found?.builtIn, true, key);
    assert.equal(found.image, entry.image);
    assert.equal(found.category, entry.category);
  }
});

test('card languages: names, tags, set codes and the picture of the right language', async () => {
  for (const [written, language] of [['简体中文', 'S-Chinese'], ['Traditional Chinese', 'T-Chinese'], ['Koreaans', 'Korean'], ['Chinees (traditioneel)', 'T-Chinese'], ['Thai', 'Thai'], ['NM', '']]) assert.equal(normalizeLanguage(written), language, written);
  for (const [name, language] of [['Cubone (CBB3C 04)', 'S-Chinese'], ['Cleffa (SV-P/CS 026)', 'S-Chinese'], ['Mew (CS1.5C 012)', 'S-Chinese'], ['Pikachu (sv8a 001) (Chinese)', 'T-Chinese'], ['Steelix (m1L 073) (Korean)', 'Korean'], ['Gengar ex (30C 154)', ''], ['Pikachu (CSV1C 1) (Chinees)', 'S-Chinese']]) assert.equal(cardLanguage(name), language, name);
  assert.equal(withLanguage('2x Pikachu (sv8a 001)\nMew (CBB3C 01)\nAbra (MEW 63) #123456789', 'T-Chinese'), '2x Pikachu (sv8a 001) (T-Chinese)\nMew (CBB3C 01)\nAbra (MEW 63) (T-Chinese) #123456789');
  assert.equal(parseCardReference('Mew (CS1.5C 012)').setCode, 'CS1.5C');

  const asked = [];
  const cards = {
    'zh-tw/M1L-087': { id: 'M1L-087', localId: '087', name: '超級沙奈朵ex', image: `${T}/zh-tw/M/M1L/087` },
    'ja/M1L-087': { id: 'M1L-087', localId: '087', name: 'メガサーナイトex', image: `${T}/ja/M/M1L/087` },
  };
  const fetchImpl = async url => {
    const path = decodeURIComponent(new URL(url).pathname.replace('/v2/', '')).replace('/cards/', '/');
    asked.push(path);
    return cards[path] ? { ok: true, status: 200, json: async () => cards[path] } : { ok: false, status: 404, json: async () => ({}) };
  };
  const resolver = createCardImageResolver({ fetchImpl, storage: memoryStorage(), probeImage: async url => url.startsWith(T), loadSetTable: async () => TABLE });
  assert.equal((await resolver.resolve('Mega Gardevoir ex (m1L 087) (T-Chinese)')).match.lang, 'zh-tw');
  // No Korean card in the database: the Japanese one has the same number and picture.
  assert.equal((await resolver.resolve('Mega Gardevoir ex (m1L 087) (Korean)')).match.lang, 'ja');
  // A simplified Chinese card never gets a card from another language.
  asked.length = 0;
  assert.equal((await resolver.resolve('Cubone (CBB3C 04)')).status, 'none');
  assert.ok(asked.every(path => path.startsWith('zh-cn/')));
});
