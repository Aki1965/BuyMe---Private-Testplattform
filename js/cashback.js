const eur = new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'});

export const euro = cents => eur.format(cents/100);

export function offerAmountCents(input) {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(String(input ?? '').trim());
  const cents = match ? Number(match[1])*100 + Number((match[2] ?? '').padEnd(2,'0')) : 0;
  if (cents < 1 || cents > 10000000) throw Error('Bitte einen Betrag zwischen 0,01 € und 100.000,00 € mit höchstens zwei Nachkommastellen eingeben.');
  return cents;
}

// Inputs are integer cents. Round each charge half up before computing the next.
export function cashbackFees(cashbackCents) {
  const net = Math.floor((cashbackCents*15+50)/100);
  const vat = Math.floor((net*19+50)/100);
  return {net,vat,gross:net+vat,total:cashbackCents+net+vat};
}
