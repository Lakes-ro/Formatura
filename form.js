// form.js
// Lógica do formulário de captação de homenagens.

import { supabase, BUCKET_MIDIAS } from './supabase.js';
import { animarContador, digitarFrase, confete, compartilhar } from './efeitos.js?v=1';

const form = document.getElementById('form-dedicatoria');
const editor = document.getElementById('mensagem');
const statusEl = document.getElementById('form-status');
const btnEnviar = document.getElementById('btn-enviar');
const inputMidia = document.getElementById('midia');
const dropzone = document.getElementById('dropzone');
const midiaPreview = document.getElementById('midia-preview');
const btnAudio = document.getElementById('btn-audio'); // botão removido do HTML; o código abaixo só age se ele existir
const musica = document.getElementById('musica-tema');
const contadorCharsEl = document.getElementById('contador-chars');

const modal = document.getElementById('modal-obrigado');
const modalAviso = document.getElementById('modal-aviso');

const TAGS_PERMITIDAS = ['b', 'i', 'u', 'strong', 'em', 'br', 'p', 'div'];
const LIMITE_MENSAGEM = 20000;
const LIMITE_ARQUIVO = 10 * 1024 * 1024; // 10 MB (mesmo limite do bucket)
const TIPOS_ACEITOS = /^(image\/(jpeg|png|webp|gif|heic)|audio\/(mpeg|mp4|x-m4a|wav|ogg|webm|aac))$/;

// Enter no editor cria <p> (em vez de <div>)
document.execCommand('defaultParagraphSeparator', false, 'p');

// ---------------------------------------------------------------
// Frase digitada do topo
// ---------------------------------------------------------------
digitarFrase(document.getElementById('frase-digitada'), [
  'Sua mensagem faz parte dessa conquista.',
  'Cada homenagem é um incentivo.',
  'Uma conquista construída com dedicação.',
  'Obrigado por fazer parte dessa trajetória.',
]);

// ---------------------------------------------------------------
// Contador: total de homenagens recebidas (RPC SECURITY DEFINER).
// Atualiza ao abrir, ao voltar para a aba e a cada 30 s.
// ---------------------------------------------------------------
async function carregarContador() {
  const contadorEl = document.getElementById('contador-homenagens');
  const labelEl = document.getElementById('hero-stats-label');
  if (!contadorEl || !labelEl) return;

  const { data, error } = await supabase.rpc('total_homenagens');
  if (error) {
    console.error(error);
    return;
  }

  const total = Number(data) || 0;
  animarContador(contadorEl, total);
  labelEl.textContent = total === 1
    ? 'pessoa já deixou uma homenagem'
    : 'pessoas já deixaram uma homenagem';
}

carregarContador();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') carregarContador();
});
setInterval(carregarContador, 30000);

// ---------------------------------------------------------------
// Erros por campo (borda vermelha + texto)
// ---------------------------------------------------------------
function campoPorNome(nome) {
  return document.querySelector(`.campo[data-campo="${nome}"]`);
}

function marcarErro(nome, texto) {
  const campo = campoPorNome(nome);
  if (!campo) return;
  campo.classList.add('invalido');
  const el = campo.querySelector('.campo-erro');
  if (el) el.textContent = texto;
}

function limparErro(nome) {
  const campo = campoPorNome(nome);
  if (!campo) return;
  campo.classList.remove('invalido');
  const el = campo.querySelector('.campo-erro');
  if (el) el.textContent = '';
}

function limparTodosErros() {
  document.querySelectorAll('.campo.invalido').forEach((c) => {
    c.classList.remove('invalido');
    const el = c.querySelector('.campo-erro');
    if (el) el.textContent = '';
  });
}

document.getElementById('nome').addEventListener('input', () => limparErro('nome'));
document.getElementById('relacao-outro').addEventListener('input', () => limparErro('relacao-outro'));

// ---------------------------------------------------------------
// Editor: toolbar, colar como texto puro, contador de caracteres
// ---------------------------------------------------------------
document.querySelectorAll('.editor-toolbar button').forEach((botao) => {
  botao.addEventListener('click', () => {
    document.execCommand(botao.dataset.cmd, false, null);
    editor.focus();
  });
});

