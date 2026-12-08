-- ============================================================
-- DETALHES DO ENVIO — IP, local aproximado, navegador, aparelho, idioma...
--
-- SUBSTITUI o adicionar_ip_admin.sql (não precisa rodar aquele).
-- Rode no SQL Editor do Supabase. É idempotente (pode rodar de novo).
--
-- Como funciona:
--  * Os dados ficam numa tabela SEPARADA (envios_detalhes). O visitante (anon)
--    não consegue ler nem escrever nela; só o administrador logado lê.
--  * O formulário passa a chamar a função enviar_homenagem(), que grava a
--    homenagem e, no mesmo passo, o que o servidor enxerga na requisição
--    (IP, navegador, idioma, país/cidade quando a rede informar) mais os
--    dados técnicos que o navegador informa (tela, fuso, aparelho...).
--  * Nada disso pede permissão ao visitante.
--  * Se o form.js novo for publicado ANTES deste SQL, ele cai no envio antigo
--    e continua funcionando (só sem os detalhes).
-- ============================================================

-- 1) Tabela de detalhes (1 linha por homenagem; some junto se a homenagem for excluída)
create table if not exists public.envios_detalhes (
  dedicatoria_id   uuid primary key references public.dedicatorias(id) on delete cascade,
  ip               text,
  user_agent       text,
  idioma_cabecalho text,
  referer          text,
  cabecalhos_geo   jsonb not null default '{}'::jsonb,  -- país/cidade se a rede informar
  geo              jsonb not null default '{}'::jsonb,  -- consulta do IP (preenchida pela Edge Function)
  cliente          jsonb not null default '{}'::jsonb,  -- dados informados pelo navegador
  criado_em        timestamptz not null default now()
);

comment on table public.envios_detalhes is 'Dados técnicos de cada envio. Só o administrador lê.';

alter table public.envios_detalhes enable row level security;

drop policy if exists "admin_le_detalhes" on public.envios_detalhes;
create policy "admin_le_detalhes"
on public.envios_detalhes
for select
to authenticated
using (true);

revoke all on public.envios_detalhes from public, anon, authenticated;
grant select on public.envios_detalhes to authenticated;
grant all on public.envios_detalhes to service_role;

-- 2) Função de envio: grava a homenagem + os detalhes
create or replace function public.enviar_homenagem(
  p_nome       text,
  p_relacao    text,
  p_mensagem   text,
  p_midia_url  text  default null,
  p_midia_tipo text  default null,
  p_cliente    jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id      uuid;
  cab       jsonb;
  v_ip      text;
  v_cliente jsonb := '{}'::jsonb;
  v_geo     jsonb := '{}'::jsonb;
  chave     text;
  val       jsonb;
  -- só estas chaves do navegador são aceitas; todo o resto é descartado
  chaves_ok text[] := array[
    'idioma','idiomas','fuso','fuso_offset_min','hora_local','tela','janela','dpr','cores',
    'plataforma','ua_marcas','ua_mobile','ua_plataforma','ua_versao_plataforma','ua_modelo','ua_arquitetura',
    'nucleos','memoria_gb','toques','conexao','conexao_mbps','economia_dados','tema','modo_app',
    'referrer','pagina','arquivo_nome','arquivo_tipo','arquivo_bytes'
  ];
  geo_ok text[] := array[
    'cf-ipcountry','cf-ipcity','cf-region','cf-region-code','cf-postal-code',
    'cf-timezone','cf-ipcontinent','cf-iplatitude','cf-iplongitude'
  ];
begin
  insert into public.dedicatorias (nome, relacao, mensagem, midia_url, midia_tipo)
  values (p_nome, p_relacao, p_mensagem, p_midia_url, p_midia_tipo)
  returning id into v_id;

  -- Os detalhes nunca podem impedir o envio da homenagem.
  begin
    cab := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);

    v_ip := left(coalesce(
      nullif(trim(cab->>'cf-connecting-ip'), ''),
      nullif(trim(split_part(coalesce(cab->>'x-forwarded-for', ''), ',', 1)), '')
    ), 64);

    if p_cliente is not null and jsonb_typeof(p_cliente) = 'object' then
      foreach chave in array chaves_ok loop
        val := p_cliente -> chave;
        if val is not null and jsonb_typeof(val) in ('string', 'number', 'boolean') then
          v_cliente := v_cliente || jsonb_build_object(
            chave,
            case when jsonb_typeof(val) = 'string' then to_jsonb(left(val #>> '{}', 300)) else val end
          );
        end if;
      end loop;
    end if;

    foreach chave in array geo_ok loop
      if nullif(cab->>chave, '') is not null then
        v_geo := v_geo || jsonb_build_object(chave, left(cab->>chave, 100));
      end if;
    end loop;

    insert into public.envios_detalhes
      (dedicatoria_id, ip, user_agent, idioma_cabecalho, referer, cabecalhos_geo, cliente)
    values (
      v_id,
      v_ip,
      left(cab->>'user-agent', 500),
      left(cab->>'accept-language', 200),
      left(coalesce(cab->>'referer', cab->>'origin'), 300),
      v_geo,
      v_cliente
    );
  exception when others then
    null;
  end;

  return v_id;
end;
$$;

revoke all on function public.enviar_homenagem(text, text, text, text, text, jsonb) from public;
grant execute on function public.enviar_homenagem(text, text, text, text, text, jsonb) to anon, authenticated;
