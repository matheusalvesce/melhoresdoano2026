-- =====================================================================
-- MELHORES DO ANO CARLO ACUTIS 2026 — esquema do banco (Supabase / PostgreSQL)
-- Cole este arquivo inteiro em: Supabase > SQL Editor > New query > Run
-- Pode ser executado mais de uma vez sem quebrar.
-- =====================================================================

create extension if not exists pg_trgm;
create extension if not exists fuzzystrmatch;

-- Normaliza texto: minúsculas, sem acento, só letras/números/espaço simples
create or replace function public.norm_text(t text) returns text
language sql immutable as $$
  select trim(regexp_replace(lower(translate(coalesce(t, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')),
    '[^a-z0-9]+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------------
-- TABELAS
-- ---------------------------------------------------------------------

-- Participantes: o id é o id da sessão anônima do Supabase Auth (auth.uid())
create table if not exists public.participants (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  cover_url text,
  cover_path text,
  type text not null check (type in ('list', 'free', 'gallery')),
  stage text not null default 'waiting' check (stage in (
    'waiting', 'nominating', 'nominations_closed', 'voting',
    'voting_closed', 'awaiting_reveal', 'revealed')),
  position int not null default 0,
  allow_participant_options boolean not null default false,
  allow_photos boolean not null default false,
  show_vote_count boolean not null default true,
  created_at timestamptz not null default now()
);

-- Alternativas / indicações / fotos
create table if not exists public.options (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete cascade,
  label text,
  image_url text,
  image_path text,
  author_id uuid references public.participants(id) on delete set null,
  author_name text,
  norm text,
  status text not null default 'approved' check (status in ('approved', 'pending', 'rejected', 'merged')),
  merged_into uuid references public.options(id) on delete set null,
  created_at timestamptz not null default now(),
  check (label is not null or image_path is not null)
);
create index if not exists options_category_idx on public.options(category_id);
create index if not exists options_norm_trgm on public.options using gin (norm gin_trgm_ops);

-- Votos: um por participante por categoria (garantido pelo banco)
create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete cascade,
  option_id uuid not null references public.options(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint one_vote_per_category unique (category_id, participant_id)
);
create index if not exists votes_option_idx on public.votes(option_id);

-- Resultados apurados (privado: só o servidor lê/escreve)
create table if not exists public.results (
  category_id uuid primary key references public.categories(id) on delete cascade,
  tally jsonb not null default '[]'::jsonb,
  total_votes int not null default 0,
  is_tie boolean not null default false,
  tied_option_ids uuid[] not null default '{}',
  winner_option_id uuid references public.options(id) on delete set null,
  decided_manually boolean not null default false,
  computed_at timestamptz not null default now()
);

-- Estado da cerimônia (linha única, lida pelo telão em tempo real)
create table if not exists public.ceremony (
  id int primary key default 1 check (id = 1),
  status text not null default 'idle' check (status in ('idle', 'running', 'ended')),
  scene text not null default 'opening' check (scene in ('opening', 'category', 'suspense', 'reveal', 'ended')),
  category_id uuid references public.categories(id) on delete set null,
  reveal jsonb,
  nonce int not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.ceremony (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- TRIGGERS (regras que o banco impõe, mesmo que alguém burle o frontend)
-- ---------------------------------------------------------------------

-- Indicações: só com a fase aberta, valida permissões, detecta duplicadas/parecidas
create or replace function public.options_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cat public.categories%rowtype;
  pname text;
  n_mine int;
begin
  new.norm := public.norm_text(new.label);

  -- chamadas do servidor (service_role) não passam pelas regras de participante
  if auth.uid() is null then
    return new;
  end if;

  select * into cat from public.categories where id = new.category_id;
  if not found then raise exception 'Categoria inexistente'; end if;
  if cat.stage <> 'nominating' then
    raise exception 'As indicações desta categoria não estão abertas';
  end if;

  select name into pname from public.participants where id = auth.uid();
  if pname is null then raise exception 'Participante não encontrado'; end if;

  new.author_id := auth.uid();
  new.author_name := pname;
  new.merged_into := null;

  select count(*) into n_mine from public.options
    where category_id = new.category_id and author_id = auth.uid() and status <> 'rejected';

  if cat.type = 'gallery' then
    if not cat.allow_photos then raise exception 'O envio de fotos está bloqueado nesta categoria'; end if;
    if n_mine >= 5 then raise exception 'Limite de 5 fotos por pessoa nesta categoria'; end if;
    if new.image_path is null or new.image_path not like (auth.uid()::text || '/%') then
      raise exception 'Foto inválida';
    end if;
    if new.image_url is null
       or new.image_url not like 'https://%'
       or position(('/storage/v1/object/public/photos/' || new.image_path) in new.image_url) = 0 then
      raise exception 'Endereço de foto inválido';
    end if;
    new.label := left(nullif(trim(coalesce(new.label, '')), ''), 80);
    new.norm := null;
    new.status := 'approved';
  else
    if cat.type = 'list' and not cat.allow_participant_options then
      raise exception 'Esta categoria não aceita novas indicações dos participantes';
    end if;
    if n_mine >= 10 then raise exception 'Limite de 10 indicações por pessoa nesta categoria'; end if;
    new.label := left(trim(coalesce(new.label, '')), 80);
    new.norm := public.norm_text(new.label);
    if new.norm = '' then raise exception 'Indicação inválida'; end if;
    new.image_url := null;
    new.image_path := null;

    if exists (select 1 from public.options o
               where o.category_id = new.category_id
                 and o.status in ('approved', 'pending') and o.norm = new.norm) then
      raise exception 'DUPLICADA: essa indicação já existe';
    end if;

    if exists (select 1 from public.options o
               where o.category_id = new.category_id
                 and o.status in ('approved', 'pending') and o.norm is not null
                 and (
                   similarity(o.norm, new.norm) >= 0.5
                   or (length(new.norm) >= 4 and levenshtein(o.norm, new.norm)
                        <= (case when length(new.norm) >= 8 then 2 else 1 end))
                   or (length(least(o.norm, new.norm)) >= 3
                        and ((' ' || o.norm || ' ') like ('% ' || new.norm || ' %')
                          or (' ' || new.norm || ' ') like ('% ' || o.norm || ' %')))
                 )) then
      new.status := 'pending';   -- parecida com outra: o admin decide (aprovar/unir/rejeitar)
    else
      new.status := 'approved';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_options_before_insert on public.options;
create trigger trg_options_before_insert before insert on public.options
  for each row execute function public.options_before_insert();

-- Votos: só com votação aberta, opção válida da categoria, participante = sessão atual
create or replace function public.votes_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  if auth.uid() is null then raise exception 'Não autorizado'; end if;
  new.participant_id := auth.uid();
  select stage into st from public.categories where id = new.category_id;
  if st is distinct from 'voting' then raise exception 'A votação desta categoria não está aberta'; end if;
  if not exists (select 1 from public.options
                 where id = new.option_id and category_id = new.category_id and status = 'approved') then
    raise exception 'Opção inválida';
  end if;
  return new;
end $$;

drop trigger if exists trg_votes_before_insert on public.votes;
create trigger trg_votes_before_insert before insert on public.votes
  for each row execute function public.votes_before_insert();

-- ---------------------------------------------------------------------
-- ROW LEVEL SECURITY
-- Participantes (role authenticated, sessão anônima) e telão (role anon)
-- só conseguem o mínimo. Todo o resto passa pela API /api/admin (service_role).
-- ---------------------------------------------------------------------
alter table public.participants enable row level security;
alter table public.categories   enable row level security;
alter table public.options      enable row level security;
alter table public.votes        enable row level security;
alter table public.results      enable row level security;
alter table public.ceremony     enable row level security;

drop policy if exists participants_insert_self on public.participants;
drop policy if exists participants_update_self on public.participants;
drop policy if exists participants_select_self on public.participants;
create policy participants_insert_self on public.participants for insert to authenticated
  with check (id = auth.uid());
create policy participants_update_self on public.participants for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy participants_select_self on public.participants for select to authenticated
  using (id = auth.uid());

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories for select to anon, authenticated using (true);

drop policy if exists options_read on public.options;
drop policy if exists options_insert_own on public.options;
drop policy if exists options_delete_own on public.options;
create policy options_read on public.options for select to anon, authenticated
  using (status in ('approved', 'pending'));
create policy options_insert_own on public.options for insert to authenticated
  with check (author_id = auth.uid());
create policy options_delete_own on public.options for delete to authenticated
  using (author_id = auth.uid()
         and exists (select 1 from public.categories c where c.id = category_id and c.stage = 'nominating'));

-- Votos: cada um só enxerga o PRÓPRIO voto. Ninguém altera nem apaga.
drop policy if exists votes_insert_own on public.votes;
drop policy if exists votes_select_own on public.votes;
create policy votes_insert_own on public.votes for insert to authenticated
  with check (participant_id = auth.uid());
create policy votes_select_own on public.votes for select to authenticated
  using (participant_id = auth.uid());

drop policy if exists ceremony_read on public.ceremony;
create policy ceremony_read on public.ceremony for select to anon, authenticated using (true);

-- results: RLS ligado e SEM políticas => invisível para o público.

revoke all on public.results from anon, authenticated;
revoke insert, update, delete on public.categories from anon, authenticated;
revoke insert, update, delete on public.ceremony from anon, authenticated;
revoke update, delete on public.votes from anon, authenticated;
revoke update on public.options from anon, authenticated;
revoke all on public.participants from anon;

-- ---------------------------------------------------------------------
-- STORAGE (fotos). Leitura pública; upload só dentro da pasta do próprio participante.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = true, file_size_limit = 10485760,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

drop policy if exists photos_upload_own_folder on storage.objects;
create policy photos_upload_own_folder on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------
-- REALTIME
-- ---------------------------------------------------------------------
do $$
begin
  begin alter publication supabase_realtime add table public.categories; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.options;    exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.ceremony;   exception when duplicate_object then null; end;
end $$;
