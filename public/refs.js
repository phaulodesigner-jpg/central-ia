// Referências (imagem, PDF e vídeo): botão +, envio com progresso, prévia, análise da IA e exclusão.
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const MAX = 50 * 1024 * 1024;
  const ACEITA = 'image/png,image/jpeg,image/webp,image/gif,application/pdf,video/mp4,video/quicktime,video/webm';
  const tipo = m => (m || '').startsWith('image/') ? 'imagem' : m === 'application/pdf' ? 'pdf' : 'video';
  const tam = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';

  function enviarArquivo(up, file, progresso) {
    return new Promise((ok, falha) => {
      const x = new XMLHttpRequest();
      x.open(up.metodo, up.url);
      x.upload.onprogress = e => e.lengthComputable && progresso(e.loaded / e.total);
      x.onload = () => (x.status < 300 ? ok() : falha(new Error('Falha no envio (' + x.status + ')')));
      x.onerror = () => falha(new Error('Falha de conexão no envio'));
      if (up.formulario) { const f = new FormData(); f.append('cacheControl', '3600'); f.append('', file); x.setRequestHeader('x-upsert', 'false'); x.send(f); }
      else { x.setRequestHeader('Content-Type', file.type || 'application/octet-stream'); x.send(file); }
    });
  }

  window.Refs = function (el, opcoes = {}) {
    let dono = null, itens = [], fila = [], timer = null;
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true; input.accept = ACEITA; input.hidden = true;
    input.onchange = () => { adicionar([...input.files]); input.value = ''; };

    function render() {
      const todos = [...itens, ...fila];
      el.innerHTML = `<div class="rf-topo"><span class="rf-tit">${esc(opcoes.titulo || 'Referências')}</span><span class="note">Imagem, PDF ou vídeo (até 50 MB). A IA analisa cada arquivo e a equipe usa como guia.</span></div>
      <div class="rf-grade">${todos.map(chip).join('')}
        <button type="button" class="rf-mais" title="Adicionar referência" aria-label="Adicionar referência"><span>+</span><small>Adicionar</small></button></div>`;
      el.appendChild(input);
      el.querySelector('.rf-mais').onclick = () => input.click();
      el.querySelectorAll('[data-rm]').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); remover(b.dataset.rm); });
      el.querySelectorAll('[data-re]').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); reanalisar(b.dataset.re); });
    }
    function chip(a) {
      const t = tipo(a.mime), local = a._local;
      const src = local ? a._url : '/api/estudio/anexos/' + a.id + '/arquivo';
      const thumb = t === 'imagem' ? `<img src="${esc(src)}" alt="" loading="lazy">` : t === 'pdf' ? '<b class="rf-ic">PDF</b>' : '<b class="rf-ic">▶</b>';
      const st = local ? (a._erro ? `<em class="rf-er">${esc(a._erro)}</em>` : a._prog != null ? `enviando ${Math.round(a._prog * 100)}%` : dono ? 'na fila' : 'enviado ao salvar')
        : a.status === 'enviando' ? 'enviando…' : a.status === 'analisando' ? '<span class="rf-an">analisando…</span>'
        : a.status === 'pronto' ? '<span class="rf-ok">✓ analisada pela IA</span>' : a.liberado && a.status !== 'pronto' ? 'seguindo sem análise (decisão sua)' : a.status === 'sem_analise' ? 'sem análise automática'
        : `<em class="rf-er">não analisada</em> <button type="button" class="rf-lk" data-re="${a.id}">tentar de novo</button>`;
      return `<div class="rf-item"><a class="rf-th" ${local ? '' : `href="${esc(src)}" target="_blank" rel="noopener"`} title="${esc(a.nome)}">${thumb}</a>
        <button type="button" class="rf-x" data-rm="${local ? 'f' + a._k : a.id}" aria-label="Remover ${esc(a.nome)}">×</button>
        <div class="rf-nm" title="${esc(a.nome)}">${esc(a.nome)}</div><div class="rf-st">${tam(a.tamanho)} · ${st}</div>
        ${a.analise && a.status === 'pronto' ? `<details class="rf-dt"><summary>Ver análise</summary><div>${esc(a.analise).replace(/\n/g, '<br>')}</div></details>` : ''}</div>`;
    }
    function adicionar(files) {
      for (const f of files) {
        const item = { _local: true, _k: Math.random().toString(36).slice(2), _file: f, _url: URL.createObjectURL(f), nome: f.name, mime: f.type, tamanho: f.size };
        if (!/^(image\/|application\/pdf$|video\/)/.test(f.type)) item._erro = 'tipo não aceito';
        else if (f.size > MAX) item._erro = 'acima de 50 MB';
        fila.push(item);
      }
      render();
      if (dono) enviarFila();
    }
    async function enviarFila() {
      for (const item of fila.filter(i => !i._erro && i._prog == null)) {
        item._prog = 0; render();
        try {
          const r = await window.api('/api/estudio/anexos', { method: 'POST', body: { ...dono, nome: item.nome, mime: item.mime, tamanho: item.tamanho } });
          await enviarArquivo(r.upload, item._file, p => { item._prog = p; const s = el.querySelector(`[data-rm="f${item._k}"]`)?.parentElement?.querySelector('.rf-st'); if (s) s.textContent = tam(item.tamanho) + ' · enviando ' + Math.round(p * 100) + '%'; });
          await window.api('/api/estudio/anexos/' + r.id + '/concluir', { method: 'POST' });
          fila = fila.filter(i => i !== item); URL.revokeObjectURL(item._url);
        } catch (x) { item._erro = x.message; item._prog = null; }
        render();
      }
      await carregar();
    }
    async function carregar() {
      if (!dono) return;
      const q = dono.cliente_id ? 'cliente_id=' + dono.cliente_id : 'demanda_id=' + dono.demanda_id;
      try { itens = (await window.api('/api/estudio/anexos?' + q)).anexos; } catch { return; }
      render();
      clearTimeout(timer);
      if (itens.some(a => a.status === 'enviando' || a.status === 'analisando')) timer = setTimeout(carregar, 4000);
    }
    async function remover(id) {
      if (id.startsWith('f')) { fila = fila.filter(i => 'f' + i._k !== id); return render(); }
      try { await window.api('/api/estudio/anexos/' + id, { method: 'DELETE' }); itens = itens.filter(a => String(a.id) !== id); render(); } catch (x) { window.toast?.(x.message); }
    }
    async function reanalisar(id) { await window.api('/api/estudio/anexos/' + id + '/reanalisar', { method: 'POST' }).catch(() => {}); setTimeout(carregar, 800); }

    render();
    return {
      // Define a quem as referências pertencem; sem dono, ficam na fila até salvar.
      async definir(novo) { clearTimeout(timer); dono = novo; itens = []; if (!novo) { render(); return; } await carregar(); if (fila.length) await enviarFila(); },
      limpar() { clearTimeout(timer); dono = null; itens = []; fila.forEach(i => URL.revokeObjectURL(i._url)); fila = []; render(); },
      quantidade: () => fila.filter(i => !i._erro).length,
      // Envia a fila e devolve quantos arquivos falharam.
      enviarPara: async novo => { dono = novo; await enviarFila(); return fila.filter(i => i._erro).length; },
    };
  };
})();
