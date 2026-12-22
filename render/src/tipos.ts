export type Paleta = { fundo: string; superficie: string; destaque: string; texto: string; texto_suave: string };
export type Cena = { texto: string; narracao: string };
export type MotionProps = {
  cliente: string;
  titulo: string;
  paleta: Paleta;
  estilo: string;
  cenas: Cena[];
  cta: string;
  narracao_final: string;
  audio: string | null;
  audioDuracao: number | null;
  // Início (s) de cada cena e da fala final, achado nas pausas reais da voz.
  marcas?: number[] | null;
  logo: string | null;
};

export const exemplo: MotionProps = {
  cliente: 'Phaulo Design',
  titulo: 'Foco em Motion atual',
  paleta: { fundo: '#F3F5F2', superficie: '#FFFFFF', destaque: '#1EC87A', texto: '#0D1E2E', texto_suave: '#5B6B78' },
  estilo: 'minimalista',
  cenas: [
    { texto: 'Você sabia?', narracao: 'Você sabia que criativos estáticos perdem atenção do seu cliente em segundos?' },
    { texto: 'Motion não é estética.', narracao: 'O motion design atual não é apenas estética. A hierarquia cinética guia o olhar.' },
    { texto: 'Grids Estruturados', narracao: 'Quando você domina grids estruturados e precisão de fluxo, suas peças se tornam ferramentas de conversão.' },
  ],
  cta: 'Salve este vídeo',
  narracao_final: 'Eleve o nível visual do seu negócio agora. Salve este vídeo e envie uma mensagem no Direct.',
  audio: null,
  audioDuracao: 30,
  logo: null,
};
