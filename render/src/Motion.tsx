import React from 'react';
import { AbsoluteFill, Audio, Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { comAlfa, contraste, destaqueParaTexto, luminancia, misturar, textoSobre } from './cores';
import { calcularTempos, FPS } from './tempo';
import { MotionProps, Paleta } from './tipos';

// Curvas: entrada forte (expo out) e saída rápida.
const SAI = Easing.bezier(0.16, 1, 0.3, 1);
const ENTRA = Easing.bezier(0.7, 0, 0.84, 0);
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const INTER = 'Inter, system-ui, sans-serif';
const ORBI = 'Orbitron, Inter, sans-serif';

// Área segura do Instagram (Reels): topo 250, base 420, direita 180, esquerda 60. Margem visual de 90.
const M = { esq: 90, dir: 180, topo: 260, base: 440 };

type Cores = Paleta & { destaqueTexto: string; sobreDestaque: string; claro: boolean };

const palavrasDe = (t: string) => String(t || '').split(/\s+/).filter(Boolean);
const limpa = (w: string) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%]/g, '');

// Palavra de destaque: a que tem número, senão a mais longa (5+ letras).
function palavraChave(texto: string) {
  const ws = palavrasDe(texto);
  const num = ws.findIndex(w => /\d/.test(w));
  if (num >= 0) return num;
  let melhor = -1, tam = 4;
  ws.forEach((w, i) => { const n = limpa(w).length; if (n > tam) { tam = n; melhor = i; } });
  return melhor;
}

function tamanhoTitulo(texto: string) {
  const ws = palavrasDe(texto);
  const maior = Math.max(1, ...ws.map(w => w.length));
  const total = texto.length;
  const porLargura = Math.floor(860 / (maior * 0.6));
  const porTotal = total <= 12 ? 168 : total <= 20 ? 140 : total <= 30 ? 116 : 100;
  return Math.max(72, Math.min(168, porLargura, porTotal));
}

// ---------- Fundo: cor, grade de 90 px e luz ambiente ----------
const Fundo: React.FC<{ c: Cores; total: number }> = ({ c, total }) => {
  const f = useCurrentFrame();
  const deriva = interpolate(f, [0, total], [0, -90]);
  const pulso = 0.5 + 0.5 * Math.sin((f / FPS) * ((2 * Math.PI) / 6));
  const linha = comAlfa(c.texto, c.claro ? 0.05 : 0.045);
  return (
    <AbsoluteFill style={{ background: c.fundo, overflow: 'hidden' }}>
      <AbsoluteFill style={{
        backgroundImage: `linear-gradient(${linha} 1px, transparent 1px), linear-gradient(90deg, ${linha} 1px, transparent 1px)`,
        backgroundSize: '90px 90px', backgroundPosition: `0px ${deriva}px`,
      }} />
      <div style={{
        position: 'absolute', width: 1300, height: 1300, borderRadius: '50%', left: -380, top: 980 + 60 * pulso,
        background: `radial-gradient(circle, ${comAlfa(c.destaque, c.claro ? 0.16 : 0.22)} 0%, transparent 62%)`,
      }} />
      <div style={{
        position: 'absolute', width: 900, height: 900, borderRadius: '50%', right: -420, top: -260,
        background: `radial-gradient(circle, ${comAlfa(c.destaque, c.claro ? 0.09 : 0.12)} 0%, transparent 65%)`,
      }} />
    </AbsoluteFill>
  );
};

