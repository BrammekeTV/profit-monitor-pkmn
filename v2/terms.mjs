// The terms behind the figures, each explained once, and the small "i" that shows them.
export const TERMS = {
  saldo: ['Saldo', 'Al het geld dat binnenkwam min alles wat eruit ging. Kaarten die je nog hebt, tellen dus als uitgave zolang ze niet verkocht zijn.'],
  net: ['Winst op verkopen', 'Opbrengst van wat verkocht is, min de inkoop van precies die kaarten en min kosten zoals commissie, porto en verpakking. Wat nog in voorraad ligt, telt niet mee. Is een inkoopprijs onbekend, dan telt de hele opbrengst als winst.'],
  sold: ['Verkocht', 'Wat kopers voor je producten betaalden, zonder verzendkosten en vóór commissie.'],
  bought: ['Ingekocht', 'Wat je uitgaf aan kaarten, sealed en bulk. Het verschil met vorige maand heeft geen kleur, omdat meer inkopen niet goed of slecht is.'],
  compare: ['Vergelijking met vorige maand', 'Vergelijkt deze maand tot nu toe met de hele vorige maand. In het begin van een maand ligt het bedrag daardoor meestal nog lager.'],
  stockCost: ['Ingekocht voor', 'De inkoopprijs van alles wat nu in voorraad ligt. Daaronder staat hoeveel de trendwaarde daarvan afwijkt, alleen voor kaarten waarvan beide bedragen bekend zijn.'],
  asking: ['Te koop voor en trendwaarde', 'Te koop voor is het totaal van je vraagprijzen. Waard volgens trend is dezelfde voorraad tegen de trendprijs van Cardmarket. Het verschil rekent alleen met producten die allebei hebben.'],
  trend: ['Trend', 'De trendprijs van Cardmarket, gebaseerd op recente verkopen. Staat er 30d bij, dan lag de trend onder het goedkoopste aanbod en gebruikt de app het gemiddelde van 30 dagen.'],
  difference: ['Vraag/trend', 'Hoeveel je vraagprijs boven (+) of onder (−) de trendprijs ligt. Een gekleurd vakje betekent dat de prijs opvallend te laag of te hoog is.'],
  value: ['Waarde', 'De trendprijs maal het aantal. Voor een gegradeerde kaart telt de waarde die je zelf invult.'],
  stockProfit: ['Winst in voorraad', 'De waarde volgens trend min je inkoop, als je nu alles voor de trendprijs zou verkopen. Commissie en verzending zijn er niet af.'],
  fees: ['Kosten', 'Commissie, verpakking en het verschil tussen de porto en wat de koper voor verzending betaalde. Groen met een min: de koper betaalde meer verzending dan al je kosten samen, dus je hield geld over.'],
  orderNet: ['Netto', 'Artikelen plus betaalde verzending, min commissie, porto, verpakking en inkoop. Zolang de porto ontbreekt, rekent de app met een schatting.'],
  surplus: ['Verzending min porto', 'Wat kopers voor verzending betaalden min wat jij aan porto kwijt was. In je transacties heet dit overschot.'],
  commission: ['Commissie', 'Wat Cardmarket inhoudt op een verkoop. Staat het niet in de mail, dan rekent de app met het percentage uit Instellingen.'],
  counted: ['In resultaat', 'Wanneer een order als verkocht telt: na verzending, of pas na aankomst bij orders boven het grensbedrag uit Instellingen.'],
  other: ['Kosten en overig', 'Alles wat geen product is, zoals verpakking, grading, commissie, verzending en overschot.'],
  spending: ['Kosten', 'Al het geld dat eruit ging, per soort. Kaarten die je nog hebt, tellen dus mee. Bij verzendkosten staat alleen porto die de koper niet betaalde. Overdracht van winst tussen periodes telt niet mee, omdat dat geen kosten zijn.'],
  cardProfit: ['Winst per kaart', 'Opbrengst min inkoop van de verkochte kaart. Kosten van de hele order, zoals commissie en porto, zitten hier niet in.'],
  yield: ['Rendement', 'De winst als percentage van de inkoop. Kocht je iets voor € 10 en verkocht je het voor € 15, dan is dat +50%.'],
  margin: ['Marge', 'Het resultaat als percentage van de opbrengst. Van € 15 opbrengst met € 5 winst is de marge 33%.'],
  stockChange: ['Voorraad', 'Het verschil tussen winst op verkopen en saldo. Koop je meer in dan je verkoopt, dan zit dat geld in je voorraad.'],
  graded: ['Resultaat op gegradeerd', 'De waarde van je gegradeerde kaarten, of de verkoopprijs, min de inkoop van de kaart en de kosten van grading.'],
  roi: ['ROI', 'Het verschil van de trade als percentage van wat jij weggaf.'],
};

export const info = key => `<button type="button" class="v2-info" data-info="${key}" aria-label="Uitleg: ${TERMS[key][0]}">i</button>`;

// Shown on hover and keyboard focus; a click or tap keeps it open.
export function installInfo() {
  const tip = Object.assign(document.createElement('div'), { className: 'v2-tip', id: 'v2Tip' });
  tip.setAttribute('role', 'tooltip');
  tip.setAttribute('popover', 'manual');
  document.body.append(tip);
  let owner = null;
  let pinned = false;
  const hide = () => {
    if (!owner) return;
    owner.removeAttribute('aria-describedby');
    owner = null; pinned = false;
    tip.hidePopover?.();
  };
  const show = button => {
    if (owner === button) return;
    hide();
    const [name, text] = TERMS[button.dataset.info];
    tip.replaceChildren(Object.assign(document.createElement('strong'), { textContent: name }), text);
    owner = button;
    button.setAttribute('aria-describedby', tip.id);
    tip.showPopover?.();
    const at = button.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = tip;
    tip.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - width / 2, innerWidth - width - 8))}px`;
    tip.style.top = `${at.bottom + 6 + height > innerHeight ? Math.max(8, at.top - height - 6) : at.bottom + 6}px`;
  };
  const buttonAt = event => event.target.closest?.('.v2-info');
  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch' || pinned) return;
    const button = buttonAt(event);
    if (button) show(button); else hide();
  });
  document.addEventListener('focusin', event => {
    const button = buttonAt(event);
    if (button?.matches(':focus-visible')) show(button); else if (!button) hide();
  });
  // Before the table, tile or dialog underneath reacts to the same click.
  document.addEventListener('click', event => {
    const button = buttonAt(event);
    if (!button) { hide(); return; }
    event.preventDefault(); event.stopPropagation();
    if (pinned && owner === button) hide(); else { show(button); pinned = true; }
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && owner) { event.preventDefault(); event.stopPropagation(); hide(); }
  }, true);
  document.addEventListener('scroll', hide, true);
  addEventListener('resize', hide);
}
