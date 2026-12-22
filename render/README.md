# Motion profissional (Remotion)

Renderiza os motions aprovados no PhauloDesign Studio IA em MP4 1080×1920, 30 qps, com a narração.

- O fluxo `.github/workflows/render.yml` verifica a fila do painel a cada 10 minutos (gratuito em repositório público).
- O painel reconhece o fluxo pelo token OIDC assinado pelo GitHub: nenhuma chave fica no repositório.
- Cada pedido tem um token próprio para baixar a narração, enviar o MP4 ao Supabase Storage e concluir.
- Opcional: com `GITHUB_TOKEN` (fine-grained, Actions: leitura e escrita, só este repositório) na Vercel, o painel aciona o fluxo na hora.

Prévia local: `npm run studio`.

Observação: o GitHub pode atrasar execuções agendadas em alguns minutos nos horários de pico. Um push na pasta `render/` também aciona o fluxo.