// Colar sempre como texto puro: evita trazer estilos e HTML de outros sites.
editor.addEventListener('paste', (evento) => {
  evento.preventDefault();
  const texto = (evento.clipboardData || window.clipboardData).getData('text/plain');
  document.execCommand('insertText', false, texto);
});

function atualizarContadorChars() {
  const total = editor.textContent.length;
  contadorCharsEl.textContent = `${total.toLocaleString('pt-BR')} / ${LIMITE_MENSAGEM.toLocaleString('pt-BR')}`;
  contadorCharsEl.classList.toggle('perto', total > LIMITE_MENSAGEM * 0.9 && total <= LIMITE_MENSAGEM);
  contadorCharsEl.classList.toggle('excedeu', total > LIMITE_MENSAGEM);
}

editor.addEventListener('input', () => {
  atualizarContadorChars();
  limparErro('mensagem');
});

// ---------------------------------------------------------------
// Relação (chips) + campo "Qual?" quando "Outros"
// ---------------------------------------------------------------
const campoRelacaoOutro = document.getElementById('campo-relacao-outro');
const inputRelacaoOutro = document.getElementById('relacao-outro');

function relacaoSelecionada() {
  const marcado = form.querySelector('input[name="relacao"]:checked');
  return marcado ? marcado.value : '';
}

function atualizarCampoOutro() {
  const mostrarOutro = relacaoSelecionada() === 'Outros';
  campoRelacaoOutro.hidden = !mostrarOutro;
  inputRelacaoOutro.required = mostrarOutro;
  if (!mostrarOutro) {
    inputRelacaoOutro.value = '';
    limparErro('relacao-outro');
  }
}

form.querySelectorAll('input[name="relacao"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    limparErro('relacao');
    atualizarCampoOutro();
    if (relacaoSelecionada() === 'Outros') inputRelacaoOutro.focus();
  });
});

function obterRelacaoFinal() {
  const escolhida = relacaoSelecionada();
  return escolhida === 'Outros' ? inputRelacaoOutro.value.trim() : escolhida;
}

// ---------------------------------------------------------------
// Mídia: validação, pré-visualização e arrastar e soltar
// ---------------------------------------------------------------
let urlPreview = null;

function limparPreview() {
  if (urlPreview) URL.revokeObjectURL(urlPreview);
  urlPreview = null;
  midiaPreview.textContent = '';
}

function formatarTamanho(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function validarArquivo(arquivo) {
  if (!arquivo) return '';
  if (!TIPOS_ACEITOS.test(arquivo.type)) return 'Formato não aceito. Envie uma foto (JPG, PNG, WebP) ou um áudio (MP3, M4A, WAV).';
  if (arquivo.size > LIMITE_ARQUIVO) return `O arquivo tem ${formatarTamanho(arquivo.size)}. O limite é 10 MB.`;
  return '';
}

function mostrarPreview() {
  limparPreview();
  limparErro('midia');
  const arquivo = inputMidia.files[0];
  if (!arquivo) return;

  const erro = validarArquivo(arquivo);
  if (erro) {
    marcarErro('midia', erro);
    inputMidia.value = '';
    return;
  }

  const info = document.createElement('span');
  info.textContent = `${arquivo.name} · ${formatarTamanho(arquivo.size)}`;

  if (arquivo.type.startsWith('image/') && arquivo.type !== 'image/heic') {
    urlPreview = URL.createObjectURL(arquivo);
    const img = document.createElement('img');
    img.src = urlPreview;
    img.alt = 'Pré-visualização da foto selecionada';
    midiaPreview.appendChild(img);
  }
  midiaPreview.appendChild(info);
}

inputMidia.addEventListener('change', mostrarPreview);

['dragenter', 'dragover'].forEach((tipo) => {
  dropzone.addEventListener(tipo, (e) => {
    e.preventDefault();
    dropzone.classList.add('arrastando');
  });
});

['dragleave', 'drop'].forEach((tipo) => {
  dropzone.addEventListener(tipo, (e) => {
    e.preventDefault();
    dropzone.classList.remove('arrastando');
  });
});

dropzone.addEventListener('drop', (e) => {
  const arquivos = e.dataTransfer && e.dataTransfer.files;
  if (!arquivos || !arquivos.length) return;
  const transferencia = new DataTransfer();
  transferencia.items.add(arquivos[0]);
  inputMidia.files = transferencia.files;
  mostrarPreview();
});

// ---------------------------------------------------------------
// Música tema (só toca após clique, regra de autoplay)
// ---------------------------------------------------------------
if (btnAudio && musica) {
  btnAudio.addEventListener('click', () => {
    if (musica.paused) {
      musica
        .play()
        .then(() => { btnAudio.textContent = '🔊'; })
        .catch(() => { /* sem aviso na tela */ });
    } else {
      musica.pause();
      btnAudio.textContent = '🔇';
    }
  });
}

function mostrarStatus(mensagem, tipo) {
  statusEl.textContent = mensagem;
  statusEl.className = `form-status ${tipo}`;
}

function detectarTipoMidia(arquivo) {
  if (!arquivo) return null;
  if (arquivo.type.startsWith('audio/')) return 'audio';
  if (arquivo.type.startsWith('image/')) return 'imagem';
  return null;
}

async function enviarMidiaParaStorage(arquivo) {
  const partes = arquivo.name.split('.');
  const extensao = (partes.length > 1 ? partes.pop() : 'bin').replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'bin';
  const nomeArquivo = `${crypto.randomUUID()}.${extensao}`;

  const { error: erroUpload } = await supabase
    .storage
    .from(BUCKET_MIDIAS)
    .upload(nomeArquivo, arquivo, { cacheControl: '3600', upsert: false });

  if (erroUpload) throw erroUpload;

  const { data } = supabase.storage.from(BUCKET_MIDIAS).getPublicUrl(nomeArquivo);
  return data.publicUrl;
}

// ---------------------------------------------------------------
// Modal "Muito obrigado" + convidar alguém
// ---------------------------------------------------------------
function abrirModal() {
  modalAviso.textContent = '';
  if (typeof modal.showModal === 'function') {
    modal.showModal();
    confete(modal);
  }
}

document.getElementById('btn-fechar-modal').addEventListener('click', () => modal.close());
modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });

