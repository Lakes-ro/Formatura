// efeitos.js
// Módulo de efeitos visuais: contador animado, frase digitada,
// revelar ao rolar, confete e compartilhar. Respeita "reduzir animações".

const reduzMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------
// Contador animado (do valor atual até o novo)
// ---------------------------------------------------------------
export function animarContador(el, alvo, duracao = 1100) {
  if (!el) return;
  const inicio = Number(el.dataset.valor);
  const de = Number.isFinite(inicio) ? inicio : 0;
  el.dataset.valor = String(alvo);

  if (el._raf) cancelAnimationFrame(el._raf);
  if (reduzMovimento() || de === alvo) {
    el.textContent = alvo;
    return;
  }

  const t0 = performance.now();
  const passo = (agora) => {
    const p = Math.min((agora - t0) / duracao, 1);
    const suave = 1 - Math.pow(1 - p, 3); // ease-out
    el.textContent = Math.round(de + (alvo - de) * suave);
    if (p < 1) el._raf = requestAnimationFrame(passo);
  };
  el._raf = requestAnimationFrame(passo);
}

// ---------------------------------------------------------------
// Frase digitada (alterna entre várias frases)
// ---------------------------------------------------------------
export function digitarFrase(el, frases, { velocidade = 55, apagar = 28, pausa = 2200 } = {}) {
  if (!el || !frases.length) return;
  if (reduzMovimento()) {
    el.textContent = frases[0];
    return;
  }

  let f = 0;
  let c = 0;
  let apagando = false;

  const tick = () => {
    const frase = frases[f];
    if (!apagando) {
      c += 1;
      el.textContent = frase.slice(0, c);
      if (c === frase.length) {
        apagando = true;
        return setTimeout(tick, pausa);
      }
      return setTimeout(tick, velocidade);
    }
    c -= 1;
    el.textContent = frase.slice(0, c);
    if (c === 0) {
      apagando = false;
      f = (f + 1) % frases.length;
      return setTimeout(tick, 400);
    }
    return setTimeout(tick, apagar);
  };
  tick();
}

// ---------------------------------------------------------------
// Revelar elementos ao rolar a página
// ---------------------------------------------------------------
export function revelarAoRolar(seletor) {
  const alvos = document.querySelectorAll(seletor);
  if (!alvos.length || !('IntersectionObserver' in window) || reduzMovimento()) return;

  const obs = new IntersectionObserver((entradas) => {
    entradas.forEach((e) => {
      if (e.isIntersecting) {
        e.target.classList.add('visivel');
        obs.unobserve(e.target);
      }
    });
  }, { threshold: 0.12 });

  alvos.forEach((el) => {
    el.classList.add('reveal');
    obs.observe(el);
  });
}

// ---------------------------------------------------------------
// Confete (canvas temporário). "alvo" deve ser o <dialog> quando
// disparado com um modal aberto (a camada superior fica acima de tudo).
// ---------------------------------------------------------------
export function confete(alvo = document.body) {
  if (reduzMovimento()) return;

  const canvas = document.createElement('canvas');
  canvas.className = 'canvas-confete';
  canvas.setAttribute('aria-hidden', 'true');
  alvo.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const largura = window.innerWidth;
  const altura = window.innerHeight;
  canvas.width = largura * dpr;
  canvas.height = altura * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cores = ['#e8c874', '#c9a227', '#5a8ae2', '#eef2f8', '#1f3660'];
  const pecas = Array.from({ length: 140 }, () => ({
    x: largura / 2 + (Math.random() - 0.5) * 120,
    y: altura * 0.35,
    vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 11 - 3,
    g: 0.28 + Math.random() * 0.1,
    t: Math.random() * Math.PI * 2,
    vt: (Math.random() - 0.5) * 0.3,
    w: 6 + Math.random() * 6,
    h: 3 + Math.random() * 4,
    cor: cores[Math.floor(Math.random() * cores.length)],
  }));

  const t0 = performance.now();
  const DURACAO = 3600;

  const quadro = (agora) => {
    const decorrido = agora - t0;
    ctx.clearRect(0, 0, largura, altura);
    const alfa = decorrido > DURACAO - 800 ? Math.max(0, (DURACAO - decorrido) / 800) : 1;
    ctx.globalAlpha = alfa;

    pecas.forEach((p) => {
      p.vy += p.g;
      p.vx *= 0.992;
      p.x += p.vx;
      p.y += p.vy;
      p.t += p.vt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.t);
      ctx.fillStyle = p.cor;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });

    if (decorrido < DURACAO) requestAnimationFrame(quadro);
    else canvas.remove();
  };
  requestAnimationFrame(quadro);
}

// ---------------------------------------------------------------
// Compartilhar: Web Share quando disponível; senão copia o link.
// Retorna 'compartilhado' | 'copiado' | 'cancelado' | 'erro'
// ---------------------------------------------------------------
export async function compartilhar({ titulo, texto, url }) {
  if (navigator.share) {
    try {
      await navigator.share({ title: titulo, text: texto, url });
      return 'compartilhado';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelado';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copiado';
  } catch (e) {
    return 'erro';
  }
}
