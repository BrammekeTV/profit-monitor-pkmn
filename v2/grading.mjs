// The Grading page: what is away to be graded, what it cost and what it yielded.
import { GRADING_COMPANY_OPTIONS, formatGrade, getGradingScale } from '../profit-monitor-core.mjs';
import { GRADING_STAGES, stageDate } from '../grading-core.mjs';

export const STAGE_LABELS = { prepare: 'Voorbereiden', sent: 'Verzonden', grading: 'Bij de grader', graded: 'Gegradeerd', returned: 'Terug' };
const NEXT = { prepare: 'Verzonden', sent: 'Aangekomen', grading: 'Cijfers invullen', graded: 'Terug ontvangen' };
const CERT = { PSA: cert => `https://www.psacard.com/cert/${cert}`, CGC: cert => `https://www.cgccards.com/certlookup/${cert}/` };

const HEAD = ['Kaart', 'Cijfer', 'Certificaat', 'Aantal', 'Inkoop p.st.', 'Grading p.st.', 'Waarde p.st.', 'Resultaat', 'Status'];

import { info } from './terms.mjs';

export function createGrading({ esc, money, signed, plural, fmtMoney, fmtDate, thumb, input, euro, field, head, button, figures, exportButton, listing, title, openDialog, closeDialog, act, confirmed, notify, today, getData }) {
  const find = id => getData().grading.submissions.find(submission => submission.id === id);
  const typed = value => (value === '' || value === undefined ? null : Number(value));
  const sum = (list, read) => list.reduce((total, row) => total + read(row), 0);

  // The dates on one line: when it reached each stage and when it is expected back.
  const progress = submission => GRADING_STAGES.filter(stage => submission[stageDate(stage)]).map(stage => `${STAGE_LABELS[stage]} ${fmtDate(submission[stageDate(stage)])}`)
    .concat(submission.stage !== 'returned' && submission.expectedAt ? `Verwacht terug ${fmtDate(submission.expectedAt)}` : []).join(' · ');

  function cardRowHTML(submission, card, index) {
    const cert = card.cert && CERT[submission.company] ? `<a href="${esc(CERT[submission.company](card.cert))}" target="_blank" rel="noopener">${esc(card.cert)}</a>` : esc(card.cert);
    const state = card.sold ? '<span class="v2-tag ok">Verkocht</span>' : card.stocked ? '<span class="v2-tag">In voorraad</span>'
      : card.grade ? button('In voorraad zetten', 'grading-stock', 'small', `${submission.id}:${index}`) : '<span class="dim">Nog geen cijfer</span>';
    return `<tr><td><div class="v2-card"><span class="v2-thumb">${thumb(card.name)}</span><span><strong>${esc(card.name)}</strong>${card.purchaseCompany ? ` <small>Gekocht als ${esc(formatGrade(card.purchaseCompany, card.purchaseGrade))}</small>` : ''}</span></div></td>
      <td>${card.grade ? `<strong>${esc(formatGrade(submission.company, card.grade))}</strong>` : ''}</td><td>${cert}</td><td class="num">${card.quantity}</td>
      <td class="num">${card.unitCost === null ? '<span class="v2-tag warn">onbekend</span>' : money(card.unitCost)}</td><td class="num">${money(submission.share)}</td><td class="num">${money(card.value)}</td><td class="num">${signed(card.result)}</td><td>${state}</td></tr>`;
  }

  function panel(submission) {
    const { stage } = submission;
    return `<section class="v2-block"><header><h2>${esc([submission.company, submission.service].filter(Boolean).join(' '))} <span class="dim">${esc([submission.code, submission.number && `nr. ${submission.number}`, plural(submission.pieces, 'kaart', 'kaarten')].filter(Boolean).join(' · '))}</span></h2>
        <span class="v2-tag ${stage === 'returned' ? 'ok' : submission.overdue ? 'warn' : ''}">${STAGE_LABELS[stage]}${submission.overdue ? ', later dan verwacht' : ''}</span><span class="dim">${esc(progress(submission))}</span>
        <div class="v2-actions">${button('Bewerken', 'grading-edit', 'small', submission.id)}${NEXT[stage] ? button(NEXT[stage], 'grading-step', 'small primary', submission.id) : ''}</div></header>
      ${submission.cost && !submission.costBooked ? `<p class="v2-alert"><span>De gradingkosten staan nog niet in je transacties en tellen dus nog niet mee in je resultaat.</span>${button('Nu boeken', 'grading-book', 'small', submission.id)}</p>` : ''}
      <div class="v2-table-wrap"><table class="v2-table"><thead><tr>${HEAD.map((label, index) => `<th class="${index > 2 && index < 8 ? 'num' : ''}"><span>${label}</span></th>`).join('')}</tr></thead>
        <tbody>${submission.cards.map((card, index) => cardRowHTML(submission, card, index)).join('')}</tbody>
        <tfoot><tr><td colspan="3">Totaal</td><td class="num">${submission.pieces}</td><td class="num">${money(submission.purchase)}</td><td class="num">${money(submission.cost)}</td><td class="num">${money(submission.value)}</td><td class="num">${signed(submission.result)}</td><td></td></tr></tfoot></table></div>
      ${submission.note ? `<p class="v2-note">${esc(submission.note)}</p>` : ''}</section>`;
  }

  function screen() {
    const { submissions, loose } = getData().grading;
    const away = submissions.filter(submission => ['sent', 'grading', 'graded'].includes(submission.stage));
    const cards = submissions.flatMap(submission => submission.cards.map(card => ({ ...card, company: submission.company }))).filter(card => card.grade);
    const pieces = cards.reduce((total, card) => total + card.quantity, 0);
    const average = pieces ? cards.reduce((total, card) => total + Number(card.gradeNumber) * card.quantity, 0) / pieces : 0;
    const tens = cards.filter(card => card.gradeNumber === '10').reduce((total, card) => total + card.quantity, 0);
    const paid = submissions.flatMap(submission => submission.paid).concat(loose).reduce((total, row) => total + row.amount, 0);
    const valued = cards.filter(card => card.result !== null);
    listing('grading', ['Inzending', 'Grader', 'Service', 'Status', 'Verzonden', 'Terug', ...HEAD.slice(0, 8)], submissions.flatMap(row => row.cards.map(card => [row.code, row.company, row.service, STAGE_LABELS[row.stage], row.sentAt, row.returnedAt, card.name, card.grade ? formatGrade(row.company, card.grade) : '', card.cert, card.quantity, card.unitCost, row.share, card.value, card.result])));
    return `${head('Grading', '', (submissions.length ? exportButton('grading') : '') + button('Nieuwe inzending', 'grading-add', 'primary'))}
      ${figures([['Nu onderweg', plural(sum(away, row => row.pieces), 'kaart', 'kaarten'), away.length ? `${esc(fmtMoney(sum(away, row => row.purchase + row.cost)))} aan inkoop en grading` : ''], ['Betaalde gradingkosten', money(paid)], ['Gemiddeld cijfer', pieces ? average.toLocaleString('nl-NL', { maximumFractionDigits: 1 }) : '<span class="dim">–</span>', pieces ? `${tens} van ${pieces} een 10` : ''], [`Resultaat op gegradeerd ${info('graded')}`, valued.length ? signed(sum(valued, card => card.result)) : money(null)]])}
      ${loose.length ? `<p class="v2-alert"><span>${loose.length === 1 ? `Je betaling “${esc(loose[0].description)}” van ${esc(fmtMoney(loose[0].amount))} hoort` : `${loose.length} gradingbetalingen (${esc(fmtMoney(sum(loose, row => row.amount)))}) horen`} nog niet bij een inzending. De kosten tellen al wel mee.</span>${button('Inzending maken', 'grading-add', 'small', loose[0].id)}</p>` : ''}
      ${submissions.length ? submissions.map(panel).join('') : `<div class="v2-panel v2-empty"><h2>Nog geen inzendingen</h2><p>Zet hier de kaarten neer die je laat graden. Koppel je ze aan een aankoop, dan gaat de inkoopprijs vanzelf mee naar de slab.</p>${button('Eerste inzending toevoegen', 'grading-add', 'primary')}</div>`}`;
  }

  // ── form ───────────────────────────────────────────────────────────────
  // A card is an open purchase, a card in stock with its own price, or just a name.
  // A slab counts too: it can be sent in again. Slabs this page made itself only
  // match by their full label, or a graded card would be linked to its own result.
  const purchaseOf = name => {
    const wanted = name.trim().toLowerCase();
    const { purchases } = getData().grading;
    return purchases.find(row => row.label.toLowerCase() === wanted)
      || purchases.find(row => row.gradingCompany && !row.own && row.cardName.toLowerCase() === wanted);
  };
  // What a card was linked to stays, until another name is typed.
  const linkOf = card => (card.purchase ? { purchase: card.purchase, purchaseCompany: card.purchaseCompany, purchaseGrade: card.purchaseGrade } : null);
  const linkedPurchase = link => getData().grading.purchases.find(row => row.cardName === link.purchase && row.gradingCompany === link.purchaseCompany && row.gradingValue === link.purchaseGrade);
  const stockOf = name => getData().items.find(item => !item.graded && item.name.toLowerCase() === name.trim().toLowerCase());
  function hint(name, link) {
    const bought = link ? linkedPurchase(link) : purchaseOf(name);
    if (link && !bought) return 'Gekoppeld aan je aankoop';   // graded, so no longer an open purchase
    if (bought) return `Gekoppeld aan je aankoop${bought.gradingCompany ? ` (${formatGrade(bought.gradingCompany, bought.gradingValue)})` : ''}${bought.since ? ` van ${fmtDate(bought.since)}` : ''}: ${fmtMoney(bought.unitCost)} per stuk, ${bought.quantity} op voorraad`;
    const item = stockOf(name);
    if (item && item.unitCost !== null) return `Uit je voorraad, inkoop ${fmtMoney(item.unitCost)}`;
    return name.trim() ? 'Geen aankoop gevonden; vul zelf de inkoop in' : '';
  }
  const grades = (company, chosen) => `<option value="">Nog geen cijfer</option>${getGradingScale(company).map(row => `<option value="${esc(row.value)}" ${row.value === chosen ? 'selected' : ''}>${esc(row.grade)} ${esc(row.label)}</option>`).join('')}`;
  const cardRow = (company, card = { name: '', quantity: 1, purchase: '', cost: null, grade: '', cert: '', value: null, itemId: '' }) => {
    const link = linkOf(card);
    return `<fieldset class="v2-gradecard" data-card="${esc(JSON.stringify({ itemId: card.itemId, link, name: card.name }))}">
      ${field('Kaart', input('card', card.name, 'required list="v2Purchases" autocomplete="off" placeholder="Kies een aankoop of typ een naam"'), esc(hint(card.name, link)))}
      ${field('Aantal', input('quantity', card.quantity, 'type="number" min="1" step="1" required'))}
      ${field('Inkoop p.st. (€)', euro('cost', link || purchaseOf(card.name) ? '' : card.cost, link || purchaseOf(card.name) ? 'disabled placeholder="uit aankoop"' : ''))}
      ${field('Cijfer', `<select class="v2-input" name="grade">${grades(company, card.grade)}</select>`)}
      ${field('Certificaat', input('cert', card.cert, 'autocomplete="off"'))}
      ${field('Waarde p.st. (€)', euro('value', card.value))}
      ${button('×', 'grading-remove-card', 'quiet')}</fieldset>`;
  };

  function open(submission, loosePayment) {
    const { purchases, loose } = getData().grading;
    const isNew = !submission;
    const row = submission || { company: 'PSA', service: '', number: '', note: '', cards: [undefined], paid: [], fee: loosePayment?.amount ?? null, paidAt: loosePayment?.date || '' };
    const choice = (value, label, selected) => `<option value="${value}" ${selected ? 'selected' : ''}>${label}</option>`;
    const payment = [
      row.paid.length ? choice('keep', `Geboekt: ${esc(fmtMoney(row.paid.reduce((total, paid) => total + paid.amount, 0)))} op ${esc(fmtDate(row.paid[0].date))}`, true) : '',
      row.booked ? '' : choice('book', 'Nieuwe transactie boeken', !loosePayment && (isNew || !row.paid.length)),
      ...loose.map(paid => choice(`tx:${paid.id}`, `Al ingevoerd: ${esc(paid.description)}, ${esc(fmtMoney(paid.amount))} op ${esc(fmtDate(paid.date))}`, loosePayment?.id === paid.id)),
      choice('none', 'Niet boeken', !isNew && !row.paid.length),
    ].join('');
    const seen = new Set(purchases.map(bought => bought.label.toLowerCase()));
    const inStock = getData().items.filter(item => !item.graded && !seen.has(item.name.toLowerCase()));
    openDialog(`<form data-form="grading" data-id="${esc(row.id || '')}" class="v2-wide">${title(isNew ? 'Nieuwe inzending' : `Inzending ${esc(row.code)}`, 'Een cijfer invullen kan later, als de kaarten terug zijn')}
      <div class="v2-fields">${field('Grader', `<select class="v2-input" name="company">${GRADING_COMPANY_OPTIONS.map(company => `<option ${company === row.company ? 'selected' : ''}>${company}</option>`).join('')}</select>`)}
        ${field('Service', input('service', row.service, 'placeholder="Bijvoorbeeld Value Bulk"'))}${field('Inzendnummer', input('number', row.number))}${field('Verwacht terug', input('expectedAt', row.expectedAt, 'type="date"'))}</div>
      <div><h3>Kaarten</h3><div id="v2GradeCards">${row.cards.map(card => cardRow(row.company, card)).join('')}</div>${button('Kaart toevoegen', 'grading-add-card')}
        <datalist id="v2Purchases">${purchases.map(bought => `<option value="${esc(bought.label)}">${esc(`Aankoop, ${fmtMoney(bought.unitCost)} per stuk, ${bought.free} vrij`)}</option>`).join('')}${inStock.map(item => `<option value="${esc(item.name)}">In voorraad</option>`).join('')}</datalist></div>
      <div><h3>Kosten</h3><div class="v2-fields">${field('Gradingkosten (€)', euro('fee', row.fee), 'Totaal voor de hele inzending')}${field('Verzending en overig (€)', euro('shipping', row.shipping))}${field('Betaald op', input('paidAt', row.paidAt, 'type="date"'), 'Leeg: de verzenddatum')}${field('In je transacties', `<select class="v2-input" name="payment">${payment}</select>`, 'Geboekte kosten tellen mee in je statistieken')}</div></div>
      <div><h3>Voortgang</h3><div class="v2-fields">${GRADING_STAGES.slice(1).map(stage => field(STAGE_LABELS[stage], input(stageDate(stage), row[stageDate(stage)], 'type="date"'))).join('')}</div></div>
      ${field('Notitie', input('note', row.note))}
      <footer>${isNew ? '' : button('Verwijderen', 'grading-delete', 'danger left', row.id)}<button class="v2-btn primary">Opslaan</button></footer></form>`);
  }

  const actions = {
    'grading-add': id => open(null, getData().grading.loose.find(row => String(row.id) === id)),
    'grading-edit': id => open(find(id)),
    'grading-add-card': (_, element) => document.getElementById('v2GradeCards').insertAdjacentHTML('beforeend', cardRow(element.closest('form').elements.company.value)),
    'grading-remove-card': (_, element) => element.closest('fieldset').remove(),
    'grading-book': id => act('PATCH', `grading/${id}`, { payment: 'book' }, 'Gradingkosten geboekt.'),
    'grading-step': async id => {
      const submission = find(id);
      const stage = GRADING_STAGES[GRADING_STAGES.indexOf(submission.stage) + 1];
      // Grades have to be typed in, so that step opens the form with today filled in.
      if (stage === 'graded') { open({ ...submission, gradedAt: today() }); document.querySelector('#v2GradeCards [name="grade"]')?.focus(); return; }
      act('PATCH', `grading/${id}`, { [stageDate(stage)]: today() }, `${submission.code}: ${STAGE_LABELS[stage].toLowerCase()}.`);
    },
    'grading-stock': value => { const [id, index] = value.split(':'); act('POST', `grading/${id}/stock`, { index: Number(index) }, 'De slab staat in je voorraad.'); },
    'grading-delete': async id => {
      const { code, booked } = find(id);
      if (await confirmed(`Inzending ${code} verwijderen? ${booked ? 'De geboekte gradingkosten verdwijnen ook uit je transacties. ' : ''}Slabs die al in je voorraad staan blijven staan, maar verliezen hun berekende inkoopprijs.`, 'Verwijderen') && await act('DELETE', `grading/${id}`, undefined, 'Inzending verwijderd.')) closeDialog();
    },
  };

  async function save(form, body) {
    const cards = [...form.querySelectorAll('.v2-gradecard')].map(row => {
      const get = name => row.querySelector(`[name="${name}"]`).value;
      const before = JSON.parse(row.dataset.card);
      const same = get('card').trim() === before.name;
      const bought = same && before.link ? null : purchaseOf(get('card'));
      const link = bought ? { purchase: bought.cardName, purchaseCompany: bought.gradingCompany, purchaseGrade: bought.gradingValue } : same && before.link || { purchase: '' };
      return { name: bought?.cardName || get('card').trim(), ...link, itemId: same ? before.itemId : '', quantity: get('quantity'), cost: link.purchase ? null : typed(get('cost')), grade: get('grade'), cert: get('cert'), value: typed(get('value')) };
    });
    if (!cards.length) { notify('Voeg minstens één kaart toe.'); return; }
    const { company, service, number, expectedAt, note, paidAt, sentAt, arrivedAt, gradedAt, returnedAt, payment } = body;
    const cost = (typed(body.fee) || 0) + (typed(body.shipping) || 0);
    const next = { company, service, number, expectedAt, note, paidAt, sentAt, arrivedAt, gradedAt, returnedAt, cards, fee: typed(body.fee), shipping: typed(body.shipping), payment: payment === 'book' && !cost ? 'none' : payment };
    const { id } = form.dataset;
    if (await act(id ? 'PATCH' : 'POST', id ? `grading/${id}` : 'grading', next, 'Inzending opgeslagen.')) closeDialog();
  }

  // Typing a card shows right away whether a purchase belongs to it.
  function typing(target) {
    const row = target.closest('.v2-gradecard');
    if (!row || target.name !== 'card') return;
    const before = JSON.parse(row.dataset.card);
    const link = target.value.trim() === before.name ? before.link : null;
    const bought = link || purchaseOf(target.value);
    const cost = row.querySelector('[name="cost"]');
    cost.disabled = Boolean(bought);
    cost.placeholder = bought ? 'uit aankoop' : '';
    if (bought) cost.value = '';
    else if (stockOf(target.value)?.unitCost != null) cost.value = stockOf(target.value).unitCost;
    let note = target.parentElement.querySelector('small');
    if (!note) { note = document.createElement('small'); target.after(note); }
    note.textContent = hint(target.value, link);
  }
  function changed(target) {
    if (target.name !== 'company' || target.closest('form')?.dataset.form !== 'grading') return;
    for (const select of target.closest('form').querySelectorAll('[name="grade"]')) select.innerHTML = grades(target.value, select.value);
  }

  return { screen, actions, save, typing, changed };
}
