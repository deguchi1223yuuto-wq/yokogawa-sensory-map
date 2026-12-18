-- まち歩き調査モード：調査日・チーム・歩いた線・音量合わせ（2026-12-18）
-- 参加者は表を直接読み書きせず、当日コードを確かめる関数（survey_*）だけを通す。係（管理者）は表を直接扱える。
create table if not exists public.survey_days (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  code text not null unique check (code ~ '^[A-Z0-9]{6,12}$'),
  title text not null check (char_length(title) between 1 and 80),
  day date,
  active boolean not null default true,
  area jsonb not null,                 -- 調査範囲 [[lat,lng],...]
  roads jsonb not null default '[]',   -- 範囲内の道を約10mごとに切った区間 [[lat1,lng1,lat2,lng2],...]
  settings jsonb not null default '{}' -- 写真の間隔・速さの上限・ポイントなど（survey-core.js の DEFAULTS を上書き）
);
create table if not exists public.survey_teams (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  day_id uuid not null references public.survey_days(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9]{5,10}$'),
  name text not null check (char_length(name) between 1 and 40),
  color text not null default '#3b82f6' check (color ~ '^#[0-9a-fA-F]{6}$'),
  members int not null default 1 check (members between 0 and 50),
  pieces int[] not null default '{}',  -- 担当する区間の番号（survey_days.roads の何番目か）
  unique (day_id, code)
);
create table if not exists public.survey_tracks (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  day_id uuid not null references public.survey_days(id) on delete cascade,
  team_id uuid references public.survey_teams(id) on delete set null,
  device text not null check (char_length(device) between 4 and 40),
  line jsonb not null                  -- 速さの条件に合う歩いた線 [[lat,lng],...]（約5m単位に丸める）
);
create index if not exists survey_tracks_day_id on public.survey_tracks (day_id, id);
create index if not exists survey_teams_day on public.survey_teams (day_id);
create table if not exists public.survey_calib (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  day_id uuid not null references public.survey_days(id) on delete cascade,
  device text not null check (char_length(device) between 4 and 40),
  model text check (char_length(model) <= 200),
  data jsonb not null
);

alter table public.survey_days enable row level security;
alter table public.survey_teams enable row level security;
alter table public.survey_tracks enable row level security;
alter table public.survey_calib enable row level security;
revoke all on public.survey_days, public.survey_teams, public.survey_tracks, public.survey_calib from anon;
grant select, insert, update, delete on public.survey_days, public.survey_teams to authenticated;
grant select, delete on public.survey_tracks, public.survey_calib to authenticated;

drop policy if exists "admins manage survey days" on public.survey_days;
create policy "admins manage survey days" on public.survey_days for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "admins manage survey teams" on public.survey_teams;
create policy "admins manage survey teams" on public.survey_teams for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "admins read survey tracks" on public.survey_tracks;
create policy "admins read survey tracks" on public.survey_tracks for select to authenticated using ((select public.is_admin()));
drop policy if exists "admins delete survey tracks" on public.survey_tracks;
create policy "admins delete survey tracks" on public.survey_tracks for delete to authenticated using ((select public.is_admin()));
drop policy if exists "admins read survey calib" on public.survey_calib;
create policy "admins read survey calib" on public.survey_calib for select to authenticated using ((select public.is_admin()));
drop policy if exists "admins delete survey calib" on public.survey_calib;
create policy "admins delete survey calib" on public.survey_calib for delete to authenticated using ((select public.is_admin()));

-- 当日コードから調査日を引く（終わった調査日は引けない）
create or replace function public.survey_day_by_code(p_code text) returns public.survey_days
language sql stable security definer set search_path = '' as $$
  select d.* from public.survey_days d where d.code = upper(trim(p_code)) and d.active limit 1
$$;
revoke all on function public.survey_day_by_code(text) from public, anon, authenticated;

-- 参加：調査日の内容とチームの一覧
create or replace function public.survey_join(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d public.survey_days;
begin
  d := public.survey_day_by_code(p_code);
  if d.id is null then raise exception 'code not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', d.id, 'title', d.title, 'day', d.day, 'area', d.area, 'roads', d.roads, 'settings', d.settings,
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'color', t.color, 'members', t.members, 'pieces', t.pieces) order by t.created_at)
      from public.survey_teams t where t.day_id = d.id), '[]'::jsonb));
end $$;

-- チームの様子だけ（30秒ごと）
create or replace function public.survey_teams_of(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d public.survey_days;
begin
  d := public.survey_day_by_code(p_code);
  if d.id is null then raise exception 'code not found' using errcode = 'P0002'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'color', t.color, 'members', t.members, 'pieces', t.pieces) order by t.created_at)
    from public.survey_teams t where t.day_id = d.id), '[]'::jsonb);
end $$;

