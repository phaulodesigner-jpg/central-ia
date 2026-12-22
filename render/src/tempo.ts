import { MotionProps } from './tipos';

export const FPS = 30;

export type Tempos = { inicio: number[]; dur: number[]; finalInicio: number; finalDur: number; total: number };

// Divide a duração da narração entre as cenas na proporção do que a voz fala em cada uma.
export function calcularTempos(p: MotionProps): Tempos {
  const cenas = p.cenas.length ? p.cenas : [{ texto: p.titulo || ' ', narracao: '' }];
  const audio = p.audio && p.audioDuracao && p.audioDuracao > 1 ? p.audioDuracao : 0;
  let dur: number[];
  let finalDur: number;
  if (audio && p.marcas && p.marcas.length === cenas.length + 1) {
    // Cenas cortadas nas pausas da voz: cada cena começa exatamente quando a sua fala começa.
    const m = p.marcas;
    const inicio = m.slice(0, cenas.length).map((t, i) => (i === 0 ? 0 : t));
    const durs = inicio.map((t, i) => Math.max(0.8, m[i + 1] - t));
    const fi = m[cenas.length];
    const fd = Math.max(2.4, audio - fi + 1.6);
    return { inicio, dur: durs, finalInicio: fi, finalDur: fd, total: fi + fd };
  }
  if (audio) {
    const pesos = cenas.map(c => Math.max(8, (c.narracao || c.texto || '').length));
    const pf = Math.max(6, (p.narracao_final || p.cta || '').length);
    const soma = pesos.reduce((a, b) => a + b, 0) + pf;
    dur = pesos.map(w => Math.max(1.6, (audio * w) / soma));
    finalDur = Math.max(3, (audio * pf) / soma + 1.6);
  } else {
    dur = cenas.map(c => Math.max(2.4, (c.narracao || c.texto).length / 14));
    finalDur = 3.6;
  }
  const inicio: number[] = [];
  let acc = 0;
  for (const d of dur) { inicio.push(acc); acc += d; }
  return { inicio, dur, finalInicio: acc, finalDur, total: acc + finalDur };
}
