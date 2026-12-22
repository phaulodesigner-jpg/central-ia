// Banco de dados: MySQL (Hostinger), Postgres (Supabase) ou SQLite (testes locais).
const knexLib = require('knex');

// A integração Supabase da Vercel cria POSTGRES_URL automaticamente.
const URL_PG = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
function connection() {
  const client = process.env.DB_CLIENT || (URL_PG() ? 'pg' : 'better-sqlite3');
  if (client === 'better-sqlite3') {
    return { client, connection: { filename: process.env.DB_FILE || './dados.sqlite' }, useNullAsDefault: true };
  }
  if (client === 'pg') {
    const local = /localhost|127\.0\.0\.1/.test(URL_PG());
    // Remove parâmetros extras da URL (ex.: sslmode, supa) que o driver interpretaria errado; o SSL é definido abaixo.
    const u = new URL(URL_PG());
    u.search = '';
    return { client, connection: { connectionString: u.toString(), ssl: local ? false : { rejectUnauthorized: false } }, pool: { min: 0, max: 3 } };
  }
  return {
    client: 'mysql2',
    connection: {
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      charset: 'utf8mb4',
    },
    pool: { min: 0, max: 5 },
  };
}

const db = knexLib(connection());

async function table(name, build) {
  if (!(await db.schema.hasTable(name))) await db.schema.createTable(name, build);
}

const AGENTES = [
  ['vendas', 'SDR de IA'], ['vendas', 'Qualificador'], ['vendas', 'Agendador'],
  ['marketing', 'Gestor de Tráfego'], ['marketing', 'Social Media'],
  ['financeiro', 'Caixa do Dia'], ['financeiro', 'Cobrança'],
  ['atendimento', 'Atendente de IA'], ['atendimento', 'Pós-venda'],
  ['assistente', 'Assistente Pessoal'],
];
// Agentes já ligados a integrações reais nesta fase.
const LIGADOS = new Set(['SDR de IA', 'Qualificador', 'Agendador']);

const CONFIG_PADRAO = `Empresa: (nome da sua empresa)
O que vendemos: (produto ou serviço)
Preços: (valores que o SDR pode informar)
Cliente ideal: (perfil e volume mínimo)
Horários livres para reunião: (ex.: seg a sex, 9h às 12h e 14h às 18h; reuniões de 30 min pelo Google Meet)
Perguntas frequentes: (respostas que o SDR pode dar)
Tom de voz: profissional, próximo e objetivo.`;

