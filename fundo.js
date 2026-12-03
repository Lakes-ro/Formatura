// fundo.js
// Letras caindo no fundo (canvas) + botão ⏸/▶ que pausa todas as animações.
// Script comum (não-módulo), carregado com defer. A preferência de pausa
// fica salva no aparelho. Com "reduzir animações" no sistema (modo calmo),
// as letras continuam andando, só mais lentas.

(function () {
  const CHAVE = 'formatura-pausa';
  const html = document.documentElement;
  const calmo = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let pausado = false;
  try { pausado = localStorage.getItem(CHAVE) === '1'; } catch (e) { /* ignora */ }

  const canvas = document.createElement('canvas');
  canvas.className = 'fundo-letras';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');

  const LETRAS = 'FORMATURA2026SUCESSOCONQUISTAPARABENS'.split('');
  const TAM = 16;
  const ESPACO = TAM * 2.4;
  const RASTRO = 9;
  const VEL_BASE = calmo ? 0.35 : 1;

  let largura = 0;
  let altura = 0;
  let colunas = [];

  function ajustar() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    largura = window.innerWidth;
    altura = window.innerHeight;
    canvas.width = largura * dpr;
    canvas.height = altura * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `600 ${TAM}px "Playfair Display", Georgia, serif`;
    ctx.textAlign = 'center';

    const n = Math.floor(largura / ESPACO);
    colunas = Array.from({ length: n }, (_, i) => ({
      x: i * ESPACO + ESPACO / 2,
      y: Math.random() * altura,
      v: (0.5 + Math.random() * 0.9) * VEL_BASE,
    }));
    desenhar();
  }

  function desenhar() {
    ctx.clearRect(0, 0, largura, altura);
    colunas.forEach((col, i) => {
      for (let k = 0; k < RASTRO; k++) {
        const y = col.y - k * TAM;
        if (y < -TAM || y > altura + TAM) continue;
        const linha = Math.floor(y / TAM);
        const letra = LETRAS[Math.abs(i * 7 + linha * 13) % LETRAS.length];
        const alfa = k === 0 ? 0.95 : 0.55 * (1 - k / RASTRO);
        ctx.fillStyle = k === 0 ? `rgba(232, 200, 116, ${alfa})` : `rgba(201, 162, 39, ${alfa})`;
        ctx.fillText(letra, col.x, y);
      }
    });
  }

  let ultimo = 0;
  function quadro(agora) {
    requestAnimationFrame(quadro);
    if (pausado || document.hidden) return;
    if (agora - ultimo < 33) return; // ~30 quadros por segundo
    ultimo = agora;

    colunas.forEach((col) => {
      col.y += col.v;
      if (col.y - RASTRO * TAM > altura) {
        col.y = -Math.random() * altura * 0.4;
        col.v = (0.5 + Math.random() * 0.9) * VEL_BASE;
      }
    });
    desenhar();
  }

  // Botão de pausa
  const botao = document.createElement('button');
  botao.type = 'button';
  botao.className = 'btn-audio btn-pausa';

  function aplicarPausa() {
    html.classList.toggle('pausado', pausado);
    botao.textContent = pausado ? '▶' : '⏸';
    botao.setAttribute('aria-label', pausado ? 'Retomar animações' : 'Pausar animações');
    botao.title = pausado ? 'Retomar animações' : 'Pausar animações';
  }

  botao.addEventListener('click', () => {
    pausado = !pausado;
    try { localStorage.setItem(CHAVE, pausado ? '1' : '0'); } catch (e) { /* ignora */ }
    aplicarPausa();
  });

  document.body.appendChild(botao);
  aplicarPausa();

  let timerAjuste = null;
  window.addEventListener('resize', () => {
    clearTimeout(timerAjuste);
    timerAjuste = setTimeout(ajustar, 200);
  });

  ajustar();
  requestAnimationFrame(quadro);
})();