-- 新しいチームを作る（色は順番に）
create or replace function public.survey_new_team(p_code text, p_name text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d public.survey_days; n int; c text; colors text[] := array['#e4572e','#2e86de','#17a589','#f39c12','#8e44ad','#d35400','#16a085','#c0392b','#2c3e50','#7d3c98','#1e8449','#b7950b'];
  t public.survey_teams; i int;
begin
  d := public.survey_day_by_code(p_code);
  if d.id is null then raise exception 'code not found' using errcode = 'P0002'; end if;
  select count(*) into n from public.survey_teams where day_id = d.id;
  if n >= 40 then raise exception 'too many teams'; end if;
  for i in 1..20 loop
    c := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 6));
    exit when not exists (select 1 from public.survey_teams where day_id = d.id and code = c);
  end loop;
  insert into public.survey_teams (day_id, code, name, color, members)
    values (d.id, c, coalesce(nullif(left(trim(p_name), 40), ''), 'チーム' || (n + 1)), colors[1 + (n % array_length(colors, 1))], 1)
    returning * into t;
  return jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'color', t.color, 'members', t.members, 'pieces', t.pieces);
end $$;

-- チームに入る（チームのコードで）
create or replace function public.survey_enter_team(p_code text, p_team text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d public.survey_days; t public.survey_teams;
begin
  d := public.survey_day_by_code(p_code);
  if d.id is null then raise exception 'code not found' using errcode = 'P0002'; end if;
  update public.survey_teams set members = least(members + 1, 50) where day_id = d.id and code = upper(trim(p_team)) returning * into t;
  if t.id is null then raise exception 'team not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'color', t.color, 'members', t.members, 'pieces', t.pieces);
end $$;

-- 歩いた線を送る（30秒ごと）。位置は約5m単位に丸める
create or replace function public.survey_push(p_code text, p_team uuid, p_device text, p_line jsonb) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare d public.survey_days; new_id bigint; clean jsonb;
begin
  d := public.survey_day_by_code(p_code);
  if d.id is null then raise exception 'code not found' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_line) <> 'array' or jsonb_array_length(p_line) < 2 or jsonb_array_length(p_line) > 2000 then raise exception 'bad line'; end if;
  if p_team is not null and not exists (select 1 from public.survey_teams where id = p_team and day_id = d.id) then raise exception 'bad team'; end if;
  select jsonb_agg(jsonb_build_array(round((round((e->>0)::numeric / 0.00005) * 0.00005), 6), round((round((e->>1)::numeric / 0.00005) * 0.00005), 6)) order by o)
    into clean from jsonb_array_elements(p_line) with ordinality as x(e, o)
    where (e->>0)::numeric between 34.2 and 34.6 and (e->>1)::numeric between 132.2 and 132.7;
  if clean is null or jsonb_array_length(clean) < 2 then return null; end if;
  insert into public.survey_tracks (day_id, team_id, device, line) values (d.id, p_team, left(p_device, 40), clean) returning id into new_id;
  return new_id;
end $$;

-- みんなの歩いた線（前回より後の分）
create or replace function public.survey_progress(p_code text, p_after bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d public.survey_days;
begin
  d := public.survey_day_by_code(p_code);
  if d.id is null then raise exception 'code not found' using errcode = 'P0002'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'team', x.team_id, 'line', x.line) order by x.id)
    from (select id, team_id, line from public.survey_tracks where day_id = d.id and id > coalesce(p_after, 0) order by id limit 3000) x), '[]'::jsonb);
end $$;

-- 音量合わせの結果を送る（機種ごとの補正値）
create or replace function public.survey_save_calib(p_code text, p_device text, p_model text, p_data jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare d public.survey_days;
begin
  d := public.survey_day_by_code(p_code);
  if d.id is null then raise exception 'code not found' using errcode = 'P0002'; end if;
  if octet_length(p_data::text) > 4000 then raise exception 'too big'; end if;
  insert into public.survey_calib (day_id, device, model, data) values (d.id, left(p_device, 40), left(p_model, 200), p_data);
end $$;

-- 送信用の Worker が当日コードを確かめる
create or replace function public.survey_code_ok(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.survey_days where code = upper(trim(p_code)) and active)
$$;

revoke all on function public.survey_join(text), public.survey_teams_of(text), public.survey_new_team(text, text), public.survey_enter_team(text, text),
  public.survey_push(text, uuid, text, jsonb), public.survey_progress(text, bigint), public.survey_save_calib(text, text, text, jsonb), public.survey_code_ok(text) from public;
grant execute on function public.survey_join(text), public.survey_teams_of(text), public.survey_new_team(text, text), public.survey_enter_team(text, text),
  public.survey_push(text, uuid, text, jsonb), public.survey_progress(text, bigint), public.survey_save_calib(text, text, text, jsonb), public.survey_code_ok(text) to anon, authenticated;

-- Worker 用：当日コードから受付中の調査日の id を引く（送り先のフォルダがその日のものか確かめる）
create or replace function public.survey_code_day(p_code text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.survey_days where code = upper(trim(p_code)) and active limit 1
$$;
revoke all on function public.survey_code_day(text) from public;
grant execute on function public.survey_code_day(text) to anon, authenticated;
