// notificar-dedicatoria  (cole este arquivo como index.ts da função)
// Chamada pelo gatilho do banco (pg_net) a cada nova homenagem.
// Autenticação própria: cabeçalho x-webhook-secret (verify_jwt desligado,
// pois o banco não envia JWT).
//
// O que faz a cada homenagem:
//  1) lê a homenagem e os detalhes do envio (IP, navegador, aparelho, idioma...);
//  2) consulta a localização aproximada do IP (ipwho.is) e guarda em envios_detalhes.geo;
//  3) manda Web Push (com vibração e som padrão do aparelho) a todos os aparelhos do admin;
//  4) se existirem telegram_token e telegram_chat_id em config_privada, manda
//     também uma mensagem completa no Telegram (som garantido, sem permissão de navegador).
//
// Funciona mesmo que a tabela envios_detalhes ainda não exista (envia só o básico).
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const URL_PAINEL = 'https://lakes-ro.github.io/Formatura/admin.html';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

// deno-lint-ignore no-explicit-any
type Linha = Record<string, any>;

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function limitar(valor: unknown, max: number) {
  const texto = String(valor ?? '').replace(/\s+/g, ' ').trim();
  return texto.length > max ? texto.slice(0, max - 1) + '…' : texto;
}

function esc(valor: unknown) {
  return String(valor ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Mensagem (HTML sanitizado) -> texto puro com quebras de linha
function textoPuro(html: unknown) {
  return String(html ?? '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resumirNavegador(ua: string) {
  const u = ua || '';
  const num = (re: RegExp) => u.match(re)?.[1] ?? '';
  let navegador = 'Navegador desconhecido';
  if (/Edg(?:e|A|iOS)?\//.test(u)) navegador = `Edge ${num(/Edg(?:e|A|iOS)?\/(\d+)/)}`;
  else if (/OPR\//.test(u)) navegador = `Opera ${num(/OPR\/(\d+)/)}`;
  else if (/SamsungBrowser\//.test(u)) navegador = `Samsung Internet ${num(/SamsungBrowser\/(\d+)/)}`;
  else if (/(?:Firefox|FxiOS)\//.test(u)) navegador = `Firefox ${num(/(?:Firefox|FxiOS)\/(\d+)/)}`;
  else if (/(?:Chrome|CriOS)\//.test(u)) navegador = `Chrome ${num(/(?:Chrome|CriOS)\/(\d+)/)}`;
  else if (/Safari\//.test(u) && /Version\//.test(u)) navegador = `Safari ${num(/Version\/(\d+)/)}`;

  let so = '';
  if (/Windows NT/.test(u)) so = 'Windows';
  else if (/Android/.test(u)) so = `Android ${num(/Android ([\d.]+)/)}`;
  else if (/(iPhone|iPad|iPod)/.test(u)) so = `iOS ${num(/OS ([\d_]+)/).replace(/_/g, '.')}`;
  else if (/Mac OS X/.test(u)) so = 'macOS';
  else if (/CrOS/.test(u)) so = 'ChromeOS';
  else if (/Linux/.test(u)) so = 'Linux';

  return { navegador: navegador.trim(), so: so.trim() };
}

async function consultarGeo(ip: string) {
  if (!ip || /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|fe80)/i.test(ip)) return null;
  try {
    const r = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: AbortSignal.timeout(2000),
    });
    const g = await r.json();
    if (!g || g.success === false) return null;
    return {
      pais: g.country ?? null,
      codigo_pais: g.country_code ?? null,
      regiao: g.region ?? null,
      cidade: g.city ?? null,
      latitude: g.latitude ?? null,
      longitude: g.longitude ?? null,
      provedor: g.connection?.isp ?? null,
      organizacao: g.connection?.org ?? null,
      asn: g.connection?.asn ?? null,
      fuso: g.timezone?.id ?? null,
      tipo_ip: g.type ?? null,
    };
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ erro: 'método não permitido' }, 405);

  const { data: linhas, error: erroConfig } = await supabase
    .from('config_privada')
    .select('chave, valor');

  if (erroConfig || !linhas) {
    console.error('config_privada', erroConfig);
    return json({ erro: 'configuração indisponível' }, 500);
  }

  const cfg: Linha = Object.fromEntries(linhas.map((l) => [l.chave, l.valor]));

  if (!cfg.webhook_secret || req.headers.get('x-webhook-secret') !== cfg.webhook_secret) {
    return json({ erro: 'não autorizado' }, 401);
  }

  let corpo: { id?: string; nome?: string; relacao?: string };
  try {
    corpo = await req.json();
  } catch {
    return json({ erro: 'json inválido' }, 400);
  }

  const id = limitar(corpo.id, 40);

  // ---- 1) dados completos da homenagem e do envio ----
  let ded: Linha | null = null;
  let det: Linha | null = null;
  if (id) {
    ded = (await supabase.from('dedicatorias').select('*').eq('id', id).maybeSingle()).data;
    det = (await supabase.from('envios_detalhes').select('*').eq('dedicatoria_id', id).maybeSingle()).data;
    if (!det) {
      // o envio acabou de ser gravado: dá uma segunda chance antes de desistir
      await new Promise((r) => setTimeout(r, 700));
      det = (await supabase.from('envios_detalhes').select('*').eq('dedicatoria_id', id).maybeSingle()).data;
    }
  }

  const nome = limitar(ded?.nome ?? corpo.nome, 60) || 'Alguém';
  const relacao = limitar(ded?.relacao ?? corpo.relacao, 40);
  const cliente: Linha = det?.cliente ?? {};

  // ---- 2) local aproximado pelo IP ----
  let geo: Linha = det?.geo ?? {};
  if (det?.ip && Object.keys(geo).length === 0) {
    const g = await consultarGeo(det.ip);
    if (g) {
      geo = g;
      await supabase.from('envios_detalhes').update({ geo }).eq('dedicatoria_id', id);
    }
  }
  const cab: Linha = det?.cabecalhos_geo ?? {};
  const cidade = geo.cidade || cab['cf-ipcity'] || '';
  const regiao = geo.regiao || cab['cf-region'] || '';
  const pais = geo.pais || cab['cf-ipcountry'] || '';
  const local = [cidade, regiao, pais].filter(Boolean).join(', ');
  const provedor = geo.provedor || geo.organizacao || '';

  const { navegador, so } = resumirNavegador(det?.user_agent ?? '');
  const modelo = cliente.ua_modelo || '';
  const aparelho = [navegador, so, modelo].filter(Boolean).join(' · ');

  const temMidia = ded?.midia_url && ded?.midia_tipo;
  const rotuloMidia = ded?.midia_tipo === 'imagem' ? 'foto' : ded?.midia_tipo === 'audio' ? 'áudio' : '';
  const previa = limitar(textoPuro(ded?.mensagem), 140);

  // ---- 3) Web Push (som padrão do aparelho + vibração) ----
  const linhasPush = [
    relacao ? `${nome} (${relacao}) deixou uma homenagem.` : `${nome} deixou uma homenagem.`,
    temMidia ? `Com ${rotuloMidia}.` : '',
    local ? `📍 ${local}` : '',
    aparelho ? `📱 ${aparelho}` : '',
    previa ? `“${previa}”` : '',
  ].filter(Boolean);

  const payload = JSON.stringify({
    titulo: 'Nova homenagem recebida 🎓',
    corpo: linhasPush.join('\n'),
    url: 'admin.html',
    tag: `dedicatoria-${id}`,
    image: ded?.midia_tipo === 'imagem' ? ded.midia_url : undefined,
  });

  let enviadas = 0;
  let total = 0;
  const mortas: string[] = [];

  try {
    webpush.setVapidDetails(cfg.vapid_subject, cfg.vapid_public, cfg.vapid_private);

    const { data: assinaturas, error: erroSubs } = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth');
    if (erroSubs) console.error('push_subscriptions', erroSubs);
    total = assinaturas?.length ?? 0;

    await Promise.all(
      (assinaturas ?? []).map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
            { TTL: 86400, urgency: 'high' },
          );
          enviadas++;
        } catch (erro) {
          const codigo = (erro as { statusCode?: number })?.statusCode;
          if (codigo === 404 || codigo === 410) {
            mortas.push(s.endpoint); // aparelho desinstalou/revogou: limpa
          } else {
            console.error('falha no envio push', codigo, (erro as Error)?.message);
          }
        }
      }),
    );

    if (mortas.length > 0) {
      await supabase.from('push_subscriptions').delete().in('endpoint', mortas);
    }
  } catch (erro) {
    console.error('push indisponível', (erro as Error)?.message);
  }

  // ---- 4) Telegram (opcional): mensagem completa, com som ----
  let telegram = 'desligado';
  if (cfg.telegram_token && cfg.telegram_chat_id) {
    const quando = new Date(ded?.criado_em ?? Date.now()).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
    });
    const blocos: string[] = [
      `🎓 <b>Nova homenagem</b>`,
      `👤 <b>${esc(nome)}</b>${relacao ? ` (${esc(relacao)})` : ''}`,
      `🕒 ${esc(quando)}`,
    ];
    const msgCompleta = limitar(textoPuro(ded?.mensagem), 700);
    if (msgCompleta) blocos.push(`💬 ${esc(msgCompleta)}`);
    if (temMidia) blocos.push(`📎 ${esc(rotuloMidia)}: ${esc(ded?.midia_url)}`);

    const origem: string[] = [];
    if (det?.ip) origem.push(`🌐 IP: ${esc(det.ip)}`);
    if (local) origem.push(`📍 ${esc(local)} (aproximado)`);
    if (provedor) origem.push(`🏢 ${esc(provedor)}${geo.asn ? ` (AS${esc(geo.asn)})` : ''}`);
    if (origem.length) blocos.push(origem.join('\n'));

    const disp: string[] = [];
    if (aparelho) disp.push(`📱 ${esc(aparelho)}`);
    if (cliente.tela) disp.push(`🖥 Tela ${esc(cliente.tela)}${cliente.dpr ? ` @${esc(cliente.dpr)}x` : ''}`);
    const idioma = cliente.idioma || det?.idioma_cabecalho;
    if (idioma) disp.push(`🗣 ${esc(limitar(idioma, 40))}`);
    if (cliente.fuso) disp.push(`⏱ Fuso do aparelho: ${esc(cliente.fuso)}`);
    if (cliente.conexao) disp.push(`📶 ${esc(cliente.conexao)}`);
    if (disp.length) blocos.push(disp.join('\n'));

    if (cliente.referrer) blocos.push(`🔗 Veio de: ${esc(limitar(cliente.referrer, 200))}`);
    blocos.push(`🔎 <a href="${URL_PAINEL}">Abrir o painel</a>`);

    try {
      const r = await fetch(`https://api.telegram.org/bot${cfg.telegram_token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: cfg.telegram_chat_id,
          text: blocos.join('\n\n').slice(0, 4000),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          disable_notification: false,
        }),
        signal: AbortSignal.timeout(3500),
      });
      telegram = r.ok ? 'enviado' : `falhou (${r.status})`;
      if (!r.ok) console.error('telegram', r.status);
    } catch (erro) {
      telegram = 'falhou';
      console.error('telegram', (erro as Error)?.message);
    }
  }

  return json({ enviadas, removidas: mortas.length, total, telegram });
});
