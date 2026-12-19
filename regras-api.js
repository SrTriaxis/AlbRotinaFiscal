// ALB — regras fiscais centralizadas. Sem fallback para regras do navegador.
window.RegrasFiscais = (() => {
    const api = 'https://albrotinafiscal.contato-782.workers.dev';
    async function requisitar(caminho, opcoes = {}) {
        const controller = new AbortController();
        const limite = setTimeout(() => controller.abort(), 20000);
        try {
            const r = await fetch(api + caminho, {
                ...opcoes, credentials: 'include', cache: 'no-store', signal: controller.signal
            });
            if (r.status === 401) {
                window.location.replace('login.html');
                throw Error('Sessão expirada.');
            }
            const dados = await r.json();
            if (!r.ok) throw Error(dados.erro || 'Falha na comunicação com o servidor.');
            return dados;
        } finally { clearTimeout(limite); }
    }
    function normalizar(linhas) {
        if (!Array.isArray(linhas)) throw Error('Resposta inválida das regras.');
        const regras = {};
        for (const r of linhas) {
            if (!r.ativa || r.obrigacao_id === 'parcelamento') continue;
            const regime = regras[r.regime] ||= {};
            regime[r.obrigacao_id] = {
                opcoes: Array.isArray(r.opcoes) ? r.opcoes : [],
                tipos: { servico: r.aplica_servico === true, comercio: r.aplica_comercio === true },
                pendente: !(r.aplica_servico === true || r.aplica_comercio === true)
            };
        }
        return regras;
    }
    async function carregar() { return normalizar(await requisitar('/api/regras')); }
    async function salvar(regime, regras) {
        return normalizar(await requisitar('/api/regras', {
            method: 'PUT', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({regime, regras})
        }));
    }
    function pendentes(empresa, regras) {
        return empresa.ativo !== false && Object.values(regras[empresa.regime] || {}).some(r => r.pendente);
    }
    function obrigacoes(empresa, regras, catalogo, cache = {}, historico = false) {
        const config = regras[empresa.regime] || {};
        const tipo = empresa.tipoTributacao || 'Serviço';
        return catalogo.filter(o => {
            if (o.id === 'parcelamento') return false;
            const r = config[o.id];
            const info = cache[o.id];
            // Não esconda uma alocação, conclusão ou progresso já registrado.
            if (info && (historico || info.concluida || info.alocado_para != null || info.nao_aplicavel || info.valor || info.canal_envio || info.concluida_em || info.observacao || info.opcoes_selecionadas?.length || Object.keys(info.valores_impostos || {}).length)) return true;
            return (historico || empresa.ativo !== false) && !!r && !r.pendente && (
                (r.tipos.servico && ['Serviço','Ambos'].includes(tipo)) ||
                (r.tipos.comercio && ['Comércio','Ambos'].includes(tipo))
            );
        });
    }
    return { carregar, salvar, requisitar, obrigacoes, pendentes };
})();
