// Utilitários de cor: contraste e ajuste da cor de destaque para uso em texto.

const rgb = (hex: string): [number, number, number] => {
  const h = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  const n = h ? parseInt(h[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const hex = (c: number[]) => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

export const luminancia = (cor: string) => {
  const [r, g, b] = rgb(cor).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contraste = (a: string, b: string) => {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

export const misturar = (a: string, b: string, t: number) => {
  const [p, q] = [rgb(a), rgb(b)];
  return hex(p.map((v, i) => v + (q[i] - v) * t));
};

export const comAlfa = (cor: string, alfa: number) => {
  const [r, g, b] = rgb(cor);
  return `rgba(${r},${g},${b},${alfa})`;
};

// Destaque legível como texto sobre o fundo: escurece (fundo claro) ou clareia (fundo escuro) até ter contraste.
export const destaqueParaTexto = (destaque: string, fundo: string) => {
  const claro = luminancia(fundo) > 0.4;
  let cor = destaque;
  for (let i = 0; i < 12 && contraste(cor, fundo) < 3.2; i++) cor = misturar(cor, claro ? '#000000' : '#ffffff', 0.12);
  return cor;
};

// Cor do texto sobre a cor de destaque (botões, faixas).
export const textoSobre = (cor: string) => (contraste(cor, '#ffffff') >= 2.2 ? '#ffffff' : '#0b0f14');
