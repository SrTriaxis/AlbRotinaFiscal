// versao.js — FONTE ÚNICA DA VERDADE
window.SISTEMA_VERSAO = {
  versao: " mv 1.1.3",
  //codinome: "milli vanily",
  data: "19/12/26",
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

    } catch (erro) {
        console.error('Erro ao identificar usuário:', erro);
    }
}

document.addEventListener(
    'DOMContentLoaded',
    exibirUsuarioLogado
);