// ---------- Topo: marca do cliente, contador de cenas e barra de progresso ----------
const Topo: React.FC<{ c: Cores; cliente: string; logo: string | null; atual: number; total: number; totalFrames: number }> = ({ c, cliente, logo, atual, total, totalFrames }) => {
  const f = useCurrentFrame();
  const entra = interpolate(f, [0, 18], [0, 1], { ...clamp, easing: SAI });
  const prog = interpolate(f, [0, totalFrames], [0, 1], clamp);
  return (
    <AbsoluteFill style={{ opacity: entra }}>
      <div style={{ position: 'absolute', left: M.esq, right: M.dir, top: M.topo - 40, height: 4, background: comAlfa(c.texto, 0.1), borderRadius: 4, overflow: 'hidden' }}>
        <div style={{ width: `${prog * 100}%`, height: '100%', background: c.destaque }} />
      </div>
      <div style={{ position: 'absolute', left: M.esq, right: M.dir, top: M.topo, display: 'flex', justifyContent: 'space-between', alignItems: 'center', transform: `translateY(${(1 - entra) * -20}px)` }}>
        {logo ? <Img src={logo} style={{ height: 56, maxWidth: 360, objectFit: 'contain' }} /> : (
          <span style={{ fontFamily: ORBI, fontWeight: 700, fontSize: 24, letterSpacing: '0.18em', textTransform: 'uppercase', color: c.texto }}>{cliente}</span>
        )}
        <span style={{ fontFamily: ORBI, fontWeight: 500, fontSize: 22, letterSpacing: '0.16em', color: c.texto_suave }}>
          {String(Math.min(atual, total)).padStart(2, '0')} <span style={{ opacity: 0.5 }}>/ {String(total).padStart(2, '0')}</span>
        </span>
      </div>
    </AbsoluteFill>
  );
};

// ---------- Título cinético: palavras sobem por máscara, uma a uma ----------
const Titulo: React.FC<{ texto: string; c: Cores; dur: number; top: number; atraso?: number }> = ({ texto, c, dur, top, atraso = 4 }) => {
  const f = useCurrentFrame();
  const ws = palavrasDe(texto);
  const chave = palavraChave(texto);
  const tam = tamanhoTitulo(texto);
  const saida = dur - 10;
  return (
    <div style={{ position: 'absolute', left: M.esq, right: M.dir - 60, top, display: 'flex', flexWrap: 'wrap', columnGap: tam * 0.24, rowGap: 0 }}>
      {ws.map((w, i) => {
        const ini = atraso + i * 3;
        const entra = interpolate(f, [ini, ini + 20], [1, 0], { ...clamp, easing: SAI });
        const sai = interpolate(f, [saida + i, saida + i + 9], [0, 1], { ...clamp, easing: ENTRA });
        const destaque = i === chave;
        return (
          <span key={i} style={{ display: 'inline-block', overflow: 'hidden', paddingBottom: tam * 0.08, lineHeight: 0.98 }}>
            <span style={{
              display: 'inline-block', fontFamily: INTER, fontWeight: 800, letterSpacing: '-0.035em',
              fontSize: destaque ? tam * 1.08 : tam, color: destaque ? c.destaqueTexto : c.texto,
              transform: `translateY(${(entra * 105) - (sai * 105)}%) rotate(${entra * 4}deg)`, transformOrigin: 'left bottom',
            }}>{w}</span>
          </span>
        );
      })}
    </div>
  );
};

// ---------- Elementos gráficos por cena (variam para dar ritmo) ----------
const Arcos: React.FC<{ c: Cores; dur: number }> = ({ c, dur }) => {
  const f = useCurrentFrame();
  const giro = Math.floor(interpolate(f, [0, dur], [0, 2], clamp)) * 90;
  const raios = [150, 230, 310];
  return (
    <svg width={760} height={760} viewBox="0 0 760 760" style={{ position: 'absolute', right: -120, top: 330, transform: `rotate(${giro}deg)`, transition: 'none' }}>
      {raios.map((r, i) => {
        const comp = (Math.PI * 2 * r) / 4;
        const p = interpolate(f, [6 + i * 5, 34 + i * 5], [0, 1], { ...clamp, easing: SAI });
        return (
          <path key={i} d={`M ${380 - r} 380 A ${r} ${r} 0 0 1 380 ${380 - r}`} fill="none"
            stroke={i === 1 ? c.destaque : comAlfa(c.texto, i === 0 ? 0.16 : 0.1)} strokeWidth={34} strokeLinecap="butt"
            strokeDasharray={comp} strokeDashoffset={comp * (1 - p)} />
        );
      })}
      <rect x={380 - 17} y={380 - 17} width={34} height={34} fill={c.destaque} opacity={interpolate(f, [28, 40], [0, 1], clamp)} />
    </svg>
  );
};

