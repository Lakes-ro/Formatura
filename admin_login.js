// admin_login.js
import { supabase } from './supabase.js';

const form = document.getElementById('form-login');
const statusEl = document.getElementById('login-status');
const btnEntrar = document.getElementById('btn-entrar');

function mostrarStatus(mensagem, tipo) {
  statusEl.textContent = mensagem;
  statusEl.className = `form-status ${tipo}`;
}

// Erro de rede/DNS (ex.: ERR_NAME_NOT_RESOLVED) não é senha errada.
function ehErroDeRede(erro) {
  return (
    !erro.status ||
    erro.name === 'AuthRetryableFetchError' ||
    /fetch|network|failed to|load failed/i.test(erro.message || '')
  );
}

// Se já existe sessão válida, vai direto pro painel
supabase.auth.getSession()
  .then(({ data }) => {
    if (data.session) window.location.href = 'admin.html';
  })
  .catch(() => { /* sem rede: segue para o formulário */ });

form.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  mostrarStatus('', '');

  const email = document.getElementById('email').value.trim();
  const senha = document.getElementById('senha').value;

  if (!email || !senha) {
    mostrarStatus('Preencha e-mail e senha.', 'erro');
    return;
  }

  btnEntrar.disabled = true;
  mostrarStatus('Entrando...', '');

  let resposta;
  try {
    resposta = await supabase.auth.signInWithPassword({ email, password: senha });
  } catch (e) {
    mostrarStatus('Sem conexão com o servidor. Verifique sua internet, DNS ou VPN e tente de novo.', 'erro');
    btnEntrar.disabled = false;
    return;
  }

  if (resposta.error) {
    mostrarStatus(
      ehErroDeRede(resposta.error)
        ? 'Sem conexão com o servidor. Verifique sua internet, DNS ou VPN e tente de novo.'
        : 'E-mail ou senha inválidos.',
      'erro'
    );
    btnEntrar.disabled = false;
    return;
  }

  window.location.href = 'admin.html';
});
