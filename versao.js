// versao.js — FONTE ÚNICA DA VERDADE
window.SISTEMA_VERSAO = {
  versao: " mv 1.1.4",
  //codinome: "milli vanily",
  data: "20/12/26",
  notas: "Versão inicial MV"
};

console.log(
  `%c Sistema Fiscal ${SISTEMA_VERSAO.versao} (${SISTEMA_VERSAO.codinome}) `,
  "background:#0b6b5d;color:#fff;padding:4px 8px;border-radius:6px;font-weight:bold"
);

document.addEventListener('DOMContentLoaded', () => {
  // Versão no footer
  const elVersao = document.getElementById('footer-versao');
  if (elVersao) {
    elVersao.textContent = `Versão ${SISTEMA_VERSAO.versao}`;
    elVersao.title = `Atualizado em ${SISTEMA_VERSAO.data}`;
  }
});

async function sairSistema() {
    if (!confirm('Deseja sair do sistema?')) return;

    try {
        const resposta = await fetch(
            'https://albrotinafiscal.contato-782.workers.dev/api/auth/logout',
            {
                method: 'POST',
                credentials: 'include'
            }
        );

        if (!resposta.ok) {
            throw new Error('Falha ao encerrar sessão.');
        }

        window.location.replace('login.html');

    } catch (erro) {
        console.error(erro);
        alert('Não foi possível sair. Tente novamente.');
    }
}

async function exibirUsuarioLogado() {
    const menu = document.querySelector('.nav-base');

    if (!menu || document.getElementById('usuario-logado')) return;

    try {
        const resposta = await fetch(
            'https://albrotinafiscal.contato-782.workers.dev/api/auth/me',
            {
                credentials: 'include'
            }
        );

        if (!resposta.ok) return;

        const usuario = await resposta.json();

        const bloco = document.createElement('div');
        bloco.id = 'usuario-logado';
        bloco.className = 'usuario-logado';

        bloco.innerHTML = `
            <div class="usuario-avatar"></div>
            <div class="usuario-dados rotulo">
                <div class="usuario-nome"></div>
                <div class="usuario-email"></div>
            </div>
        `;

        bloco.querySelector('.usuario-avatar').textContent =
            (usuario.nome || 'U').charAt(0).toUpperCase();

        bloco.querySelector('.usuario-nome').textContent =
            usuario.nome || 'Usuário';

        bloco.querySelector('.usuario-email').textContent =
            usuario.email || '';

        bloco.title = `${usuario.nome || ''} - ${usuario.email || ''}`;

        menu.prepend(bloco);
        iniciarNotificacoes(menu, bloco);

    } catch (erro) {
        console.error('Erro ao identificar usuário:', erro);
    }
}

document.addEventListener(
    'DOMContentLoaded',
    exibirUsuarioLogado
);