const Modulos: React.FC<{ c: Cores }> = ({ c }) => {
  const f = useCurrentFrame();
  const cols = 4, lins = 3, lado = 92, gap = 16;
  return (
    <div style={{ position: 'absolute', right: M.dir - 40, top: 400, display: 'grid', gridTemplateColumns: `repeat(${cols}, ${lado}px)`, gap }}>
      {Array.from({ length: cols * lins }).map((_, i) => {
        const p = interpolate(f, [6 + i * 2, 22 + i * 2], [0, 1], { ...clamp, easing: SAI });
        const cheio = [1, 4, 6, 11].includes(i);
        return <div key={i} style={{
          width: lado, height: lado, borderRadius: i === 6 ? lado : 10,
          background: cheio ? c.destaque : 'transparent', border: cheio ? 'none' : `2px solid ${comAlfa(c.texto, 0.16)}`,
          transform: `scale(${p})`, opacity: p,
        }} />;
      })}
    </div>
  );
};

const Indice: React.FC<{ c: Cores; n: number }> = ({ c, n }) => {
  const f = useCurrentFrame();
  const x = interpolate(f, [0, 30], [220, 0], { ...clamp, easing: SAI });
  return (
    <div style={{
      position: 'absolute', right: 40, top: 300, fontFamily: ORBI, fontWeight: 700, fontSize: 460, lineHeight: 1,
      color: 'transparent', WebkitTextStroke: `3px ${comAlfa(c.texto, 0.14)}`, transform: `translateX(${x}px)`,
      opacity: interpolate(f, [0, 16], [0, 1], clamp),
    }}>{String(n).padStart(2, '0')}</div>
  );
};

// Três peças geométricas que entram de direções diferentes e se encaixam.
const Pecas: React.FC<{ c: Cores }> = ({ c }) => {
  const f = useCurrentFrame();
  const p = (ini: number) => interpolate(f, [ini, ini + 26], [0, 1], { ...clamp, easing: SAI });
  const a = p(4), b = p(9), d = p(14);
  const s = 2.2;
  return (
    <svg width={163 * s} height={173 * s} viewBox="0 0 163 173" style={{ position: 'absolute', right: M.dir - 20, top: 380, overflow: 'visible' }}>
      <path d="M35,1.5H95A68,68 0 0 1 161.75,56.5H126.42A34,34 0 0 0 95,35.5H35Z" fill={c.destaque} transform={`translate(${(1 - a) * 160} ${(1 - a) * -120})`} opacity={a} />
      <path d="M1,35.5H35V103.5A34,34 0 0 0 69,137.5V171.5A68,68 0 0 1 1,103.5Z" fill={comAlfa(c.texto, 0.85)} transform={`translate(${(1 - b) * -180} 0)`} opacity={b} />
      <path d="M69,103.5H95A34,34 0 0 0 126.42,82.5H161.75A68,68 0 0 1 95,137.5H69Z" fill={c.destaque} transform={`translate(0 ${(1 - d) * 200})`} opacity={d} />
    </svg>
  );
};

// Contador grande quando a cena traz um número (ex.: 30%).
const Contador: React.FC<{ c: Cores; texto: string }> = ({ c, texto }) => {
  const f = useCurrentFrame();
  const m = /(\d+(?:[.,]\d+)?)\s*(%|x|mil|k)?/i.exec(texto);
  if (!m) return null;
  const alvo = parseFloat(m[1].replace(',', '.'));
  const v = interpolate(f, [4, 40], [0, alvo], { ...clamp, easing: SAI });
  const dec = /[.,]/.test(m[1]) ? 1 : 0;
  return (
    <div style={{ position: 'absolute', left: M.esq, top: 380, fontFamily: ORBI, fontWeight: 700, fontSize: 210, color: c.destaqueTexto, letterSpacing: '-0.02em' }}>
      {v.toFixed(dec).replace('.', ',')}<span style={{ fontSize: 120 }}>{m[2] || ''}</span>
    </div>
  );
};

