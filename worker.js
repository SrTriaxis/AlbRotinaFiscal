import { neon } from '@neondatabase/serverless';

// ==========================================
// ✅ CORS DINÂMICO
// ==========================================
const ORIGENS_PERMITIDAS = [
  'https://albrotinafiscal.web.app',
  'http://localhost:5500',
  'http://127.0.0.1:5500',
];

function getCorsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const permitido = ORIGENS_PERMITIDAS.includes(origin) ? origin : ORIGENS_PERMITIDAS[0];

  return {
    'Access-Control-Allow-Origin': permitido,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

// ==========================================
// COMPETÊNCIA MENSAL (fuso Brasil)
// ==========================================
function competenciaAtualBR() {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(new Date());
  const ano = partes.find(p => p.type === 'year').value;
  const mes = partes.find(p => p.type === 'month').value;
  return `${ano}-${mes}`;
}

function competenciaValida(c) {
  return typeof c === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(c);
}

function resolverCompetencia(request) {
  const url = new URL(request.url);
  const daQuery = url.searchParams.get('competencia');
  if (competenciaValida(daQuery)) return daQuery;
  return competenciaAtualBR();
}

// Gera somente rotinas confirmadas para empresas ativas e para a competência atual.
// A restrição UNIQUE existente evita duplicação e preserva todos os registros antigos.
async function gerarRotinas(sql, competencia, empresaId = null) {
  if (competencia !== competenciaAtualBR()) return 0;
  const resultado = await sql`
    WITH inseridas AS (
      INSERT INTO rotinas (empresa_id, obrigacao_id, nome, competencia)
      SELECT e.id, r.obrigacao_id, r.nome, ${competencia}
      FROM empresas e
      JOIN regras r ON r.regime = e.regime
      WHERE e.ativo IS TRUE AND r.ativa IS TRUE
        AND r.obrigacao_id <> 'parcelamento'
        AND (${empresaId}::integer IS NULL OR e.id = ${empresaId}::integer)
        AND (
          (r.aplica_servico IS TRUE AND COALESCE(e.tipo_tributacao, 'Serviço') IN ('Serviço','Ambos'))
          OR (r.aplica_comercio IS TRUE AND e.tipo_tributacao IN ('Comércio','Ambos'))
        )
      ON CONFLICT (empresa_id, obrigacao_id, competencia) DO NOTHING
      RETURNING id
    ) SELECT count(*)::integer AS total FROM inseridas
  `;
  return resultado[0].total;
}

const CATALOGO_REGRAS = {
  das: ['Guia DAS', []],
  impostoRetido: ['Imposto retido', ['IRRF','CSRF','ISS RET']],
  efdReinf: ['EFD Reinf', []],
  destda: ['DeSTDA', []],
  efdIcms: ['EFD ICMS', []],
  icmsEqSt: ['ICMS EQ/ST comércio', ['EQ','ST']],
  revisaoIcms: ['Revisão ICMS', []],
  xmlIcmsTrans: ['XML ICMS trans', []],
  xmlPrefeitura: ['XML prefeitura', ['Prestados','Tomados','SIEG']],
  aliquotaIss: ['Alíquota ISS', []]
};
const REGIMES_REGRAS = ['Simples Nacional','Lucro Presumido','Lucro Real'];
async function listarRegras(sql) {
  return sql`SELECT id, regime, obrigacao_id, nome, ativa, opcoes, aliquota,
    aplica_comercio, aplica_servico FROM regras ORDER BY regime, id`;
}

// ==========================================
// FUNÇÕES DE SEGURANÇA (HASH E TOKEN)
// ==========================================
async function hashSenha(senha) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw", enc.encode(senha), { name: "PBKDF2" }, false, ["deriveBits", "deriveKey"]
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
    keyMaterial, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]
  );
  const exportedKey = await crypto.subtle.exportKey("raw", key);
  const hashArray = Array.from(new Uint8Array(exportedKey));
  const saltArray = Array.from(salt);
  return `${saltArray.map(b => b.toString(16).padStart(2, '0')).join('')}:${hashArray.map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

async function verificarSenha(senha, hashArmazenado) {
  if (!hashArmazenado) return false;
  const [saltHex, hashHex] = hashArmazenado.split(':');
  if (!saltHex || !hashHex) return false;

  const enc = new TextEncoder();
  const salt = new Uint8Array(saltHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
  const keyMaterial = await crypto.subtle.importKey(
    "raw", enc.encode(senha), { name: "PBKDF2" }, false, ["deriveBits", "deriveKey"]
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
    keyMaterial, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]
  );
  const exportedKey = await crypto.subtle.exportKey("raw", key);
  const hashArray = Array.from(new Uint8Array(exportedKey));
  const novoHashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

  return novoHashHex === hashHex;
}

// Sessões assinadas; a chave usa um segredo já existente no Worker.
async function chaveSessao(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode('alb-session-v1:' + (env.SESSION_SECRET || env.DATABASE_URL)), {name:'HMAC', hash:'SHA-256'}, false, ['sign','verify']);
}
async function gerarToken(usuario, env) {
  const payload = btoa(JSON.stringify({id: usuario.id, exp: Date.now() + 604800000}));
  const assinatura = await crypto.subtle.sign('HMAC', await chaveSessao(env), new TextEncoder().encode(payload));
  return payload + '.' + btoa(String.fromCharCode(...new Uint8Array(assinatura)));
}
async function lerToken(request, env, sql) {
  try {
    const token = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)token=([^;]+)/)?.[1];
    if (!token) return null;
    const partes = token.split('.');
    if (partes.length !== 2) return null;
    const [payload, assinatura] = partes;
    if (!await crypto.subtle.verify('HMAC', await chaveSessao(env), Uint8Array.from(atob(assinatura), c => c.charCodeAt(0)), new TextEncoder().encode(payload))) return null;
    const dados = JSON.parse(atob(payload));
    if (!Number.isInteger(dados.id) || !(dados.exp > Date.now())) return null;
    const usuarios = await sql`SELECT id, nome, email, is_master FROM usuarios WHERE id = ${dados.id}`;
    return usuarios[0] || null;
  } catch { return null; }
}

// ==========================================
// WORKER PRINCIPAL
// ==========================================
export default {

  // Agendamentos independentes: renovação mensal e retenção de notificações.
  async scheduled(event, env, ctx) {
    const sql = neon(env.DATABASE_URL);

    if (event.cron === '0 6 * * SUN') {
      const resultado = await sql`
        WITH removidas AS (
          DELETE FROM public.notificacoes
          WHERE criada_em < NOW() - INTERVAL '31 days'
          RETURNING id
        ) SELECT count(*)::integer AS total FROM removidas
      `;
      console.log('Limpeza semanal de notificações:', resultado[0].total, 'registros removidos.');
      return;
    }

    if (event.cron === '5 3 1 * *') {
      const total = await gerarRotinas(sql, competenciaAtualBR());
      console.log('Renovação mensal:', total, 'registros gerados.');
      return;
    }

    console.warn('Agendamento desconhecido:', event.cron);
  },

  async fetch(request, env, ctx) {
    const corsHeaders = getCorsHeaders(request);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const sql = neon(env.DATABASE_URL);

    // ==========================================
    // ROTAS DE AUTENTICAÇÃO (PÚBLICAS)
    // ==========================================
    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      try {
        const { email, senha } = await request.json();
        const usuarios = await sql`SELECT * FROM usuarios WHERE email = ${email} LIMIT 1`;

        if (usuarios.length === 0) {
          return new Response(JSON.stringify({ erro: "E-mail ou senha inválidos" }), { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } });
        }

        const usuario = usuarios[0];
        const senhaValida = await verificarSenha(senha, usuario.senha_hash);

        if (!senhaValida) {
          return new Response(JSON.stringify({ erro: "E-mail ou senha inválidos" }), { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } });
        }

        const token = await gerarToken(usuario, env);
        const cookieHeader = `token=${token}; HttpOnly; Path=/; SameSite=None; Secure; Max-Age=604800`;

        return new Response(JSON.stringify({ sucesso: true, is_master: usuario.is_master }), {
          headers: { "Content-Type": "application/json", "Set-Cookie": cookieHeader, ...corsHeaders }
        });
      } catch (erro) {
        return new Response(JSON.stringify({ erro: "Erro no login", detalhe: erro.message }), { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }
    }

    if (url.pathname === '/api/auth/me' && request.method === 'GET') {
      const usuario = await lerToken(request, env, sql);
      if (!usuario) return new Response(JSON.stringify({ erro: "Não autenticado" }), { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } });
      return new Response(JSON.stringify(usuario), { headers: { "Content-Type": "application/json", ...corsHeaders } });
    }

    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      return new Response(JSON.stringify({ sucesso: true }), {
        headers: { "Content-Type": "application/json", "Set-Cookie": "token=; HttpOnly; Path=/; SameSite=None; Secure; Max-Age=0", ...corsHeaders }
      });
    }

    // ==========================================
    // A PARTIR DAQUI, TUDO EXIGE LOGIN
    // ==========================================
    const usuarioLogado = await lerToken(request, env, sql);
    if (!usuarioLogado) {
      return new Response(JSON.stringify({ erro: "Acesso negado. Faça login." }), { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } });
    }

    // ==========================================
    // ROTAS DE USUÁRIOS (APENAS MASTER)
    // ==========================================
    if (url.pathname.startsWith('/api/usuarios')) {
      if (!usuarioLogado.is_master) {
        return new Response(JSON.stringify({ erro: "Apenas o Master pode gerenciar usuários." }), { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }

      const rotaPermissoes = url.pathname.match(/^\/api\/usuarios\/(\d+)\/permissoes$/);
      if (rotaPermissoes) {
        const id = Number(rotaPermissoes[1]);
        const resposta = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
        try {
          const usuarios = await sql`SELECT id FROM usuarios WHERE id = ${id}`;
          if (!usuarios.length) return resposta({ erro: 'Usuário não encontrado' }, 404);
          if (request.method === 'GET') {
            const linhas = await sql`SELECT permissao FROM permissoes_usuarios WHERE usuario_id = ${id} ORDER BY permissao`;
            return resposta(linhas.map(l => l.permissao));
          }
          if (request.method === 'PUT') {
            const { permissoes } = await request.json();
            const permitidas = ['ver_dashboard', 'ver_empresas', 'criar_empresa', 'editar_empresa', 'excluir_empresa', 'marcar_rotinas', 'alocar_tarefas', 'editar_regras', 'gerenciar_usuarios'];
            if (!Array.isArray(permissoes) || permissoes.some(p => !permitidas.includes(p))) return resposta({ erro: 'Permissões inválidas' }, 400);
            const lista = [...new Set(permissoes)];
            await sql.transaction([
              sql`DELETE FROM permissoes_usuarios WHERE usuario_id = ${id} AND permissao = ANY(${permitidas}::varchar[])`,
              ...lista.map(p => sql`INSERT INTO permissoes_usuarios (usuario_id, permissao) VALUES (${id}, ${p})`)
            ]);
            return resposta({ sucesso: true });
          }
          return resposta({ erro: 'Método inválido' }, 405);
        } catch (erro) {
          console.error('Erro nas permissões:', erro);
          return resposta({ erro: 'Erro ao processar permissões' }, 500);
        }
      }

      if (url.pathname === '/api/usuarios' && request.method === 'GET') {
        const usuarios = await sql`SELECT id, nome, email, is_master FROM usuarios ORDER BY nome`;
        return new Response(JSON.stringify(usuarios), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      }

      if (url.pathname === '/api/usuarios' && request.method === 'POST') {
        const dados = await request.json();
        const hash = await hashSenha(dados.senha);
        const novo = await sql`
          INSERT INTO usuarios (nome, email, senha_hash, is_master)
          VALUES (${dados.nome}, ${dados.email}, ${hash}, ${dados.is_master})
          RETURNING id, nome, email, is_master
        `;
        return new Response(JSON.stringify(novo[0]), { status: 201, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }

      if (url.pathname.startsWith('/api/usuarios/') && request.method === 'PUT') {
        const id = url.pathname.split('/')[3];
        const dados = await request.json();

        if (dados.senha) {
          const hash = await hashSenha(dados.senha);
          await sql`UPDATE usuarios SET nome=${dados.nome}, email=${dados.email}, is_master=${dados.is_master}, senha_hash=${hash} WHERE id=${id}`;
        } else {
          await sql`UPDATE usuarios SET nome=${dados.nome}, email=${dados.email}, is_master=${dados.is_master} WHERE id=${id}`;
        }
        return new Response(JSON.stringify({ sucesso: true }), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      }

      if (url.pathname.startsWith('/api/usuarios/') && request.method === 'DELETE') {
        const id = url.pathname.split('/')[3];
        await sql`DELETE FROM usuarios WHERE id=${id}`;
        return new Response(JSON.stringify({ sucesso: true }), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      }
    }

    // ==========================================
    // ROTAS DE EMPRESAS
    // ==========================================
    if (url.pathname === '/api/empresas' && request.method === 'GET') {
      try {
        const empresas = await sql`SELECT * FROM empresas ORDER BY nome_fantasia`;
        return new Response(JSON.stringify(empresas), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      } catch (erro) {
        return new Response(JSON.stringify({ erro: 'Erro ao buscar empresas', detalhe: erro.message }), { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }
    }

    if (url.pathname === '/api/empresas' && request.method === 'POST') {
      try {
        const dados = await request.json();
        if (dados.controleParcelamentos !== undefined && typeof dados.controleParcelamentos !== 'boolean') {
          return new Response(JSON.stringify({ erro: 'Controle de parcelamentos inválido' }), { status: 400, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
        }
        const novaEmpresa = await sql`
          WITH nova AS (
            INSERT INTO empresas (nome_fantasia, razao_social, cnpj, regime, tipo_tributacao, observacao, controle_parcelamentos)
            VALUES (${dados.nomeFantasia}, ${dados.razaoSocial}, ${dados.cnpj}, ${dados.regime}, ${dados.tipoTributacao}, ${dados.observacao}, ${dados.controleParcelamentos ?? false})
            RETURNING *
          ), registro AS (
            INSERT INTO empresas_log (empresa_id, usuario_id, usuario_nome, acao, campo, valor_anterior, valor_novo)
            SELECT id, ${usuarioLogado.id}, ${usuarioLogado.nome}, 'criou', 'controle_parcelamentos', NULL, controle_parcelamentos::text FROM nova
          ) SELECT * FROM nova
        `;
        return new Response(JSON.stringify(novaEmpresa[0]), { status: 201, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
      } catch (erro) {
        return new Response(JSON.stringify({ erro: 'Erro ao cadastrar', detalhe: erro.message }), { status: 500, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
      }
    }

    if (url.pathname.startsWith('/api/empresas/') && request.method === 'PUT') {
      try {
        const id = url.pathname.split('/')[3];
        const dados = await request.json();
        const cnpjFinal = (dados.cnpj && dados.cnpj.trim() !== '') ? dados.cnpj.trim() : null;

        if (dados.controleParcelamentos !== undefined && typeof dados.controleParcelamentos !== 'boolean') {
          return new Response(JSON.stringify({ erro: 'Controle de parcelamentos inválido' }), { status: 400, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
        }
        const empresaAtualizada = await sql`
          WITH anterior AS MATERIALIZED (
            SELECT * FROM empresas WHERE id = ${id} FOR UPDATE
          ), alterada AS (
            UPDATE empresas e
            SET nome_fantasia = ${dados.nomeFantasia}, razao_social = ${dados.razaoSocial}, cnpj = ${cnpjFinal},
                regime = ${dados.regime}, tipo_tributacao = ${dados.tipoTributacao}, observacao = ${dados.observacao},
                controle_parcelamentos = COALESCE(${dados.controleParcelamentos ?? null}::boolean, anterior.controle_parcelamentos), atualizado_em = NOW()
            FROM anterior WHERE e.id = anterior.id RETURNING e.*
          ), registro AS (
            INSERT INTO empresas_log (empresa_id, usuario_id, usuario_nome, acao, campo, valor_anterior, valor_novo)
            SELECT n.id, ${usuarioLogado.id}, ${usuarioLogado.nome}, 'alterou', v.campo, v.antes, v.depois
            FROM alterada n JOIN anterior a ON a.id = n.id
            CROSS JOIN LATERAL (VALUES
              ('nome_fantasia', a.nome_fantasia::text, n.nome_fantasia::text),
              ('razao_social', a.razao_social::text, n.razao_social::text),
              ('cnpj', a.cnpj::text, n.cnpj::text),
              ('regime', a.regime::text, n.regime::text),
              ('tipo_tributacao', a.tipo_tributacao::text, n.tipo_tributacao::text),
              ('observacao', a.observacao::text, n.observacao::text),
              ('controle_parcelamentos', a.controle_parcelamentos::text, n.controle_parcelamentos::text)
            ) AS v(campo, antes, depois)
            WHERE v.antes IS DISTINCT FROM v.depois
          ) SELECT * FROM alterada
        `;

        if (empresaAtualizada.length === 0) {
          return new Response(JSON.stringify({ erro: 'Empresa não encontrada' }), { status: 404, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
        }
        return new Response(JSON.stringify(empresaAtualizada[0]), { headers: { 'Content-Type': 'application/json', ...corsHeaders } });
      } catch (erro) {
        if (erro.code === '23505') {
          return new Response(JSON.stringify({ erro: 'Já existe outra empresa cadastrada com este CNPJ.' }), { status: 409, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
        }
        return new Response(JSON.stringify({ erro: 'Erro ao atualizar empresa', detalhe: erro.message }), { status: 500, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
      }
    }

    if (url.pathname.startsWith('/api/empresas/') && request.method === 'DELETE') {
      try {
        const id = url.pathname.split('/')[3];
        await sql`DELETE FROM rotinas_log WHERE empresa_id = ${id}`;
        await sql`DELETE FROM rotinas WHERE empresa_id = ${id}`;
        const deletada = await sql`DELETE FROM empresas WHERE id = ${id} RETURNING id`;

        if (deletada.length === 0) {
          return new Response(JSON.stringify({ erro: 'Empresa não encontrada' }), { status: 404, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
        }
        return new Response(JSON.stringify({ sucesso: true, idRemovido: id }), { headers: { 'Content-Type': 'application/json', ...corsHeaders } });
      } catch (erro) {
        return new Response(JSON.stringify({ erro: 'Erro ao excluir empresa', detalhe: erro.message }), { status: 500, headers: { 'Content-Type': 'application/json', ...corsHeaders } });
      }
    }

    // ==========================================
    // ROTAS DE ROTINAS E LOG
    // ==========================================
    // ALOCAÇÃO DE ROTINAS
    const responder = (dados, status = 200) => new Response(JSON.stringify(dados), {status, headers: {'Content-Type':'application/json', ...corsHeaders}});
    // NOTIFICAÇÕES — cada usuário consulta e marca somente os próprios avisos.
    if (url.pathname === '/api/notificacoes' || url.pathname.startsWith('/api/notificacoes/')) {
      const resposta = (dados, status = 200) => new Response(JSON.stringify(dados), {
        status, headers: {'Content-Type':'application/json', 'Cache-Control':'no-store', ...corsHeaders}
      });
      const usuarioId = usuarioLogado.id;
      const caminho = url.pathname;
      const limiteSolicitado = Number(url.searchParams.get('limite') ?? 30);
      const offsetSolicitado = Number(url.searchParams.get('offset') ?? 0);
      const limite = Number.isSafeInteger(limiteSolicitado) ? Math.max(1, Math.min(50, limiteSolicitado)) : 30;
      const offset = Number.isSafeInteger(offsetSolicitado) ? Math.max(0, Math.min(10000, offsetSolicitado)) : 0;
      try {
        if (caminho === '/api/notificacoes') {
          if (request.method !== 'GET') return resposta({erro:'Método inválido'},405);
          const [resumo] = await sql`
            SELECT
              (SELECT count(*)::integer FROM public.notificacoes
               WHERE destinatario_id = ${usuarioId} AND lida_em IS NULL) AS nao_lidas,
              (SELECT count(*)::integer FROM rotinas
               WHERE alocado_para = ${usuarioId} AND NOT concluida AND NOT nao_aplicavel) AS minhas_pendentes
          `;
          if (url.searchParams.get('resumo') === '1') return resposta(resumo);

          const linhas = await sql`
            SELECT n.id::text AS id, n.tipo, n.criada_em, n.lida_em,
              u.nome AS remetente_nome, r.id AS rotina_id, r.obrigacao_id,
              r.nome AS rotina_nome, r.competencia, e.id AS empresa_id,
              e.nome_fantasia AS empresa_nome,
              CASE
                WHEN r.alocado_para IS DISTINCT FROM n.destinatario_id
                  OR r.alocado_em IS DISTINCT FROM n.criada_em THEN 'alocacao_alterada'
                WHEN r.concluida THEN 'concluida'
                WHEN r.nao_aplicavel THEN 'nao_aplicavel'
                ELSE 'pendente'
              END AS status
            FROM public.notificacoes n
            JOIN rotinas r ON r.id = n.rotina_id
            JOIN empresas e ON e.id = r.empresa_id
            LEFT JOIN usuarios u ON u.id = n.remetente_id
            WHERE n.destinatario_id = ${usuarioId}
            ORDER BY (n.lida_em IS NULL) DESC, n.criada_em DESC, n.id DESC
            LIMIT ${limite + 1} OFFSET ${offset}
          `;
          return resposta({...resumo, notificacoes: linhas.slice(0, limite), tem_mais: linhas.length > limite});
        }

        if (caminho === '/api/notificacoes/minhas-pendentes') {
          if (request.method !== 'GET') return resposta({erro:'Método inválido'},405);
          const linhas = await sql`
            SELECT r.id AS rotina_id, r.obrigacao_id, r.nome AS rotina_nome,
              r.competencia, r.alocado_em, e.id AS empresa_id,
              e.nome_fantasia AS empresa_nome, u.nome AS remetente_nome
            FROM rotinas r
            JOIN empresas e ON e.id = r.empresa_id
            LEFT JOIN usuarios u ON u.id = r.alocado_por
            WHERE r.alocado_para = ${usuarioId} AND NOT r.concluida AND NOT r.nao_aplicavel
            ORDER BY r.competencia DESC, e.nome_fantasia, r.nome, r.id
            LIMIT ${limite + 1} OFFSET ${offset}
          `;
          return resposta({pendencias: linhas.slice(0, limite), tem_mais: linhas.length > limite});
        }

        if (caminho === '/api/notificacoes/ler-todas') {
          if (request.method !== 'POST') return resposta({erro:'Método inválido'},405);
          await sql`
            UPDATE public.notificacoes SET lida_em = NOW()
            WHERE destinatario_id = ${usuarioId} AND lida_em IS NULL
          `;
          return resposta({sucesso:true});
        }

        const alvo = caminho.match(/^\/api\/notificacoes\/(\d{1,19})\/ler$/);
        if (alvo) {
          if (request.method !== 'POST') return resposta({erro:'Método inválido'},405);
          const id = alvo[1];
          if (BigInt(id) <= 0n || BigInt(id) > 9223372036854775807n)
            return resposta({erro:'Identificação inválida'},400);
          const linhas = await sql`
            UPDATE public.notificacoes SET lida_em = COALESCE(lida_em, NOW())
            WHERE id = ${id}::bigint AND destinatario_id = ${usuarioId}
            RETURNING id::text AS id, lida_em
          `;
          if (!linhas.length) return resposta({erro:'Notificação não encontrada'},404);
          return resposta({sucesso:true, notificacao:linhas[0]});
        }
        return resposta({erro:'Rota não encontrada'},404);
      } catch (erro) {
        console.error('Erro nas notificações:', erro);
        return resposta({erro:'Erro ao processar notificações'},500);
      }
    }

    // REGRAS — leitura compartilhada, edição restrita à permissão existente.
    if (url.pathname === '/api/regras') {
      try {
        if (request.method === 'GET') return responder(await listarRegras(sql));
        if (request.method !== 'PUT') return responder({erro:'Método inválido'},405);
        if (!usuarioLogado.is_master) {
          const permissoes = await sql`SELECT 1 FROM permissoes_usuarios
            WHERE usuario_id = ${usuarioLogado.id} AND permissao = 'editar_regras'`;
          if (!permissoes.length) return responder({erro:'Sem permissão para editar regras'},403);
        }
        let dados;
        try { dados = await request.json(); } catch { return responder({erro:'JSON inválido'},400); }
        const { regime, regras } = dados || {};
        if (!REGIMES_REGRAS.includes(regime) || !regras || typeof regras !== 'object' || Array.isArray(regras))
          return responder({erro:'Regime ou regras inválidos'},400);
        const linhas = [];
        for (const [id, regra] of Object.entries(regras)) {
          if (!Object.hasOwn(CATALOGO_REGRAS,id) || !regra) return responder({erro:'Obrigação inválida'},400);
          const [nome, opcoesValidas] = CATALOGO_REGRAS[id];
          const { tipos, opcoes } = regra;
          if (!tipos || typeof tipos.servico !== 'boolean' || typeof tipos.comercio !== 'boolean' ||
              !(tipos.servico || tipos.comercio) || !Array.isArray(opcoes) ||
              opcoes.some(o => !opcoesValidas.includes(o)) || (opcoesValidas.length && !opcoes.length))
            return responder({erro:'Configure Serviço/Comércio e as opções de ' + nome},400);
          linhas.push({obrigacao_id:id, nome, opcoes:[...new Set(opcoes)],
            aplica_servico:tipos.servico, aplica_comercio:tipos.comercio});
        }
        // Uma instrução atômica: desativa somente obrigações omitidas, e insere/atualiza as ativas.
        // Preserva alíquotas, regras dos outros regimes e o cadastro legado de parcelamento.
        await sql`
          WITH entrada AS (
            SELECT * FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb)
            AS x(obrigacao_id text, nome text, opcoes text[], aplica_servico boolean, aplica_comercio boolean)
          ), desativadas AS (
            UPDATE regras r SET ativa = false, atualizado_em = now()
            WHERE r.regime = ${regime} AND r.ativa AND r.obrigacao_id = ANY(${Object.keys(CATALOGO_REGRAS)}::text[])
              AND NOT EXISTS (SELECT 1 FROM entrada i WHERE i.obrigacao_id = r.obrigacao_id)
          )
          INSERT INTO regras (regime, obrigacao_id, nome, ativa, opcoes, aplica_servico, aplica_comercio)
          SELECT ${regime}, obrigacao_id, nome, true, opcoes, aplica_servico, aplica_comercio FROM entrada
          ON CONFLICT (regime, obrigacao_id) DO UPDATE SET nome=EXCLUDED.nome, ativa=true,
            opcoes=EXCLUDED.opcoes, aplica_servico=EXCLUDED.aplica_servico,
            aplica_comercio=EXCLUDED.aplica_comercio, atualizado_em=now()
        `;
        return responder(await listarRegras(sql));
      } catch (erro) {
        console.error('Regras:', erro);
        return responder({erro:'Erro ao processar regras'},500);
      }
    }

    // PARCELAMENTOS — controle mensal independente das rotinas antigas
    if (['/api/parcelamentos', '/api/parcelamentos/historico'].includes(url.pathname)) {
      try {
        let modalidades = ['pmcg','estado','sn_convenc','sn_pert','relp_sn','rfb_demais','rfb_inss','pgfn_sn','pgfn_demais','pgfn_inss','pgfn_pf'];
        const dados = request.method === 'PUT' ? await request.json() : Object.fromEntries(url.searchParams);
        const empresaId = Number(dados.empresaId);
        const comp = dados.competencia;
        if (!Number.isSafeInteger(empresaId) || empresaId <= 0 || !competenciaValida(comp) || comp > competenciaAtualBR()) return responder({erro:'Empresa ou competência inválida'},400);
        const empresas = await sql`SELECT id, controle_parcelamentos, tipo_tributacao FROM empresas WHERE id = ${empresaId}`;
        if (!empresas.length) return responder({erro:'Empresa não encontrada'},404);
        if (url.pathname.endsWith('/historico') && request.method === 'GET') {
          if (!modalidades.includes(dados.modalidade)) return responder({erro:'Modalidade inválida'},400);
          return responder(await sql`SELECT * FROM parcelamentos_log WHERE empresa_id=${empresaId} AND competencia=${comp} AND modalidade=${dados.modalidade} ORDER BY id DESC`);
        }
        const tipo = empresas[0].tipo_tributacao || 'Serviço';
        modalidades = modalidades.filter(m => !(m === 'pmcg' && tipo === 'Comércio') && !(m === 'estado' && tipo === 'Serviço'));
        if (!empresas[0].controle_parcelamentos) return responder({erro:'Controle desabilitado'},409);
        if (url.pathname === '/api/parcelamentos' && request.method === 'GET') {
          return responder(await sql`
            SELECT m.modalidade, COALESCE(p.valor,'') AS valor,
              COALESCE(p.competencia=${comp} AND p.nao_se_aplica,false) AS nao_se_aplica,
              COALESCE(p.competencia=${comp} AND p.concluido,false) AS concluido,
              CASE WHEN p.competencia=${comp} THEN p.atualizado_em::text END AS versao
            FROM unnest(${modalidades}::text[]) WITH ORDINALITY AS m(modalidade,ord)
            LEFT JOIN LATERAL (SELECT * FROM parcelamentos WHERE empresa_id=${empresaId} AND modalidade=m.modalidade AND competencia<=${comp} ORDER BY competencia DESC LIMIT 1) p ON true
            ORDER BY m.ord`);
        }
        if (url.pathname !== '/api/parcelamentos' || request.method !== 'PUT') return responder({erro:'Método inválido'},405);
        const permissoes = await sql`SELECT 1 FROM permissoes_usuarios WHERE usuario_id=${usuarioLogado.id} AND permissao='marcar_rotinas'`;
        if (!usuarioLogado.is_master && !permissoes.length) return responder({erro:'Sem permissão para marcar rotinas'},403);
        const {modalidade, valor, concluido, nao_se_aplica, versao} = dados;
        if (!modalidades.includes(modalidade) || typeof valor !== 'string' || valor.length>10000 || typeof concluido !== 'boolean' || typeof nao_se_aplica !== 'boolean' || !(versao===null || typeof versao==='string') || (concluido && (nao_se_aplica || !valor.trim()))) return responder({erro:'Dados inválidos'},400);
        const linhas = await sql`
          WITH anterior AS MATERIALIZED (
            SELECT * FROM parcelamentos WHERE empresa_id=${empresaId} AND modalidade=${modalidade} AND competencia<=${comp} ORDER BY competencia DESC LIMIT 1
          ), salva AS (
            INSERT INTO parcelamentos (empresa_id,modalidade,competencia,valor,concluido,nao_se_aplica)
            SELECT ${empresaId},${modalidade},${comp},${valor},${concluido},${nao_se_aplica}
            WHERE EXISTS (SELECT 1 FROM empresas WHERE id=${empresaId} AND controle_parcelamentos)
              AND (${versao}::text IS NOT DISTINCT FROM (SELECT atualizado_em::text FROM anterior WHERE competencia=${comp}))
            ON CONFLICT (empresa_id,modalidade,competencia) DO UPDATE SET valor=EXCLUDED.valor, concluido=EXCLUDED.concluido, nao_se_aplica=EXCLUDED.nao_se_aplica, atualizado_em=clock_timestamp()
            WHERE parcelamentos.atualizado_em::text=${versao}::text
            RETURNING *
          ), logs AS (
            INSERT INTO parcelamentos_log (parcelamento_id,empresa_id,modalidade,competencia,usuario_id,usuario_nome,acao,campo,valor_anterior,valor_novo)
            SELECT s.id,s.empresa_id,s.modalidade,s.competencia,${usuarioLogado.id},${usuarioLogado.nome},CASE WHEN a.competencia=${comp} THEN 'alterou' ELSE 'criou' END,v.campo,v.antes,v.depois
            FROM salva s LEFT JOIN anterior a ON true
            CROSS JOIN LATERAL (VALUES ('valor',a.valor,s.valor),('concluido',CASE WHEN a.competencia=${comp} THEN a.concluido::text ELSE 'false' END,s.concluido::text),('nao_se_aplica',CASE WHEN a.competencia=${comp} THEN a.nao_se_aplica::text ELSE 'false' END,s.nao_se_aplica::text)) v(campo,antes,depois)
            WHERE a.competencia IS DISTINCT FROM ${comp} OR v.antes IS DISTINCT FROM v.depois
          ) SELECT salva.*, atualizado_em::text AS versao FROM salva`;
        if (!linhas.length) return responder({erro:'Registro alterado. Recarregue antes de salvar.'},409);
        return responder(linhas[0]);
      } catch (erro) {
        console.error('Parcelamentos:',erro);
        return responder({erro:'Erro ao processar parcelamentos'},500);
      }
    }

    if (['/api/rotinas/alocacao', '/api/rotinas/alocadores', '/api/rotinas/permissao-alocacao'].includes(url.pathname)) {
      try {
        const permissoes = await sql`SELECT permissao FROM permissoes_usuarios WHERE usuario_id = ${usuarioLogado.id} AND permissao = 'alocar_tarefas'`;
        const podeAlocar = !!usuarioLogado.is_master || permissoes.length > 0;
        if (url.pathname === '/api/rotinas/permissao-alocacao' && request.method === 'GET') return responder({podeAlocar});
        if (url.pathname === '/api/rotinas/alocadores' && request.method === 'GET') {
          if (!podeAlocar) return responder({erro:'Sem permissão para alocar'}, 403);
          return responder(await sql`SELECT id, nome FROM usuarios ORDER BY nome`);
        }
        if (url.pathname !== '/api/rotinas/alocacao' || !['POST','DELETE'].includes(request.method)) return responder({erro:'Método inválido'}, 405);
        const dados = await request.json();
        const empresaId = Number(dados.empresaId);
        const obrigacaoId = dados.obrigacaoId;
        const comp = dados.competencia;
        if (!Number.isInteger(empresaId) || empresaId <= 0 || typeof obrigacaoId !== 'string' || !obrigacaoId.trim() || !competenciaValida(comp)) return responder({erro:'Identificação da rotina inválida'}, 400);
        if (request.method === 'POST') {
          if (!podeAlocar) return responder({erro:'Sem permissão para alocar'}, 403);
          const destino = Number(dados.alocado_para);
          if (!Number.isInteger(destino) || destino <= 0) return responder({erro:'Usuário inválido'}, 400);
          const resultado = await sql`
            WITH alvo AS (SELECT id, nome FROM usuarios WHERE id = ${destino}),
            alterada AS (
              UPDATE rotinas r SET alocado_para = alvo.id, alocado_por = ${usuarioLogado.id}, alocado_em = NOW(), atualizado_em = NOW()
              FROM alvo WHERE r.empresa_id = ${empresaId} AND r.obrigacao_id = ${obrigacaoId} AND r.competencia = ${comp}
              AND NOT r.concluida AND NOT r.nao_aplicavel AND r.alocado_para IS NULL
              RETURNING r.*, alvo.nome AS destino_nome
            ), registro AS (
              INSERT INTO rotinas_log (empresa_id, obrigacao_id, competencia, acao, usuario_id, usuario_nome, valor)
              SELECT empresa_id, obrigacao_id, competencia, 'alocou', ${usuarioLogado.id}, ${usuarioLogado.nome}, 'Alocou para ' || destino_nome FROM alterada
            ), notificacao AS (
              INSERT INTO public.notificacoes (destinatario_id, remetente_id, rotina_id, tipo, criada_em)
              SELECT alocado_para, alocado_por, id, 'alocacao', alocado_em FROM alterada
              ON CONFLICT (destinatario_id, rotina_id, criada_em) DO NOTHING
            ) SELECT * FROM alterada`;
          if (!resultado.length) return responder({erro:'Rotina indisponível, inexistente ou usuário inválido'}, 409);
          return responder({sucesso:true, rotina:resultado[0]});
        }
        const resultado = await sql`
          WITH alterada AS (
            UPDATE rotinas SET alocado_para = NULL, alocado_por = NULL, alocado_em = NULL, atualizado_em = NOW()
            WHERE empresa_id = ${empresaId} AND obrigacao_id = ${obrigacaoId} AND competencia = ${comp}
              AND alocado_por = ${usuarioLogado.id} AND alocado_para IS NOT NULL AND NOT concluida
            RETURNING *
          ), registro AS (
            INSERT INTO rotinas_log (empresa_id, obrigacao_id, competencia, acao, usuario_id, usuario_nome, valor)
            SELECT empresa_id, obrigacao_id, competencia, 'desalocou', ${usuarioLogado.id}, ${usuarioLogado.nome}, 'Liberou a tarefa' FROM alterada
          ) SELECT * FROM alterada`;
        if (!resultado.length) return responder({erro:'Somente quem alocou pode liberar uma tarefa pendente'}, 409);
        return responder({sucesso:true, rotina:resultado[0]});
      } catch (erro) {
        console.error('Erro na alocação:', erro);
        return responder({erro:'Erro ao processar alocação'}, 500);
      }
    }

    if (url.pathname === '/api/rotinas/progresso' && request.method === 'GET') {
      try {
        const comp = resolverCompetencia(request);
        const linhas = await sql`
          SELECT empresa_id, COUNT(*) FILTER (WHERE concluida) AS concluidas
          FROM rotinas WHERE competencia = ${comp} GROUP BY empresa_id
        `;
        return new Response(JSON.stringify({ competencia: comp, progresso: linhas }), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      } catch (erro) {
        return new Response(JSON.stringify({ erro: 'Erro ao buscar progresso', detalhe: erro.message }), { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }
    }

    if (url.pathname === '/api/rotinas/historico' && request.method === 'GET') {
      try {
        const empresaId = url.searchParams.get('empresaId');
        const obrigacaoId = url.searchParams.get('obrigacaoId');
        const comp = resolverCompetencia(request);

        if (!empresaId || !obrigacaoId) {
          return new Response(JSON.stringify({ erro: 'empresaId e obrigacaoId são obrigatórios' }), { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } });
        }

        const historico = await sql`
          SELECT id, acao, usuario_id, usuario_nome, valor, criado_em
          FROM rotinas_log
          WHERE empresa_id = ${empresaId} AND obrigacao_id = ${obrigacaoId} AND competencia = ${comp}
          ORDER BY criado_em DESC, id DESC
        `;

        return new Response(JSON.stringify({ competencia: comp, historico }), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      } catch (erro) {
        return new Response(JSON.stringify({ erro: 'Erro ao buscar histórico', detalhe: erro.message }), { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }
    }

    if (url.pathname === '/api/rotinas/toggle' && request.method === 'POST') {
      try {
        const { empresaId, obrigacaoId, concluida, competencia, valor, nao_aplicavel, opcoes, valores_impostos, acoes_log } = await request.json();

        const comp = competenciaValida(competencia) ? competencia : competenciaAtualBR();

        if (!empresaId || !obrigacaoId) {
          return new Response(JSON.stringify({ erro: 'empresaId e obrigacaoId são obrigatórios' }), { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } });
        }

        const nomesObrigacoes = {
          'das': 'Guia DAS', 'impostoRetido': 'Imposto retido', 'parcelamento': 'Parcelamento',
          'efdReinf': 'EFD Reinf', 'destda': 'DeSTDA', 'efdIcms': 'EFD ICMS',
          'icmsEqSt': 'ICMS EQ/ST comércio', 'revisaoIcms': 'Revisão ICMS',
          'xmlIcmsTrans': 'XML ICMS trans', 'xmlPrefeitura': 'XML prefeitura', 'aliquotaIss': 'Alíquota ISS'
        };
        const nomeObrigacao = nomesObrigacoes[obrigacaoId] || obrigacaoId;

        const valorFinal = (typeof valor === 'string' && valor.trim() !== '') ? valor.trim() : null;
        const canalFinal = (obrigacaoId === 'das' && typeof valor === 'string' && valor.trim() !== '') ? valor.trim() : null;
        
        let nomeUsuario = null;
        try {
          const u = await sql`SELECT nome FROM usuarios WHERE id = ${usuarioLogado.id} LIMIT 1`;
          if (u.length > 0) nomeUsuario = u[0].nome;
        } catch (e) {
          console.error('Erro ao buscar nome do usuário:', e);
        }

        const rotinaSalva = await sql`
          INSERT INTO rotinas (
             empresa_id, obrigacao_id, nome, competencia,
             concluida, concluida_em, concluida_por_id, concluida_por_nome, valor, canal_envio, nao_aplicavel, opcoes_selecionadas, valores_impostos
           )
           VALUES (
             ${empresaId}, ${obrigacaoId}, ${nomeObrigacao}, ${comp},
             ${concluida},
             ${concluida ? new Date() : null},
             ${concluida ? usuarioLogado.id : null},
             ${concluida ? nomeUsuario : null},
             ${valorFinal},
             ${canalFinal},
             ${nao_aplicavel || false},
             ${opcoes || null},
             ${valores_impostos ? JSON.stringify(valores_impostos) : null}
           )
          ON CONFLICT (empresa_id, obrigacao_id, competencia)
          DO UPDATE SET
            concluida = EXCLUDED.concluida,
            concluida_em = EXCLUDED.concluida_em,
            concluida_por_id = EXCLUDED.concluida_por_id,
            concluida_por_nome = EXCLUDED.concluida_por_nome,
            valor = COALESCE(EXCLUDED.valor, rotinas.valor),
            canal_envio = COALESCE(EXCLUDED.canal_envio, rotinas.canal_envio),
            nao_aplicavel = EXCLUDED.nao_aplicavel,
            opcoes_selecionadas = COALESCE(EXCLUDED.opcoes_selecionadas, rotinas.opcoes_selecionadas),
            valores_impostos = COALESCE(EXCLUDED.valores_impostos, rotinas.valores_impostos),
            atualizado_em = NOW()
          WHERE rotinas.alocado_para IS NULL OR rotinas.alocado_para = ${usuarioLogado.id}
          RETURNING id
        `;
        if (!rotinaSalva.length) return responder({erro: "Tarefa alocada para outro usuário"}, 403);

        // ==========================================
        // LÓGICA DE LOG DETALHADO (NOVO)
        // ==========================================
        if (acoes_log && acoes_log.length > 0) {
            for (const acao of acoes_log) {
                const tipo = acao.split('_')[0]; // ativou ou desativou
                const imposto = acao.split('_')[1]; // IRRF, CSRF, etc
                const textoAcao = tipo === 'ativou' ? 'Ativou' : 'Desativou';
                const valorSalvar = valores_impostos && valores_impostos[imposto.toLowerCase()] ? valores_impostos[imposto.toLowerCase()] : '';

                await sql`
                    INSERT INTO rotinas_log (empresa_id, obrigacao_id, competencia, acao, usuario_id, usuario_nome, valor)
                    VALUES (
                        ${empresaId}, ${obrigacaoId}, ${comp},
                        ${tipo}, 
                        ${usuarioLogado.id}, ${nomeUsuario}, ${textoAcao + ' ' + imposto + (valorSalvar ? ': ' + valorSalvar : '')}
                    )
                `;
            }
        } else {
             await sql`
                 INSERT INTO rotinas_log (empresa_id, obrigacao_id, competencia, acao, usuario_id, usuario_nome, valor)
                 VALUES (
                   ${empresaId}, ${obrigacaoId}, ${comp},
                   ${concluida ? 'marcou' : 'desmarcou'},
                   ${usuarioLogado.id}, ${nomeUsuario}, ${concluida ? 'Concluiu a obrigação' : 'Salvou progresso'}
                 )
               `;
        }

        return new Response(JSON.stringify({ sucesso: true, competencia: comp }), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      } catch (erro) {
        console.error("ERRO NO BANCO:", erro);
        return new Response(JSON.stringify({ erro: 'Erro ao atualizar rotina', detalhe: erro.message, codigo: erro.code, hint: erro.hint }), { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }
    }

    // GET consulta; POST prepara as pendências da empresa antes de abrir o checklist.
    if (/^\/api\/rotinas\/\d+$/.test(url.pathname) && ['GET','POST'].includes(request.method)) {
      try {
        const empresaId = Number(url.pathname.split('/')[3]);
        const comp = resolverCompetencia(request);
        if (!Number.isSafeInteger(empresaId) || empresaId <= 0 || comp > competenciaAtualBR())
          return responder({erro:'Empresa ou competência inválida'},400);
        if (request.method === 'POST') await gerarRotinas(sql, comp, empresaId);

        const rotinas = await sql`
          SELECT r.*, destino.nome AS alocado_para_nome, autor.nome AS alocado_por_nome
          FROM rotinas r
          LEFT JOIN usuarios destino ON destino.id = r.alocado_para
          LEFT JOIN usuarios autor ON autor.id = r.alocado_por
          WHERE r.empresa_id = ${empresaId} AND r.competencia = ${comp}
          ORDER BY r.nome
        `;
        return new Response(JSON.stringify(rotinas), { headers: { "Content-Type": "application/json", ...corsHeaders } });
      } catch (erro) {
        return new Response(JSON.stringify({ erro: 'Erro ao buscar rotinas', detalhe: erro.message }), { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } });
      }
    }

    return new Response('Rota não encontrada', { status: 404, headers: corsHeaders });
  },
};