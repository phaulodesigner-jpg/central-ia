# Central de agentes IA

Sistema real da Central de agentes: painel com login, fila de aprovação, registro de atividades e o **SDR de IA no WhatsApp** (responde leads, qualifica e marca reuniões).

- Servidor: Node.js 20 + Express (roda como função na Vercel).
- Banco: Postgres no Supabase (também funciona com MySQL ou SQLite).
- IA: Claude (Anthropic), com saída estruturada em JSON.
- WhatsApp: 360dialog (coexistência com o app WhatsApp Business) ou Cloud API da Meta.
- Agenda: horários livres definidos no painel; Google Agenda opcional.

## O que já funciona
1. Mensagem chega no WhatsApp → lead é criado ou atualizado.
2. O SDR espera alguns segundos (para juntar mensagens seguidas), lê o histórico e responde.
3. Qualifica o lead (etapa e pontuação) e oferece horários livres reais.
4. Quando o lead confirma, a reunião é registrada (e criada no Google Agenda, se conectado).
5. A proposta escrita pela IA vai para **Para aprovar**: só é enviada quando você aprova.
6. Se o lead pedir um humano, reclamar ou negociar, a IA para e chama você.
7. Se você responder pelo app WhatsApp Business, a IA pausa sozinha naquela conversa.
8. Aba **Testar SDR**: conversa de teste com a IA real, sem enviar nada ao WhatsApp.

As áreas Marketing, Financeiro, Atendimento e Assistente aparecem como "em breve" e serão ligadas nas próximas fases.

## Variáveis de ambiente
Veja `.env.example`. Na Vercel: Project → Settings → Environment Variables.

## Rodar localmente
```bash
npm install
cp .env.example .env   # use DB_CLIENT=better-sqlite3 para testar sem Supabase
npm run dev
```

## Rotas principais
- `POST /api/webhook/whatsapp?token=WEBHOOK_TOKEN` — mensagens do WhatsApp
- `GET /api/resumo`, `/api/leads`, `/api/config` — painel (exige login)
- `POST /api/simular` — teste do SDR sem WhatsApp

## PhauloDesign Studio IA (agência com 25 agentes)

Aba **Estúdio**: você envia um briefing e a equipe trabalha sozinha:
Diretor Geral (plano) → Gerente de Projetos (tarefas) → Estratégia e pesquisa → Diretor Criativo (conceito) →
especialistas (design e audiovisual, conteúdo, tecnologia e performance) → revisões do setor
(Diretor de Arte, Revisor Ortográfico, Analista de Dados) → Auditor de Qualidade → sua aprovação final.
Reprovações voltam automaticamente para ajuste. O trabalho continua com o painel fechado.

Precisa só da variável `ANTHROPIC_API_KEY`. Opcional: `ESTUDIO_LIMITE_MS` (padrão 120000).