// ---------- Legenda: narração com as palavras acendendo conforme a fala ----------
const Legenda: React.FC<{ c: Cores; texto: string; durFrames: number }> = ({ c, texto, durFrames }) => {
  const f = useCurrentFrame();
  const ws = palavrasDe(texto);
  if (!ws.length) return null;
  const pesos = ws.map(w => w.length + 2);
  const soma = pesos.reduce((a, b) => a + b, 0);
  const util = durFrames * 0.94, ini = 3;
  const marcas: number[] = []; let acc = 0;
  for (const p of pesos) { marcas.push(ini + (acc / soma) * util); acc += p; }
  const atual = Math.max(0, marcas.filter(m => m <= f).length - 1);
  // Mostra um bloco de até ~7 palavras por vez.
  const tamBloco = 7;
  const bloco = Math.floor(atual / tamBloco);
  const ws0 = bloco * tamBloco;
  const visiveis = ws.slice(ws0, ws0 + tamBloco);
  const entraBloco = interpolate(f, [marcas[ws0] - 4, marcas[ws0] + 4], [0, 1], { ...clamp, easing: SAI });
  const aparece = interpolate(f, [0, 8], [0, 1], clamp) * interpolate(f, [durFrames - 6, durFrames], [1, 0], clamp);
  // Caixa da legenda sempre com contraste para o texto (a 'superfície' da paleta pode ser escura num fundo claro).
  const caixa = contraste(c.superficie, c.texto) >= 4.5 ? c.superficie : c.claro ? '#FFFFFF' : misturar(c.fundo, '#FFFFFF', 0.08);
  return (
    <div style={{ position: 'absolute', left: M.esq, right: M.dir, bottom: M.base, opacity: aparece }}>
      <div style={{
        display: 'inline-flex', flexWrap: 'wrap', gap: '0 14px', padding: '22px 28px', borderRadius: 24,
        background: comAlfa(caixa, c.claro ? 0.94 : 0.86), border: `1px solid ${comAlfa(c.texto, 0.1)}`,
        boxShadow: `0 20px 50px ${comAlfa('#000000', c.claro ? 0.08 : 0.3)}`,
        transform: `translateY(${(1 - entraBloco) * 16}px)`,
      }}>
        {visiveis.map((w, k) => {
          const i = ws0 + k;
          const dito = i < atual, agora = i === atual;
          return <span key={i} style={{
            fontFamily: INTER, fontWeight: 600, fontSize: 44, lineHeight: 1.3,
            color: agora ? c.destaqueTexto : dito ? c.texto : comAlfa(c.texto, 0.38),
          }}>{w}</span>;
        })}
      </div>
    </div>
  );
};

// ---------- Transição entre cenas: duas faixas que varrem a tela ----------
const Varredura: React.FC<{ c: Cores }> = ({ c }) => {
  const f = useCurrentFrame(); // 0..16, cobre em 8 e revela em 16
  const y1 = f < 8 ? interpolate(f, [0, 8], [100, 0], { ...clamp, easing: ENTRA }) : interpolate(f, [8, 16], [0, -100], { ...clamp, easing: SAI });
  const y2 = f < 10 ? interpolate(f, [2, 10], [100, 0], { ...clamp, easing: ENTRA }) : interpolate(f, [10, 18], [0, -100], { ...clamp, easing: SAI });
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <AbsoluteFill style={{ background: c.destaque, transform: `translateY(${y1}%) skewY(-4deg)`, transformOrigin: 'left' }} />
      <AbsoluteFill style={{ background: c.claro ? c.texto : c.superficie, transform: `translateY(${y2}%) skewY(-4deg)`, transformOrigin: 'left' }} />
    </AbsoluteFill>
  );
};

// ---------- Cena ----------
const Cena: React.FC<{ c: Cores; texto: string; narracao: string; dur: number; indice: number }> = ({ c, texto, narracao, dur, indice }) => {
  const f = useCurrentFrame();
  const temNumero = /\d/.test(texto);
  const variante = temNumero ? 'contador' : ['arcos', 'pecas', 'modulos', 'indice'][indice % 4];
  const zoom = interpolate(f, [0, dur], [1, 1.035]);
  return (
    <AbsoluteFill style={{ transform: `scale(${zoom})`, transformOrigin: '30% 55%' }}>
      {variante === 'arcos' && <Arcos c={c} dur={dur} />}
      {variante === 'pecas' && <Pecas c={c} />}
      {variante === 'modulos' && <Modulos c={c} />}
      {variante === 'indice' && <Indice c={c} n={indice + 1} />}
      {variante === 'contador' && <Contador c={c} texto={texto} />}
      <Titulo texto={variante === 'contador' ? (texto.replace(/\d+(?:[.,]\d+)?\s*(%|x|mil|k)?/i, '').replace(/\s+/g, ' ').trim() || texto) : texto} c={c} dur={dur} top={temNumero ? 690 : 820} />
      <Legenda c={c} texto={narracao} durFrames={dur} />
    </AbsoluteFill>
  );
};

