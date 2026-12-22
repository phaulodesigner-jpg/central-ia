// Peças finais do PhauloDesign Studio IA: desenha as artes (PNG) e a vinheta animada (vídeo)
// no próprio navegador, a partir da especificação que o Diretor de Arte entrega. Sem custo e sem servidor.
(function () {
  const TAM = { feed: [1080, 1350], story: [1080, 1920], quadrado: [1080, 1080] };
  const FONTE = 'Inter, "Segoe UI", Arial, sans-serif';
  const fontesProntas = (async () => {
    try { await Promise.all(['300', '400', '500', '600', '700'].map(w => document.fonts.load(`${w} 64px Inter`))); } catch {}
  })();

  // ---------- utilidades ----------
  const hexRgb = h => { const n = parseInt(String(h).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const rgba = (h, a) => { const [r, g, b] = hexRgb(h); return `rgba(${r},${g},${b},${a})`; };
  const luz = h => { const [r, g, b] = hexRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contraste = (a, b) => { const [x, y] = [luz(a), luz(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  // Garante leitura: se a cor do texto não contrasta com o fundo, usa branco ou quase preto.
  const legivel = (txt, fundo, min = 4.5) => (contraste(txt, fundo) >= min ? txt : (contraste('#ffffff', fundo) >= contraste('#111111', fundo) ? '#ffffff' : '#111111'));
  const ease = t => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
  const easeBack = t => { t = Math.min(1, Math.max(0, t)); const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

  // Quebra o texto em linhas e escolhe o maior corpo que cabe na caixa.
  function ajustar(ctx, texto, maxW, maxH, maxT, minT, peso, entre = 1.08, caixaAlta = false) {
    const t = caixaAlta ? texto.toUpperCase() : texto;
    const palavras = t.split(/\s+/).filter(Boolean);
    for (let tam = maxT; tam >= minT; tam -= 2) {
      ctx.font = `${peso} ${tam}px ${FONTE}`;
      const linhas = []; let atual = [];
      for (const p of palavras) {
        const teste = [...atual, p].join(' ');
        if (ctx.measureText(teste).width <= maxW || !atual.length) atual.push(p);
        else { linhas.push(atual); atual = [p]; }
      }
      if (atual.length) linhas.push(atual);
      const largura = Math.max(...linhas.map(l => ctx.measureText(l.join(' ')).width));
      if (linhas.length * tam * entre <= maxH && largura <= maxW) return { tam, linhas, entre };
    }
    ctx.font = `${peso} ${minT}px ${FONTE}`;
    return { tam: minT, linhas: [palavras], entre };
  }

  // Desenha linhas palavra a palavra, pintando as palavras do destaque com outra cor.
  function escrever(ctx, bloco, x, y, cor, corDestaque, destaque, alinhar = 'left', larguraCaixa = 0, opts = {}) {
    const alvo = new Set(String(destaque || '').split(/\s+/).map(norm).filter(Boolean));
    const espaco = ctx.measureText(' ').width;
    bloco.linhas.forEach((linha, i) => {
      const w = ctx.measureText(linha.join(' ')).width;
      let cx = alinhar === 'center' ? x + (larguraCaixa - w) / 2 : x;
      const cy = y + i * bloco.tam * bloco.entre;
      linha.forEach((p, k) => {
        const pw = ctx.measureText(p).width;
        const desloc = opts.porPalavra ? opts.porPalavra(i, k) : { dy: 0, a: 1 };
        ctx.globalAlpha = desloc.a;
        if (alvo.has(norm(p)) && opts.marca) { ctx.fillStyle = corDestaque; ctx.fillRect(cx - 8, cy + desloc.dy - bloco.tam * 0.86, pw + 16, bloco.tam * 1.06); ctx.fillStyle = opts.marca; }
        else ctx.fillStyle = alvo.has(norm(p)) ? corDestaque : cor;
        ctx.fillText(p, cx, cy + desloc.dy);
        cx += pw + espaco;
      });
      ctx.globalAlpha = 1;
    });
    return y + bloco.linhas.length * bloco.tam * bloco.entre;
  }

  function pilula(ctx, texto, x, y, cor, corTexto, tam = 34, alinhar = 'left', escala = 1) {
    ctx.font = `600 ${tam}px ${FONTE}`;
    const w = ctx.measureText(texto).width + tam * 1.6, h = tam * 2;
    const x0 = alinhar === 'center' ? x - w / 2 : x;
    ctx.save(); ctx.translate(x0 + w / 2, y + h / 2); ctx.scale(escala, escala);
    ctx.fillStyle = cor; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, h / 2); ctx.fill();
    ctx.fillStyle = corTexto; ctx.textBaseline = 'middle'; ctx.fillText(texto, -w / 2 + tam * 0.8, 2); ctx.textBaseline = 'alphabetic';
    ctx.restore();
    return h;
  }

  // ---------- arte estática ----------
  function desenharArte(cv, arte, slide, i, total, P, estilo, cliente) {
    const [W, H] = TAM[arte.formato] || TAM.feed;
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const m = 96; // margem
    const fundo = P.fundo, dest = P.destaque;
    const txt = legivel(P.texto, fundo), suave = legivel(P.texto_suave, fundo, 3);
    const destTxt = legivel(dest, fundo, 3) === dest ? dest : txt;
    const sobreDest = legivel('#ffffff', dest);
    ctx.fillStyle = fundo; ctx.fillRect(0, 0, W, H);

    // Fundo por estilo
    if (estilo === 'impacto') {
      ctx.fillStyle = dest; ctx.beginPath(); ctx.moveTo(W * 0.7, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H * 0.26); ctx.closePath(); ctx.fill();
      ctx.fillStyle = rgba(dest, 0.12); ctx.fillRect(0, H - 22, W, 22);
    } else if (estilo === 'elegante') {
      ctx.strokeStyle = rgba(dest, 0.55); ctx.lineWidth = 3; ctx.strokeRect(48, 48, W - 96, H - 96);
      ctx.fillStyle = rgba(P.superficie, 0.5); ctx.fillRect(48, 48, W - 96, H - 96);
    } else if (estilo === 'vibrante') {
      const g = ctx.createRadialGradient(W * 0.85, H * 0.12, 0, W * 0.85, H * 0.12, W * 0.9);
      g.addColorStop(0, rgba(dest, 0.55)); g.addColorStop(1, rgba(dest, 0)); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = rgba(dest, 0.18); ctx.beginPath(); ctx.arc(W * 0.1, H * 0.92, W * 0.32, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = rgba(P.superficie, 0.9); ctx.fillRect(0, 0, W, H * 0.06);
      ctx.fillStyle = dest; ctx.fillRect(m, H * 0.06 - 6, 140, 6);
    }

    // Cabeçalho: marca do cliente e contador do carrossel
    ctx.textBaseline = 'alphabetic';
    ctx.font = `600 30px ${FONTE}`; ctx.fillStyle = estilo === 'impacto' ? txt : suave;
    const topo = estilo === 'minimalista' ? H * 0.06 + 70 : estilo === 'elegante' ? 130 : 120;
    ctx.letterSpacing = '6px'; ctx.fillText(String(cliente || '').toUpperCase().slice(0, 34), m, topo); ctx.letterSpacing = '0px';
    if (total > 1) {
      ctx.font = `600 30px ${FONTE}`; const c = `${i + 1}/${total}`;
      ctx.fillStyle = estilo === 'impacto' ? sobreDest : suave; ctx.fillText(c, W - m - ctx.measureText(c).width, topo);
    }

    // Chamada principal
    const centro = estilo === 'elegante';
    const caixaAlta = estilo === 'impacto';
    const largura = W - m * 2;
    const areaChamada = (arte.formato === 'story' ? H * 0.36 : H * 0.42);
    const bloco = ajustar(ctx, slide.chamada, largura, areaChamada, estilo === 'impacto' ? 132 : 118, 52, estilo === 'elegante' ? 500 : 700, 1.06, caixaAlta);
    ctx.font = `${estilo === 'elegante' ? 500 : 700} ${bloco.tam}px ${FONTE}`;
    const altoChamada = bloco.linhas.length * bloco.tam * bloco.entre;
    ctx.font = `400 40px ${FONTE}`;
    const blocoTexto = slide.texto ? ajustar(ctx, slide.texto, largura - (centro ? 80 : 0), H * 0.16, 44, 30, 400, 1.35) : null;
    const altoTexto = blocoTexto ? blocoTexto.linhas.length * blocoTexto.tam * 1.35 + 40 : 0;
    const altoCta = arte.cta && i === total - 1 ? 110 : 0;
    const rodape = H - (estilo === 'elegante' ? 140 : 110);
    let y = centro ? (H - altoChamada - altoTexto - altoCta) / 2 + bloco.tam : Math.max(topo + 120 + bloco.tam, rodape - altoCta - altoTexto - altoChamada + bloco.tam * 0.2);
    ctx.font = `${estilo === 'elegante' ? 500 : 700} ${bloco.tam}px ${FONTE}`;
    y = escrever(ctx, bloco, m, y, txt, estilo === 'impacto' ? dest : destTxt, slide.destaque, centro ? 'center' : 'left', largura, estilo === 'impacto' ? { marca: sobreDest } : {});
    if (estilo !== 'elegante') { ctx.fillStyle = dest; ctx.fillRect(m, y - bloco.tam * 0.55, 96, 8); }

    if (blocoTexto) {
      ctx.font = `400 ${blocoTexto.tam}px ${FONTE}`;
      y = escrever(ctx, blocoTexto, centro ? m + 40 : m, y + 40, suave, suave, '', centro ? 'center' : 'left', largura - (centro ? 80 : 0));
    }
    if (altoCta) pilula(ctx, arte.cta, centro ? W / 2 : m, y + 24, dest, sobreDest, 34, centro ? 'center' : 'left');
    else if (total > 1 && i < total - 1) { ctx.font = `600 30px ${FONTE}`; ctx.fillStyle = destTxt; const s = 'arraste →'; ctx.fillText(s, W - m - ctx.measureText(s).width, H - 96); }
  }

  // ---------- vinheta animada ----------
  const DUR_CENA = 1.9, DUR_FINAL = 2.4;
  // Tempo de cada cena. Com narração, divide a duração do áudio na proporção do que a voz fala em cada cena.
  function tempos(v) {
    if (v._t) return v._t;
    const audio = v._audio || 0;
    let cenas, final;
    if (audio > 1) {
      const pesos = v.cenas.map(c => Math.max(8, (c.narracao || c.texto || '').length));
      const pf = Math.max(6, (v.narracao_final || v.cta || '').length);
      const soma = pesos.reduce((a, b) => a + b, 0) + pf;
      cenas = pesos.map(w => Math.max(1.4, audio * w / soma));
      final = Math.max(2.4, audio * pf / soma + 1.0);
    } else { cenas = v.cenas.map(() => DUR_CENA); final = DUR_FINAL; }
    const inicio = []; let acc = 0; for (const d of cenas) { inicio.push(acc); acc += d; }
    return (v._t = { cenas, inicio, final, total: acc + final });
  }
  const duracaoVinheta = v => tempos(v).total;

  // Legenda da narração, com as palavras acendendo conforme a voz avança.
  function legenda(ctx, frase, prog, txt, suave, dest, W, H, m) {
    if (!frase) return;
    const b = ajustar(ctx, frase, W - m * 2 - 60, 250, 48, 34, 600, 1.3);
    const alt = b.linhas.length * b.tam * b.entre + 50, y0 = H - 190 - alt;
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.beginPath(); ctx.roundRect(m, y0, W - m * 2, alt, 26); ctx.fill();
    ctx.font = `600 ${b.tam}px ${FONTE}`; ctx.textAlign = 'left';
    const total = b.linhas.reduce((n, l) => n + l.length, 0), acesas = Math.ceil(Math.max(0, Math.min(1, prog)) * total);
    let n = 0, y = y0 + 25 + b.tam;
    for (const linha of b.linhas) {
      let x = m + 30;
      for (const p of linha) { ctx.fillStyle = n++ < acesas ? '#ffffff' : 'rgba(255,255,255,0.45)'; ctx.fillText(p, x, y); x += ctx.measureText(p + ' ').width; }
      y += b.tam * b.entre;
    }
    ctx.restore();
  }

  function quadroVinheta(ctx, v, t, P, cliente) {
    const W = 1080, H = 1920, m = 100;
    const fundo = P.fundo, dest = P.destaque;
    const txt = legivel(P.texto, fundo), suave = legivel(P.texto_suave, fundo, 3);
    const destTxt = legivel(dest, fundo, 3) === dest ? dest : txt;
    const sobreDest = legivel('#ffffff', dest);
    ctx.fillStyle = fundo; ctx.fillRect(0, 0, W, H);
    // formas em movimento lento
    ctx.fillStyle = rgba(dest, 0.16); ctx.beginPath(); ctx.arc(W * 0.85 + Math.sin(t * 0.8) * 40, H * 0.2 + t * 18, 260, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = rgba(dest, 0.09); ctx.beginPath(); ctx.arc(W * 0.12, H * 0.86 - t * 14, 360, 0, Math.PI * 2); ctx.fill();
    ctx.font = `600 32px ${FONTE}`; ctx.fillStyle = suave; ctx.letterSpacing = '6px';
    ctx.fillText(String(cliente || '').toUpperCase().slice(0, 30), m, 170); ctx.letterSpacing = '0px';
    // barra de progresso
    const tot = duracaoVinheta(v);
    ctx.fillStyle = rgba(txt, 0.15); ctx.fillRect(m, H - 120, W - m * 2, 6);
    ctx.fillStyle = dest; ctx.fillRect(m, H - 120, (W - m * 2) * Math.min(1, t / tot), 6);

    const T = tempos(v);
    let k = v.cenas.length; for (let i = 0; i < v.cenas.length; i++) if (t < T.inicio[i] + T.cenas[i]) { k = i; break; }
    if (k < v.cenas.length) {
      const c = v.cenas[k], lt = t - T.inicio[k], DUR = T.cenas[k];
      const saida = ease((lt - (DUR - 0.32)) / 0.32); // empurra para cima ao sair
      const bloco = ajustar(ctx, c.texto, W - m * 2, H * 0.4, 140, 64, 700, 1.04);
      ctx.font = `700 ${bloco.tam}px ${FONTE}`;
      let y = H * 0.44 - (bloco.linhas.length * bloco.tam) / 2 + bloco.tam - saida * 120;
      ctx.save(); ctx.globalAlpha = 1 - saida;
      let n = 0;
      y = escrever(ctx, bloco, m, y, txt, destTxt, '', 'left', 0, { porPalavra: () => { const e = ease((lt - 0.06 * n++) / 0.5); return { dy: (1 - e) * 90, a: e }; } });
      ctx.fillStyle = dest; ctx.fillRect(m, y - bloco.tam * 0.5, 120 * ease((lt - 0.3) / 0.4), 10);
      if (c.subtexto && !c.narracao) {
        const b2 = ajustar(ctx, c.subtexto, W - m * 2, 260, 50, 34, 400, 1.35);
        ctx.font = `400 ${b2.tam}px ${FONTE}`; ctx.globalAlpha = (1 - saida) * ease((lt - 0.45) / 0.5);
        escrever(ctx, b2, m, y + 50, suave, suave, '');
      }
      ctx.restore();
      legenda(ctx, c.narracao, (lt + 0.2) / (DUR * 0.92), txt, suave, dest, W, H, m);
      // cortina de transição
      const cort = ease((lt - (DUR - 0.3)) / 0.3);
      if (cort > 0 && cort < 1) { ctx.fillStyle = dest; ctx.fillRect(0, H * (1 - cort), W, H * 0.06); }
    } else {
      const lt = t - (T.inicio.length ? T.inicio[T.inicio.length - 1] + T.cenas[T.cenas.length - 1] : 0);
      ctx.textAlign = 'center';
      const s = easeBack(lt / 0.6);
      ctx.save(); ctx.translate(W / 2, H * 0.42); ctx.scale(s, s);
      ctx.font = `700 96px ${FONTE}`; ctx.fillStyle = txt; ctx.fillText(String(cliente || '').slice(0, 22), 0, 0);
      ctx.restore();
      ctx.textAlign = 'left';
      if (v.cta) pilula(ctx, v.cta, W / 2, H * 0.5, dest, sobreDest, 44, 'center', easeBack((lt - 0.35) / 0.5));
      legenda(ctx, v.narracao_final, (lt + 0.2) / Math.max(1, T.final * 0.85), txt, suave, dest, W, H, m);
    }
  }

  function tipoVideo() {
    for (const t of ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']) if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
    return '';
  }

  function baixar(blob, nome) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const slug = s => String(s || 'peca').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'peca';

  const animacoes = new Set();
  function pararAnimacoes() { for (const id of animacoes) cancelAnimationFrame(id); animacoes.clear(); }

  // ---------- montagem no painel ----------
  async function carregarAudio(url) {
    if (!url) return null;
    try {
      const r = await fetch(url, { credentials: 'same-origin' }); if (!r.ok) return null;
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const buf = await ac.decodeAudioData(await r.arrayBuffer());
      return { ac, buf, blobUrl: null, bruto: null };
    } catch { return null; }
  }

  async function montar(el, pecas, cliente, esc, opts = {}) {
    pararAnimacoes();
    await fontesProntas;
    const P = pecas.paleta, estilo = pecas.estilo;
    const nomeCli = cliente || '';
    el.innerHTML = `<div class="pc-acoes"><button class="btn go" data-pc-todas>Baixar todas as artes (PNG)</button></div>
      <div class="pc-grade">${pecas.artes.map((a, ai) => a.slides.map((s, si) => `
        <figure class="pc"><canvas data-a="${ai}" data-s="${si}"></canvas>
        <figcaption><span>${esc(a.nome)}${a.slides.length > 1 ? ` · slide ${si + 1}/${a.slides.length}` : ''} <small>${a.formato}</small></span>
        <button class="btn sm2" data-png="${ai}-${si}">PNG</button></figcaption></figure>`).join('')).join('')}
      ${pecas.vinheta.cenas.length ? `<figure class="pc pc-v"><canvas data-vinheta></canvas>
        <figcaption><span>Motion <small data-vinfo>carregando…</small></span>
        <span style="display:flex;gap:6px"><button class="btn sm2" data-play>▶ Assistir</button><button class="btn sm2 go" data-video>Baixar vídeo</button></span></figcaption></figure>` : ''}</div>`;
    el.querySelectorAll('canvas[data-a]').forEach(cv => {
      const a = pecas.artes[+cv.dataset.a]; desenharArte(cv, a, a.slides[+cv.dataset.s], +cv.dataset.s, a.slides.length, P, estilo, nomeCli);
    });
    const png = (ai, si) => new Promise(ok => {
      const cv = document.createElement('canvas'); const a = pecas.artes[ai];
      desenharArte(cv, a, a.slides[si], si, a.slides.length, P, estilo, nomeCli);
      cv.toBlob(b => { baixar(b, `${slug(nomeCli)}-${slug(a.nome)}${a.slides.length > 1 ? '-' + (si + 1) : ''}.png`); ok(); }, 'image/png');
    });
    el.querySelectorAll('[data-png]').forEach(b => b.onclick = () => { const [ai, si] = b.dataset.png.split('-').map(Number); png(ai, si); });
    el.querySelector('[data-pc-todas]').onclick = async () => {
      for (let ai = 0; ai < pecas.artes.length; ai++) for (let si = 0; si < pecas.artes[ai].slides.length; si++) { await png(ai, si); await new Promise(r => setTimeout(r, 350)); }
    };

    const cvV = el.querySelector('canvas[data-vinheta]');
    if (cvV) await ligarVinheta(cvV, el, pecas, nomeCli, opts);
  }

  // Motion: prévia em loop, assistir com narração e baixar o vídeo (com a narração, quando houver).
  async function ligarVinheta(cvV, el, pecas, nomeCli, opts) {
    const v = pecas.vinheta, P = pecas.paleta;
    const audio = await carregarAudio(opts.audioUrl);
    v._t = null; v._audio = audio ? audio.buf.duration : 0;
    cvV.width = 1080; cvV.height = 1920;
    const ctx = cvV.getContext('2d'); const tot = duracaoVinheta(v);
    const leg = el.querySelector('[data-vinfo]'); if (leg) leg.textContent = `${Math.round(tot)} s · 1080×1920${audio ? ' · com narração' : ''}`;
    let inicio = performance.now(), modo = 'loop', fonte = null;
    const loop = agora => {
      if (!cvV.isConnected) { try { fonte?.stop(); } catch {} return; }
      const t = (agora - inicio) / 1000;
      quadroVinheta(ctx, v, modo === 'loop' ? t % tot : Math.min(t, tot), P, nomeCli);
      if (modo === 'tocar' && t >= tot) modo = 'loop';
      animacoes.add(requestAnimationFrame(loop));
    };
    animacoes.add(requestAnimationFrame(loop));
    const tocar = destino => {
      try { fonte?.stop(); } catch {}
      if (!audio) return null;
      if (audio.ac.state === 'suspended') audio.ac.resume();
      fonte = audio.ac.createBufferSource(); fonte.buffer = audio.buf;
      fonte.connect(destino || audio.ac.destination);
      fonte.start(); return fonte;
    };
    const btPlay = el.querySelector('[data-play]');
    if (btPlay) btPlay.onclick = () => { modo = 'tocar'; inicio = performance.now(); tocar(); };
    const bt = el.querySelector('[data-video]');
    bt.onclick = () => {
      const tipo = tipoVideo();
      if (!tipo || !cvV.captureStream) { alert('Este navegador não grava vídeo. Use o Google Chrome no computador.'); return; }
      bt.disabled = true; bt.textContent = `Gravando o vídeo (${Math.round(tot)} s)…`;
      const fluxo = cvV.captureStream(30);
      if (audio) {
        const dest = audio.ac.createMediaStreamDestination();
        tocar(dest);
        dest.stream.getAudioTracks().forEach(tr => fluxo.addTrack(tr));
      }
      const rec = new MediaRecorder(fluxo, { mimeType: tipo, videoBitsPerSecond: 8000000, audioBitsPerSecond: 160000 });
      const partes = []; rec.ondataavailable = e => e.data.size && partes.push(e.data);
      rec.onstop = () => { baixar(new Blob(partes, { type: tipo }), `${slug(nomeCli)}-motion.${tipo.includes('mp4') ? 'mp4' : 'webm'}`); bt.disabled = false; bt.textContent = 'Baixar vídeo'; };
      modo = 'tocar'; inicio = performance.now(); rec.start(250);
      setTimeout(() => rec.stop(), tot * 1000 + 400);
    };
  }

  // ZIP simples (sem compressão), feito no navegador.
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(arquivos) {
    const enc = new TextEncoder(), partes = [], central = []; let off = 0;
    for (const f of arquivos) {
      const nome = enc.encode(f.nome), d = f.dados, c = crc32(d);
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
      h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nome.length, true);
      partes.push(new Uint8Array(h.buffer), nome, d);
      const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint32(16, c, true); ch.setUint32(20, d.length, true); ch.setUint32(24, d.length, true); ch.setUint16(28, nome.length, true); ch.setUint32(42, off, true);
      central.push(new Uint8Array(ch.buffer), nome);
      off += 30 + nome.length + d.length;
    }
    const tam = central.reduce((n, p) => n + p.length, 0);
    const fim = new DataView(new ArrayBuffer(22)); fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, arquivos.length, true); fim.setUint16(10, arquivos.length, true);
    fim.setUint32(12, tam, true); fim.setUint32(16, off, true);
    return new Blob([...partes, ...central, new Uint8Array(fim.buffer)], { type: 'application/zip' });
  }

  // Pacote do projeto: artes em PNG, narração e textos aprovados.
  async function pacote(det, opts = {}) {
    await fontesProntas;
    const D = det.demanda, pecas = D.pecas, cli = det.cliente?.nome || '';
    const arqs = [], enc = new TextEncoder();
    if (pecas) for (const a of pecas.artes) for (let si = 0; si < a.slides.length; si++) {
      const cv = document.createElement('canvas'); desenharArte(cv, a, a.slides[si], si, a.slides.length, pecas.paleta, pecas.estilo, cli);
      const b = await new Promise(ok => cv.toBlob(ok, 'image/png'));
      arqs.push({ nome: `artes/${slug(a.nome)}${a.slides.length > 1 ? '-' + (si + 1) : ''}.png`, dados: new Uint8Array(await b.arrayBuffer()) });
    }
    if (opts.audioUrl) { try { const r = await fetch(opts.audioUrl, { credentials: 'same-origin' }); if (r.ok) arqs.push({ nome: 'narracao.wav', dados: new Uint8Array(await r.arrayBuffer()) }); } catch {} }
    const txt = [`# ${D.titulo}`, cli ? `Cliente: ${cli}` : '', '', D.conceito ? `## Conceito criativo\n\n${D.conceito}` : '',
      ...det.tarefas.filter(t => t.saida).map(t => `## ${opts.nomeAg ? opts.nomeAg(t.agente) : t.agente}\n\n${t.saida}`),
      pecas?.vinheta?.cenas?.length ? `## Roteiro do motion (narração)\n\n${pecas.vinheta.cenas.map((c, i) => `${i + 1}. ${c.texto}${c.narracao ? `\n   Voz: ${c.narracao}` : ''}`).join('\n')}${pecas.vinheta.narracao_final ? `\nFinal: ${pecas.vinheta.narracao_final}` : ''}` : ''].filter(Boolean).join('\n\n');
    arqs.push({ nome: 'textos.md', dados: enc.encode(txt) });
    baixar(zip(arqs), `${slug(cli || 'cliente')}-${slug(D.titulo)}.zip`);
  }

  window.PECAS = { montar, desenharArte, quadroVinheta, duracaoVinheta, pararAnimacoes, baixar, slug, zip, pacote };
})();
