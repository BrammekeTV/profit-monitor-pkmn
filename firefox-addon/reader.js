// Runs inside a Cardmarket stock page and returns what is on it. Reads only.
(() => {
  const path = location.pathname.match(/^\/([a-z]{2})\/Pokemon\/Stock\/Offers\/([\w-]+)/i);
  const params = new URLSearchParams(location.search);
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const label = element => clean(element && (element.getAttribute('aria-label') || element.getAttribute('data-bs-original-title')
    || element.getAttribute('data-original-title') || element.getAttribute('title')));
  const money = value => {
    const match = clean(value).match(/(\d{1,3}(?:\.\d{3})*,\d{2}|\d+\.\d{2})\s*€?/);
    if (!match) return null;
    return Number(match[1].includes(',') ? match[1].replace(/\./g, '').replace(',', '.') : match[1]);
  };
  const LANGUAGE = /^(English|French|German|Spanish|Italian|Portuguese|Japanese|Korean|(?:S|T)-?\s?Chin\w+|\w*\s?\(?Chin(?:ese|ees|esisch|ois|ese|o)\)?(?:\s\(?\p{L}+\)?)?|Thai|Thais|Indonesian|Indonesisch|Russian|Russisch|Dutch|Polish|Engels|Frans|Duits|Spaans|Italiaans|Portugees|Japans|Koreaans|Englisch|Französisch|Deutsch|Spanisch|Italienisch|Portugiesisch|Japanisch|Koreanisch|Anglais|Français|Allemand|Espagnol|Italien|Portugais|Japonais|Coréen|Inglés|Francés|Alemán|Español|Italiano|Portugués|Japonés|Coreano|Inglese|Francese|Tedesco|Spagnolo|Portoghese|Giapponese)$/iu;

  const rows = [...document.querySelectorAll('.article-row')].map(row => {
    const link = row.querySelector('.col-seller a[href*="/Products/"]') || row.querySelector('a[href*="/Products/"]');
    const html = row.outerHTML;
    const attributes = row.querySelector('.product-attributes') || row;
    const labels = [...attributes.querySelectorAll('[aria-label], [data-bs-original-title], [data-original-title], [title]')]
      .filter(element => !element.closest('.product-comments')).map(label);
    const has = pattern => labels.some(value => pattern.test(value));
    const comment = row.querySelector('.product-comments');
    const price = row.querySelector('.price-container .color-primary, .col-offer .color-primary, .price-container');
    const count = row.querySelector('.amount-container .item-count, .item-count');
    return {
      articleId: (row.id.match(/^articleRow(\d+)/) || [])[1] || '',
      // The product number is only present in the address of the card picture.
      idProduct: Number((html.match(/product-images\.s3\.cardmarket\.com\/\d+\/[^/"'\s]+\/(\d+)\//i) || [])[1]) || null,
      name: clean(link && link.textContent),
      url: link ? new URL(link.getAttribute('href'), location.origin).href.split('?')[0] : '',
      setName: label(row.querySelector('.expansion-symbol')),
      condition: clean((row.querySelector('.article-condition .badge') || row.querySelector('.article-condition') || {}).textContent).toUpperCase(),
      language: labels.find(value => LANGUAGE.test(value)) || '',
      reverse: has(/^reverse/i),
      firstEdition: has(/^(first edition|1st edition|eerste editie|erstausgabe|première édition)/i),
      signed: has(/^(signed|gesigneerd|signiert|signée?)/i),
      altered: has(/^(altered|bewerkt|verändert|altérée?)/i),
      comment: comment ? (label(comment.querySelector('[title], [data-bs-original-title], [aria-label]')) || clean(comment.textContent)) : '',
      price: money(price && price.textContent),
      quantity: Number.parseInt(clean(count && count.textContent).replace(/\D/g, ''), 10) || 0,
    };
  });

  const pages = [...document.querySelectorAll('a[href*="site="]')]
    .map(link => Number((link.getAttribute('href').match(/[?&]site=(\d+)/) || [])[1]) || 0);
  const totalText = clean((document.querySelector('.total-count') || {}).textContent).replace(/\D/g, '');
  return {
    isStock: Boolean(path),
    category: path ? path[2] : '',
    page: Number(params.get('site')) || 1,
    lastPage: Math.max(Number(params.get('site')) || 1, ...pages),
    total: totalText ? Number(totalText) : null,
    filtered: [...params].some(([key, value]) => value && !['site', 'sortBy', 'perSite'].includes(key)),
    rows,
    unreadable: rows.filter(row => !row.name || !row.quantity || row.price === null).length,
  };
})();