async function migrate() {
  await table('usuarios', t => {
    t.increments('id');
    t.string('email', 190).notNullable().unique();
    t.string('senha_hash', 200).notNullable();
    t.string('nome', 120);
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  await table('config', t => {
    t.string('chave', 80).primary();
    t.text('valor');
  });
  await table('agentes', t => {
    t.increments('id');
    t.string('area', 30).notNullable();
    t.string('nome', 80).notNullable().unique();
    t.boolean('ativo').defaultTo(true);
    t.boolean('ligado').defaultTo(false);
  });
  await table('leads', t => {
    t.increments('id');
    t.string('telefone', 30).notNullable().unique();
    t.string('nome', 120);
    t.string('empresa', 160);
    t.string('necessidade', 255);
    t.string('volume', 80);
    t.string('etapa', 40).defaultTo('Novo');
    t.integer('pontuacao').defaultTo(0);
    t.string('resumo', 500);
    t.boolean('ia_pausada').defaultTo(false);
    t.timestamp('criado_em').defaultTo(db.fn.now());
    t.timestamp('atualizado_em').defaultTo(db.fn.now());
  });
  await table('mensagens', t => {
    t.increments('id');
    t.integer('lead_id').notNullable().index();
    t.string('direcao', 10).notNullable(); // entrada | saida
    t.string('autor', 20).defaultTo('lead'); // lead | ia | humano
    t.text('texto');
    t.string('wa_id', 120).index();
    t.integer('tempo_ms');
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  await table('reunioes', t => {
    t.increments('id');
    t.integer('lead_id').notNullable().index();
    t.string('inicio', 40); // ISO com fuso
    t.string('descricao', 255);
    t.string('google_evento_id', 200);
    t.string('link', 500);
    t.string('status', 30).defaultTo('marcada');
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  await table('aprovacoes', t => {
    t.increments('id');
    t.string('area', 30);
    t.string('tipo', 40);
    t.string('titulo', 200);
    t.text('detalhe');
    t.text('payload');
    t.string('status', 20).defaultTo('pendente');
    t.string('decidido_por', 190);
    t.timestamp('decidido_em').nullable();
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  await table('eventos', t => {
    t.increments('id');
    t.string('area', 30);
    t.string('texto', 500);
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });

  // ---- PhauloDesign Studio IA ----
  await table('clientes', t => {
    t.increments('id');
    t.string('nome', 160).notNullable();
    t.string('segmento', 160);
    t.text('marca'); // identidade, tom de voz, cores, público, restrições
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  await table('demandas', t => {
    t.increments('id');
    t.integer('cliente_id').index();
    t.string('titulo', 200).notNullable();
    t.text('briefing');
    t.string('prazo', 60);
    t.string('etapa', 30).defaultTo('planejamento'); // planejamento|estrategia|conceito|execucao|revisao|auditoria|aprovacao|entregue|erro
    t.text('plano'); // JSON do Diretor Geral
    t.text('estrategia');
    t.text('conceito');
    t.text('auditoria'); // JSON
    t.integer('rodada').defaultTo(0);
    t.text('feedback_ceo');
    t.string('erro', 500);
    t.bigInteger('trabalhando_ate').defaultTo(0);
    t.timestamp('criado_em').defaultTo(db.fn.now());
    t.timestamp('atualizado_em').defaultTo(db.fn.now());
  });
  if (!(await db.schema.hasColumn('demandas', 'pecas'))) await db.schema.alterTable('demandas', t => { t.text('pecas'); });
  if (!(await db.schema.hasColumn('demandas', 'pecas_rascunho'))) await db.schema.alterTable('demandas', t => { t.text('pecas_rascunho'); t.integer('falhas_voz').defaultTo(0); });
  if (!(await db.schema.hasColumn('demandas', 'versao_atual'))) await db.schema.alterTable('demandas', t => { t.integer('versao_atual'); t.timestamp('entregue_em').nullable(); t.string('entregue_por', 190); t.text('entregue_obs'); });
  if (!(await db.schema.hasColumn('demandas', 'ajuste_material'))) await db.schema.alterTable('demandas', t => { t.text('ajuste_material'); t.string('ajuste_por', 40); });
  // Auditoria P0: decisões humanas (parecer ausente, limite de versões, referência sem análise) e simulações isoladas.
  if (!(await db.schema.hasColumn('demandas', 'retomar'))) await db.schema.alterTable('demandas', t => { t.string('retomar', 30); t.string('bloqueio', 500); });
  // Motion profissional: cada versão gera um pedido de renderização (Remotion no GitHub Actions).
  await table('renders', t => {
    t.increments('id');
    t.integer('demanda_id').notNullable().index();
    t.integer('versao');
    t.integer('motion').defaultTo(0);
    t.string('token', 80).notNullable();
    t.string('status', 20).notNullable().defaultTo('fila'); // fila | renderizando | pronto | erro
    t.string('caminho', 300);
    t.text('erro');
    t.integer('tentativas').defaultTo(0);
    t.float('duracao');
    t.integer('tamanho');
    t.timestamp('criado_em').defaultTo(db.fn.now());
    t.timestamp('iniciado_em');
    t.timestamp('concluido_em');
  });
  if (!(await db.schema.hasColumn('renders', 'motion'))) await db.schema.alterTable('renders', t => { t.integer('motion').defaultTo(0); });
  await table('versoes', t => {
    t.increments('id');
    t.integer('demanda_id').notNullable().index();
    t.integer('numero').notNullable();
    t.text('pecas');
    t.text('motivo');
    t.text('checklist');
    t.integer('narracao_id');
    t.string('status', 20).defaultTo('em_revisao'); // em_revisao, aprovada, substituida
    t.string('aprovada_por', 190);
    t.timestamp('aprovada_em').nullable();
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  await table('anexos', t => {
    t.increments('id');
    t.integer('cliente_id').index();
    t.integer('demanda_id').index();
    t.string('nome', 200);
    t.string('mime', 80);
    t.integer('tamanho');
    t.string('caminho', 300);
    t.string('status', 20).defaultTo('enviando'); // enviando, analisando, pronto, sem_analise, erro
    t.text('analise');
    t.text('erro');
    t.text('dados'); // só sem Supabase Storage (base64)
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  if (!(await db.schema.hasColumn('anexos', 'liberado'))) await db.schema.alterTable('anexos', t => { t.boolean('liberado').defaultTo(false); t.string('uri_ia', 300); });
  if (!(await db.schema.hasColumn('leads', 'teste'))) {
    await db.schema.alterTable('leads', t => { t.boolean('teste').defaultTo(false); });
    await db('leads').where('telefone', 'like', 'teste-%').update({ teste: true });
  }
  await table('chat', t => {
    t.increments('id');
    t.string('autor', 40).notNullable(); // ceo ou id do agente
    t.text('texto');
    t.boolean('pendente').defaultTo(false); // agente ainda respondendo
    t.integer('responde_a');
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  await table('midias', t => {
    t.increments('id');
    t.integer('demanda_id').notNullable().index();
    t.string('tipo', 30).notNullable(); // narracao
    t.string('mime', 60);
    t.text('dados'); // base64
    t.float('duracao');
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });
  if (!(await db.schema.hasColumn('anexos', 'papel'))) await db.schema.alterTable('anexos', t => { t.string('papel', 20).defaultTo('apoio'); });
  if (!(await db.schema.hasColumn('midias', 'versao'))) await db.schema.alterTable('midias', t => { t.integer('versao'); });
  await table('tarefas', t => {
    t.increments('id');
    t.integer('demanda_id').notNullable().index();
    t.string('agente', 40).notNullable();
    t.string('descricao', 1000);
    t.text('saida');
    t.string('status', 20).defaultTo('pendente'); // pendente|feito|ajuste|aprovado
    t.text('comentario');
    t.integer('versao').defaultTo(0);
    t.timestamp('atualizado_em').defaultTo(db.fn.now());
  });
  await table('registros', t => {
    t.increments('id');
    t.integer('demanda_id').index();
    t.string('agente', 40);
    t.string('texto', 1000);
    t.timestamp('criado_em').defaultTo(db.fn.now());
  });

  for (const [area, nome] of AGENTES) {
    const r = await db('agentes').where({ nome }).first();
    if (!r) await db('agentes').insert({ area, nome, ativo: true, ligado: LIGADOS.has(nome) });
  }
  if (!(await getConfig('empresa'))) await setConfig('empresa', CONFIG_PADRAO);
}

async function getConfig(chave) {
  const r = await db('config').where({ chave }).first();
  return r ? r.valor : null;
}
async function setConfig(chave, valor) {
  const r = await db('config').where({ chave }).first();
  if (r) await db('config').where({ chave }).update({ valor });
  else await db('config').insert({ chave, valor });
}
async function evento(area, texto) {
  await db('eventos').insert({ area, texto: String(texto).slice(0, 500) });
}
async function agenteAtivo(nome) {
  const r = await db('agentes').where({ nome }).first();
  return !!(r && r.ativo);
}

// Segredos derivados: dispensam configurar JWT_SECRET e WEBHOOK_TOKEN à mão.
const crypto = require('crypto');
const derivar = rotulo => crypto.createHash('sha256').update(rotulo + ':' + (URL_PG() || process.env.DB_PASSWORD || '')).digest('hex');
const segredoJwt = () => process.env.JWT_SECRET || ((URL_PG() || process.env.DB_PASSWORD) ? derivar('jwt') : 'dev-somente-local');
const webhookToken = () => process.env.WEBHOOK_TOKEN || ((URL_PG() || process.env.DB_PASSWORD) ? derivar('webhook').slice(0, 32) : '');

module.exports = { segredoJwt, webhookToken, db, migrate, getConfig, setConfig, evento, agenteAtivo };