// ---------- Final: chamada, botão e assinatura ----------
const Final: React.FC<{ c: Cores; cta: string; narracao: string; dur: number; cliente: string; logo: string | null }> = ({ c, cta, narracao, dur, cliente, logo }) => {
  const f = useCurrentFrame();
  const botao = interpolate(f, [16, 36], [0, 1], { ...clamp, easing: SAI });
  const assina = interpolate(f, [dur - 50, dur - 26], [0, 1], { ...clamp, easing: SAI });
  const revela = interpolate(f, [dur - 44, dur - 14], [0, 100], { ...clamp, easing: SAI });
  return (
    <AbsoluteFill>
      <Titulo texto={cta || 'Fale com a gente'} c={c} dur={dur + 20} top={700} />
      <div style={{
        position: 'absolute', left: M.esq, top: 1060, display: 'inline-flex', alignItems: 'center', gap: 18,
        padding: '26px 40px', borderRadius: 999, background: c.destaque, color: c.sobreDestaque,
        fontFamily: INTER, fontWeight: 800, fontSize: 40, transform: `translateY(${(1 - botao) * 40}px)`, opacity: botao,
      }}>
        {cliente || 'Saiba mais'}
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke={c.sobreDestaque} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </div>
      <Legenda c={c} texto={narracao} durFrames={Math.max(30, dur - 54)} />
      <AbsoluteFill style={{ background: c.fundo, opacity: assina, alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ clipPath: `inset(0 ${100 - revela}% 0 0)`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22 }}>
          {logo ? <Img src={logo} style={{ maxWidth: 720, maxHeight: 300, objectFit: 'contain' }} /> : (
            <span style={{ fontFamily: INTER, fontWeight: 800, fontSize: 104, letterSpacing: '-0.04em', color: c.texto }}>{cliente}</span>
          )}
          <span style={{ fontFamily: ORBI, fontWeight: 500, fontSize: 24, letterSpacing: `${0.12 + 0.12 * (revela / 100)}em`, textTransform: 'uppercase', color: c.texto_suave }}>{cta}</span>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const Motion: React.FC<MotionProps> = (p) => {
  const { durationInFrames } = useVideoConfig();
  const f = useCurrentFrame();
  const claro = luminancia(p.paleta.fundo) > 0.4;
  const c: Cores = { ...p.paleta, claro, destaqueTexto: destaqueParaTexto(p.paleta.destaque, p.paleta.fundo), sobreDestaque: textoSobre(p.paleta.destaque) };
  const T = calcularTempos(p);
  const cenas = p.cenas.length ? p.cenas : [{ texto: p.titulo, narracao: '' }];
  const fr = (s: number) => Math.round(s * FPS);
  const atual = Math.max(1, T.inicio.filter(s => fr(s) <= f).length);
  return (
    <AbsoluteFill style={{ background: c.fundo }}>
      <Fundo c={c} total={durationInFrames} />
      {cenas.map((cena, i) => (
        <Sequence key={i} from={fr(T.inicio[i])} durationInFrames={fr(T.dur[i])} layout="none">
          <Cena c={c} texto={cena.texto} narracao={cena.narracao} dur={fr(T.dur[i])} indice={i} />
        </Sequence>
      ))}
      <Sequence from={fr(T.finalInicio)} durationInFrames={durationInFrames - fr(T.finalInicio)} layout="none">
        <Final c={c} cta={p.cta} narracao={p.narracao_final} dur={durationInFrames - fr(T.finalInicio)} cliente={p.cliente} logo={p.logo} />
      </Sequence>
      <Sequence from={0} durationInFrames={fr(T.finalInicio)} layout="none">
        <Topo c={c} cliente={p.cliente} logo={p.logo} atual={atual} total={cenas.length} totalFrames={durationInFrames} />
      </Sequence>
      {T.inicio.slice(1).concat([T.finalInicio]).map((s, i) => (
        <Sequence key={'v' + i} from={fr(s) - 8} durationInFrames={20} layout="none"><Varredura c={c} /></Sequence>
      ))}
      {p.audio ? <Audio src={/^https?:/.test(p.audio) ? p.audio : staticFile(p.audio)} /> : null}
    </AbsoluteFill>
  );
};