// Notificações compartilhadas por todas as páginas autenticadas.
// Não recarrega a página, nem interfere nos formulários e checklists.
function iniciarNotificacoes(menu, perfil) {
    if (document.getElementById('alb-notif-painel')) return;

    const API = 'https://albrotinafiscal.contato-782.workers.dev/api/notificacoes';
    const POR_PAGINA = 20;
    const INTERVALO = 45000;
    let aba = 'avisos', offset = 0, numeroAvisos = null, numeroPendentes = null;
    let consultaLista = 0, consultaResumo = 0, resumoEmCurso = false, novaConsulta = false;
    let ultimoResumo = 0, resumoIndisponivel = false, marcandoTodas = false;
    const marcando = new Set();

    const estilo = document.createElement('style');
    estilo.id = 'alb-notif-estilo';
    estilo.textContent = `
      .alb-notif-sidebar {overflow-x:hidden;overflow-y:auto}
      #alb-notif-painel[hidden], #alb-notif-painel [hidden] {display:none!important}
      .alb-notif-nav {position:relative;flex:none;height:38px;gap:9px;font-size:.86rem}
      .alb-notif-nav .rotulo {flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
      .alb-notif-num {display:inline-flex;align-items:center;justify-content:center;min-width:23px;height:21px;padding:0 5px;border-radius:8px;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;background:var(--surface-2,#eee);color:var(--ink-2,#566661);flex:none}
      .alb-notif-num.ativo {background:var(--accent,#0b6b5d);color:var(--accent-ink,#fff)}
      
        #alb-notif-avisos .alb-notif-num.ativo,
        #alb-notif-tab-avisos .alb-notif-num.ativo {
            background: #e11924;
            color: #ffffff;
        }

        #alb-notif-avisos:has(.alb-notif-num.ativo) {
            color: #e11924;
            background: rgba(225, 25, 36, 0.10);
        }

        :root[data-tema="dark"] #alb-notif-avisos:has(.alb-notif-num.ativo) {
            color: #ff4545;
        }

      
      :root[data-menu="recolhido"] .alb-notif-nav .alb-notif-num {position:absolute;right:0;top:0;min-width:17px;height:17px;padding:0 3px;font-size:9px;border-radius:6px}
      :root[data-menu="recolhido"] .alb-notif-nav .i {margin-right:5px}
      #alb-notif-painel {position:fixed;z-index:60;bottom:50px;left:12px;width:420px;max-width:calc(100vw - 24px);max-height:calc(100vh - 70px);max-height:calc(100dvh - 70px);display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--line-forte,#ccd5d0);border-radius:16px;box-shadow:0 12px 40px #0003;background:var(--surface,#fff);color:var(--ink,#14201d);font:inherit}
      #alb-notif-painel button {font:inherit;color:inherit;cursor:pointer}
      #alb-notif-painel button:disabled {opacity:.5;cursor:default}
      #alb-notif-painel .alb-notif-cab {display:flex;align-items:center;justify-content:space-between;padding:15px 16px 8px;gap:12px}
      #alb-notif-painel h2 {font:700 1.18rem var(--titulo,system-ui);margin:0}
      #alb-notif-painel .alb-notif-icone {padding:6px;display:grid;place-items:center;flex:none;border:0;background:transparent;border-radius:8px;color:var(--ink-2,#566661)}
      #alb-notif-painel .alb-notif-icone:hover {background:var(--surface-2,#eee);color:var(--ink)}
      #alb-notif-painel .alb-notif-abas {display:grid;grid-template-columns:1fr 1fr;gap:5px;background:var(--surface-2,#eee);padding:4px;border-radius:10px;margin:6px 16px 10px}
      #alb-notif-painel .alb-notif-aba {display:flex;align-items:center;justify-content:center;gap:5px;padding:8px 4px;min-width:0;font-size:.81rem;font-weight:600;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--ink-2,#566661);white-space:nowrap}
      #alb-notif-painel .alb-notif-aba[aria-pressed="true"] {border-color:var(--line,#ddd);background:var(--surface,#fff);color:var(--ink);box-shadow:0 1px 2px #0001}
      #alb-notif-painel .alb-notif-acoes {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:0 16px 9px;border-bottom:1px solid var(--line,#ddd)}
      #alb-notif-painel .alb-notif-texto-btn {border:0;background:none;padding:5px 0;color:var(--accent,#0b6b5d);font-size:.78rem;font-weight:600}
      #alb-notif-painel .alb-notif-texto-btn:hover:not(:disabled) {text-decoration:underline}
      #alb-notif-painel .alb-notif-estado {padding:8px 16px;font-size:.78rem;color:var(--ink-2,#566661);background:var(--surface-2,#eee)}
      #alb-notif-painel .alb-notif-estado.erro {color:var(--perigo,#b42318)}
      #alb-notif-lista {min-height:0;max-height:440px;overflow:auto;overscroll-behavior:contain}
      #alb-notif-painel .alb-notif-vazio {padding:32px 18px;text-align:center;color:var(--ink-2,#566661);font-size:.87rem}
      #alb-notif-painel .alb-notif-item {padding:13px 15px;border-bottom:1px solid var(--line,#ddd);border-left:3px solid transparent;display:flex;align-items:flex-start;gap:10px}
      #alb-notif-painel .alb-notif-item.nao-lida {border-left-color:var(--accent,#0b6b5d);background:color-mix(in srgb,var(--accent,#0b6b5d) 7%,var(--surface,#fff))}
      #alb-notif-painel .alb-notif-link {display:block;flex:1;min-width:0;text-decoration:none;color:inherit;overflow-wrap:anywhere}
      #alb-notif-painel .alb-notif-link:hover .alb-notif-tarefa {color:var(--accent,#0b6b5d);text-decoration:underline}
      #alb-notif-painel .alb-notif-empresa {display:block;font-size:.87rem;font-weight:700;line-height:1.3}
      #alb-notif-painel .alb-notif-tarefa {display:block;font-size:.89rem;margin-top:4px}
      #alb-notif-painel .alb-notif-meta {display:block;color:var(--ink-2,#566661);font-size:.76rem;margin-top:5px;line-height:1.4}
      #alb-notif-painel .alb-notif-situacao {display:inline-block;font-size:.7rem;font-weight:600;border:1px solid var(--line-forte,#ccc);border-radius:5px;padding:2px 6px;color:var(--ink-2,#566661);margin-top:8px}
      #alb-notif-painel .alb-notif-situacao.pendente {color:var(--accent,#0b6b5d);border-color:var(--accent,#0b6b5d)}
      #alb-notif-painel .alb-notif-pag {display:flex;gap:10px;justify-content:space-between;align-items:center;padding:9px 16px;border-top:1px solid var(--line,#ddd);font-size:.78rem;color:var(--ink-2,#566661)}
      #alb-notif-painel .alb-notif-rodape {padding:9px 16px;border-top:1px solid var(--line,#ddd);font-size:.75rem;color:var(--ink-2,#566661)}
      @media(max-height:720px) { .alb-notif-nav {height:32px} #alb-notif-painel {bottom:42px;max-height:calc(100dvh - 54px)} }
      @media(max-width:480px) {#alb-notif-painel {bottom:42px;width:calc(100vw - 24px)} #alb-notif-painel .alb-notif-aba {font-size:.76rem}}
      .notificacao-rotina-alvo {outline:2px solid var(--accent,#0b6b5d);outline-offset:-3px;scroll-margin-top:24px;scroll-margin-bottom:70px}
    `;
    document.head.appendChild(estilo);
    menu.closest('.sidebar')?.classList.add('alb-notif-sidebar');

    const icones = {
        sino: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
        tarefas: '<rect x="4" y="4" width="16" height="17" rx="2"/><path d="M9 4V2h6v2M8 12l2 2 5-5M8 17h7"/>',
        fechar: '<path d="M6 6l12 12M18 6L6 18"/>',
        ler: '<path d="m5 12 4 4L19 6"/>'
    };
    const icone = nome => '<svg class="i" aria-hidden="true" viewBox="0 0 24 24">'+icones[nome]+'</svg>';
    function criarBotao(id, texto, desenho) {
        const b = document.createElement('button');
        b.type = 'button'; b.id = id; b.className = 'nav-item alb-notif-nav';
        b.setAttribute('aria-controls','alb-notif-painel');
        b.setAttribute('aria-expanded','false');
        b.innerHTML = icone(desenho)+'<span class="rotulo"></span><span class="alb-notif-num">—</span>';
        b.querySelector('.rotulo').textContent = texto;
        b.title = texto; b.setAttribute('aria-label', texto);
        menu.insertBefore(b, perfil);
        return b;
    }
    const sino = criarBotao('alb-notif-avisos','Notificações','sino');
    const pendentes = criarBotao('alb-notif-pendentes','Minhas pendências','tarefas');

    const painel = document.createElement('section');
    painel.id = 'alb-notif-painel'; painel.hidden = true;
    painel.setAttribute('role','region'); painel.setAttribute('aria-labelledby','alb-notif-titulo');
    painel.innerHTML = `
        <div class="alb-notif-cab"><h2 id="alb-notif-titulo">Notificações</h2><button type="button" class="alb-notif-icone" id="alb-notif-fechar" title="Fechar" aria-label="Fechar notificações">${icone('fechar')}</button></div>
        <div class="alb-notif-abas" role="group" aria-label="Tipo de informação">
          <button type="button" class="alb-notif-aba" id="alb-notif-tab-avisos" aria-pressed="true">Avisos <span class="alb-notif-num">—</span></button>
          <button type="button" class="alb-notif-aba" id="alb-notif-tab-pendentes" aria-pressed="false">Pendências <span class="alb-notif-num">—</span></button>
        </div>
        <div class="alb-notif-acoes">
          <button type="button" class="alb-notif-texto-btn" id="alb-notif-atualizar">Atualizar</button>
          <button type="button" class="alb-notif-texto-btn" id="alb-notif-ler-todas">Marcar todas como lidas</button>
        </div>
        <div class="alb-notif-estado" id="alb-notif-estado" role="status" hidden></div>
        <div id="alb-notif-lista" aria-label="Lista" aria-busy="false"></div>
        <div class="alb-notif-pag" id="alb-notif-pag" hidden>
          <button type="button" class="alb-notif-texto-btn" id="alb-notif-ant">Anterior</button>
          <span id="alb-notif-pagina"></span>
          <button type="button" class="alb-notif-texto-btn" id="alb-notif-prox">Próxima</button>
        </div>
        <div class="alb-notif-rodape">As rotinas abrem em uma nova aba.</div>
    `;
    document.body.appendChild(painel);
    const el = id => painel.querySelector('#alb-notif-'+id);
    const lista = el('lista');
    const avisosTab = el('tab-avisos'), pendentesTab = el('tab-pendentes');
    let ultimoBotao = sino;

    function posicionar() {
        const borda = menu.closest('.sidebar')?.getBoundingClientRect().right || 0;
        const largura = Math.min(420, innerWidth - 24);
        painel.style.left = (innerWidth - borda >= largura + 24 ? borda + 12 : Math.max(12, innerWidth - largura - 12))+'px';
    }
    function fechar(devolverFoco = true) {
        if (painel.hidden) return;
        painel.hidden = true; consultaLista++;
        sino.setAttribute('aria-expanded','false');
        pendentes.setAttribute('aria-expanded','false');
        if (devolverFoco) ultimoBotao.focus();
    }
    function selecionarAba(nova) {
        aba = nova; offset = 0;
        avisosTab.setAttribute('aria-pressed',String(aba==='avisos'));
        pendentesTab.setAttribute('aria-pressed',String(aba==='pendentes'));
        sino.setAttribute('aria-expanded',String(!painel.hidden && aba==='avisos'));
        pendentes.setAttribute('aria-expanded',String(!painel.hidden && aba==='pendentes'));
        el('titulo').textContent = aba==='avisos' ? 'Notificações' : 'Minhas tarefas pendentes';
        el('ler-todas').hidden = aba!=='avisos';
        carregarLista();
    }
    function abrir(nova, botao) {
        if (!painel.hidden && aba===nova) { fechar(); return; }
        ultimoBotao = botao; painel.hidden = false;
        posicionar(); selecionarAba(nova);
        if (nova==='pendentes') atualizarResumo(true);
        el('fechar').focus();
    }
    function estado(texto='', erro=false) {
        el('estado').hidden = !texto;
        el('estado').textContent = texto;
        el('estado').classList.toggle('erro',erro);
    }
    function atualizarNumero(botao, qtd, titulo) {
        const badge = botao.querySelector('.alb-notif-num');
        badge.textContent = qtd == null ? '—' : qtd > 99 ? '99+' : String(qtd);
        badge.classList.toggle('ativo',qtd>0);
        const desc = titulo + (qtd == null ? ': indisponível' : ': '+qtd) + (resumoIndisponivel ? ' · sem atualização' : '');
        botao.title = desc;
        botao.setAttribute('aria-label',desc);
    }
    function aplicarResumo(dados) {
        const a = dados?.nao_lidas, p = dados?.minhas_pendentes;
        if (!Number.isInteger(a) || a<0 || !Number.isInteger(p) || p<0) throw new Error('Resumo inválido');
        numeroAvisos = a; numeroPendentes = p; resumoIndisponivel = false;
        atualizarContadores();
    }
    function atualizarContadores() {
        atualizarNumero(sino,numeroAvisos,'Notificações não lidas');
        atualizarNumero(pendentes,numeroPendentes,'Minhas tarefas pendentes');
        atualizarNumero(avisosTab,numeroAvisos,'Avisos não lidos');
        atualizarNumero(pendentesTab,numeroPendentes,'Tarefas pendentes');
        el('ler-todas').disabled = marcandoTodas || numeroAvisos === 0;
    }
    async function requisitar(sufixo='', method='GET') {
        const abortador = new AbortController();
        const timer = setTimeout(()=>abortador.abort(),15000);
        try {
            const r = await fetch(API+sufixo,{method,credentials:'include',cache:'no-store',signal:abortador.signal});
            if (!r.ok) throw new Error(r.status===401 ? 'Sessão expirada. Faça login novamente.' : 'Não foi possível consultar as notificações.');
            return await r.json();
        } finally { clearTimeout(timer); }
    }
    async function atualizarResumo(forcar=false) {
        if (document.hidden) return;
        if (resumoEmCurso) { if (forcar) novaConsulta=true; return; }
        if (!forcar && Date.now()-ultimoResumo<3000) return;
        resumoEmCurso=true; ultimoResumo=Date.now();
        const seq = ++consultaResumo;
        try {
            const dados = await requisitar('?resumo=1');
            if (seq===consultaResumo) aplicarResumo(dados);
        } catch {
            if (seq===consultaResumo) { resumoIndisponivel=true; atualizarContadores(); }
        } finally {
            resumoEmCurso=false;
            if (novaConsulta) { novaConsulta=false; atualizarResumo(true); }
        }
    }
    function texto(classe, valor) {
        const s = document.createElement('span');
        s.className=classe; s.textContent=valor;
        return s;
    }
    function dataHora(iso) {
        const d = new Date(iso || NaN);
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR',{timeZone:'America/Campo_Grande',day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'});
    }
    function linha(item, aviso) {
        const div = document.createElement('div');
        div.className='alb-notif-item'+(aviso&&!item.lida_em?' nao-lida':'');
        const link = document.createElement('a');
        link.className='alb-notif-link';
        const url = new URL('rotinas.html',window.location.href);
        url.searchParams.set('empresa_id',String(item.empresa_id));
        url.searchParams.set('competencia',String(item.competencia));
        url.searchParams.set('obrigacao_id',String(item.obrigacao_id));
        link.href=url.href; link.target='_blank'; link.rel='noopener noreferrer';
        link.title='Abrir rotina em nova aba';
        link.append(texto('alb-notif-empresa',item.empresa_nome||'Empresa'),texto('alb-notif-tarefa',item.rotina_nome||'Rotina'));
        const c = String(item.competencia||'');
        const comp = /^\d{4}-\d{2}$/.test(c) ? c.slice(5)+'/'+c.slice(0,4) : c;
        link.append(texto('alb-notif-meta','Competência '+comp+' · '+(item.remetente_nome?'Alocado por '+item.remetente_nome:'Responsável pela alocação indisponível')));
        const quando = dataHora(aviso?item.criada_em:item.alocado_em);
        if (quando) link.append(texto('alb-notif-meta',quando));
        if (aviso) {
            const estados={pendente:'Pendente',concluida:'Concluída',nao_aplicavel:'Não aplicável',alocacao_alterada:'Alocação alterada'};
            link.append(texto('alb-notif-situacao'+(item.status==='pendente'?' pendente':''),estados[item.status]||'Notificação de alocação'));
            if (!item.lida_em) link.addEventListener('click',()=>marcarLida(item.id));
        }
        div.append(link);
        if (aviso && !item.lida_em) {
            const b = document.createElement('button'); b.type='button'; b.className='alb-notif-icone';
            b.title='Marcar como lida'; b.setAttribute('aria-label','Marcar como lida: '+(item.rotina_nome||'notificação'));
            b.innerHTML=icone('ler'); b.disabled=marcando.has(String(item.id));
            b.addEventListener('click',()=>marcarLida(item.id,b)); div.append(b);
        }
        return div;
    }
    async function carregarLista() {
        if (painel.hidden) return;
        const seq=++consultaLista, alvo=aba, inicio=offset;
        const resumoSeq = alvo==='avisos' ? ++consultaResumo : null;
        estado('Carregando…'); lista.setAttribute('aria-busy','true');
        el('pag').hidden=true;
        lista.replaceChildren();
        try {
            const dados=await requisitar((alvo==='avisos'?'':'/minhas-pendentes')+'?limite='+POR_PAGINA+'&offset='+inicio);
            if (seq!==consultaLista || painel.hidden) return;
            if (resumoSeq!==null && resumoSeq===consultaResumo) aplicarResumo(dados);
            const itens=alvo==='avisos'?dados.notificacoes:dados.pendencias;
            if (!Array.isArray(itens)) throw new Error('Lista inválida');
            if (!itens.length && inicio>0) {offset=Math.max(0,inicio-POR_PAGINA);return carregarLista();}
            if (!itens.length) {
                const vazio=document.createElement('div'); vazio.className='alb-notif-vazio';
                vazio.textContent=alvo==='avisos'?'Nenhuma notificação.':'Nenhuma tarefa alocada pendente.'; lista.append(vazio);
            } else lista.append(...itens.map(item=>linha(item,alvo==='avisos')));
            el('pag').hidden=inicio===0&&!dados.tem_mais;
            el('ant').disabled=inicio===0;
            el('prox').disabled=!dados.tem_mais;
            el('pagina').textContent='Página '+(Math.floor(inicio/POR_PAGINA)+1);
            estado();
        } catch(e) {
            if (seq===consultaLista && !painel.hidden) estado(e.message||'Falha ao carregar. Clique em Atualizar.',true);
        } finally {
            if (seq===consultaLista) lista.setAttribute('aria-busy','false');
        }
    }
    async function marcarLida(id,botao) {
        id=String(id);
        if (!/^\d{1,19}$/.test(id)||marcando.has(id)) return;
        marcando.add(id);
        if (botao) botao.disabled=true;
        try {
            await requisitar('/'+id+'/ler','POST');
            if (!painel.hidden && aba==='avisos') {offset=0;await carregarLista();}
            atualizarResumo(true);
        } catch { if (!painel.hidden) estado('Não foi possível marcar o aviso como lido. Tente novamente.',true); }
        finally {marcando.delete(id);if(botao)botao.disabled=false;}
    }
    async function marcarTodas() {
        if (marcandoTodas) return;
        marcandoTodas=true; atualizarContadores();
        try {
            await requisitar('/ler-todas','POST');
            if (!painel.hidden && aba==='avisos') {offset=0;await carregarLista();}
            atualizarResumo(true);
        } catch {if(!painel.hidden)estado('Não foi possível marcar os avisos como lidos. Tente novamente.',true);}
        finally {marcandoTodas=false; atualizarContadores();}
    }
    sino.addEventListener('click',()=>abrir('avisos',sino));
    pendentes.addEventListener('click',()=>abrir('pendentes',pendentes));
    avisosTab.addEventListener('click',()=>{if(aba!=='avisos')selecionarAba('avisos');});
    pendentesTab.addEventListener('click',()=>{if(aba!=='pendentes')selecionarAba('pendentes');atualizarResumo(true);});
    el('fechar').addEventListener('click',()=>fechar());
    el('atualizar').addEventListener('click',()=>{offset=0;carregarLista();atualizarResumo(true);});
    el('ler-todas').addEventListener('click',marcarTodas);
    el('ant').addEventListener('click',()=>{offset=Math.max(0,offset-POR_PAGINA);carregarLista();});
    el('prox').addEventListener('click',()=>{offset+=POR_PAGINA;carregarLista();});
    document.addEventListener('pointerdown',e=>{
        if (!painel.hidden && !painel.contains(e.target) && !sino.contains(e.target) && !pendentes.contains(e.target)) fechar(false);
    });
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!painel.hidden){e.preventDefault();fechar();}});
    window.addEventListener('resize',()=>{if(!painel.hidden)posicionar();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)atualizarResumo();});
    window.addEventListener('focus',()=>atualizarResumo());
    window.addEventListener('online',()=>atualizarResumo(true));
    // Outras páginas podem solicitar atualização imediata após uma alteração bem-sucedida.
    window.atualizarResumoNotificacoes=()=>atualizarResumo(true);
    setInterval(()=>atualizarResumo(),INTERVALO);
    atualizarResumo(true);
}