document.getElementById('btn-convidar').addEventListener('click', async () => {
  const url = new URL('index.html', window.location.href).href;
  const resultado = await compartilhar({
    titulo: 'Ajude a celebrar essa formatura',
    texto: 'Deixe sua mensagem de parabéns e reconhecimento para celebrar essa conquista! 🎓',
    url,
  });
  if (resultado === 'copiado') modalAviso.textContent = 'Link copiado! Agora é só enviar.';
  else if (resultado === 'erro') modalAviso.textContent = 'Não foi possível compartilhar. Copie o endereço da página.';
});

// ---------------------------------------------------------------
// Dados técnicos do aparelho (nenhum deles pede permissão ao visitante).
// São enviados junto com a homenagem e só o administrador consegue vê-los.
// ---------------------------------------------------------------
async function coletarDadosCliente(arquivo) {
  try {
    const n = navigator;
    const d = {};
    const guardar = (chave, valor) => {
      if (valor !== undefined && valor !== null && valor !== '') d[chave] = valor;
    };

    guardar('idioma', n.language);
    guardar('idiomas', (n.languages || []).join(','));
    guardar('fuso', Intl.DateTimeFormat().resolvedOptions().timeZone);
    guardar('fuso_offset_min', -new Date().getTimezoneOffset());
    guardar('hora_local', new Date().toLocaleString('pt-BR'));
    guardar('tela', `${screen.width}x${screen.height}`);
    guardar('janela', `${window.innerWidth}x${window.innerHeight}`);
    guardar('dpr', window.devicePixelRatio);
    guardar('cores', screen.colorDepth);
    guardar('plataforma', n.platform);
    guardar('nucleos', n.hardwareConcurrency);
    guardar('memoria_gb', n.deviceMemory);
    guardar('toques', n.maxTouchPoints);

    const con = n.connection;
    if (con) {
      guardar('conexao', [con.effectiveType, con.type].filter(Boolean).join('/'));
      guardar('conexao_mbps', con.downlink);
      guardar('economia_dados', !!con.saveData);
    }

    guardar('tema', window.matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro');
    guardar('modo_app', window.matchMedia('(display-mode: standalone)').matches || n.standalone === true);
    guardar('referrer', document.referrer);
    guardar('pagina', window.location.href);

    if (n.userAgentData) {
      guardar('ua_mobile', n.userAgentData.mobile);
      guardar('ua_marcas', (n.userAgentData.brands || []).map((b) => `${b.brand} ${b.version}`).join(', '));
      try {
        const alta = await Promise.race([
          n.userAgentData.getHighEntropyValues(['model', 'platformVersion', 'architecture']),
          new Promise((_, rejeitar) => setTimeout(rejeitar, 800)),
        ]);
        guardar('ua_plataforma', alta.platform || n.userAgentData.platform);
        guardar('ua_modelo', alta.model);
        guardar('ua_versao_plataforma', alta.platformVersion);
        guardar('ua_arquitetura', alta.architecture);
      } catch (e) { /* navegador não informou: segue sem */ }
    }

    if (arquivo) {
      guardar('arquivo_nome', arquivo.name);
      guardar('arquivo_tipo', arquivo.type);
      guardar('arquivo_bytes', arquivo.size);
    }
    return d;
  } catch (e) {
    return {};
  }
}

// ---------------------------------------------------------------
// Envio
// ---------------------------------------------------------------
form.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  mostrarStatus('', '');
  limparTodosErros();

  const nome = DOMPurify.sanitize(document.getElementById('nome').value.trim(), { ALLOWED_TAGS: [] });
  const relacao = DOMPurify.sanitize(obterRelacaoFinal(), { ALLOWED_TAGS: [] });
  const mensagemTexto = editor.textContent.trim();

  // Sanitização rigorosa: só a whitelist de tags, nenhum atributo.
  const mensagemHtml = DOMPurify.sanitize(editor.innerHTML, {
    ALLOWED_TAGS: TAGS_PERMITIDAS,
    ALLOWED_ATTR: [],
  });

  const arquivo = inputMidia.files[0];
  let primeiroInvalido = null;
  const falhar = (campo, texto, elemento) => {
    marcarErro(campo, texto);
    if (!primeiroInvalido) primeiroInvalido = elemento;
  };

  if (!nome) falhar('nome', 'Informe seu nome.', document.getElementById('nome'));

  if (!relacaoSelecionada()) {
    falhar('relacao', 'Escolha sua relação com o homenageado.', form.querySelector('input[name="relacao"]'));
  } else if (!relacao) {
    falhar('relacao-outro', 'Informe qual é a relação.', inputRelacaoOutro);
  }

  if (!mensagemTexto) {
    falhar('mensagem', 'Escreva sua mensagem.', editor);
  } else if (mensagemHtml.length > LIMITE_MENSAGEM) {
    falhar('mensagem', 'A mensagem está muito longa. Reduza o texto.', editor);
  }

  const erroArquivo = validarArquivo(arquivo);
  if (erroArquivo) falhar('midia', erroArquivo, dropzone);

  if (primeiroInvalido) {
    mostrarStatus('Revise os campos destacados.', 'erro');
    primeiroInvalido.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  btnEnviar.disabled = true;
  mostrarStatus('Enviando...', '');

  try {
    let midiaUrl = null;
    const midiaTipo = detectarTipoMidia(arquivo);

    if (arquivo) midiaUrl = await enviarMidiaParaStorage(arquivo);

    const cliente = await coletarDadosCliente(arquivo);

    // Envio completo: homenagem + detalhes técnicos (função enviar_homenagem).
    let { error } = await supabase.rpc('enviar_homenagem', {
      p_nome: nome,
      p_relacao: relacao,
      p_mensagem: mensagemHtml,
      p_midia_url: midiaUrl,
      p_midia_tipo: midiaTipo,
      p_cliente: cliente,
    });

    // Se o SQL novo ainda não foi aplicado no Supabase, usa o envio simples de antes.
    if (error && (error.code === 'PGRST202' || error.code === '42883' || /find the function|schema cache/i.test(error.message || ''))) {
      ({ error } = await supabase.from('dedicatorias').insert({
        nome,
        relacao,
        mensagem: mensagemHtml,
        midia_url: midiaUrl,
        midia_tipo: midiaTipo,
      }));
    }

    if (error) throw error;

    mostrarStatus('', '');
    form.reset();
    editor.innerHTML = '';
    limparPreview();
    atualizarCampoOutro(); // form.reset() não dispara "change"
    atualizarContadorChars();
    carregarContador();
    abrirModal();
  } catch (erro) {
    console.error(erro);
    mostrarStatus('Não foi possível enviar. Verifique a conexão e tente novamente.', 'erro');
  } finally {
    btnEnviar.disabled = false;
  }
});
