// Motions de uma versão. Versões novas guardam `motions` (quantos o briefing pedir);
// versões antigas tinham um único `vinheta`.
const motionsDe = pec => {
  if (Array.isArray(pec?.motions)) return pec.motions.filter(m => m?.cenas?.length);
  return pec?.vinheta?.cenas?.length ? [{ titulo: 'Motion', ...pec.vinheta }] : [];
};
const textoMotion = m => [...(m?.cenas || []).map(c => c.narracao), m?.narracao_final].filter(Boolean).join('\n\n');
// Pesos de cada trecho falado (cenas + final), usados para achar as pausas da voz.
const pesosMotion = m => [...(m?.cenas || []).map(c => Math.max(8, (c.narracao || c.texto || '').length)), Math.max(6, (m?.narracao_final || m?.cta || '').length)];
module.exports = { motionsDe, textoMotion, pesosMotion };
