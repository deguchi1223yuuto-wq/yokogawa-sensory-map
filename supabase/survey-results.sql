-- まち歩き調査のあと処理の結果（2026-12-18）
-- survey_sound：道の区間（約10m）×時間ごとの音の大きさ。だれでも読める（まとめた数字だけで、録音や声は入らない）
-- survey_surface：写真で確かめた路面・歩く場所・点字ブロック・段差・せまさ。確かめ終わったもの（checked）だけだれでも読める
-- 書き込みは係（管理者）だけ。調査日を消しても結果は残る（day_id が空になる）
create table if not exists public.survey_sound (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  day_id uuid references public.survey_days(id) on delete set null,
  piece int not null check (piece >= 0),
  hour smallint not null check (hour between 0 and 23),   -- 日本時間の何時台か
  lat1 double precision not null, lng1 double precision not null, lat2 double precision not null, lng2 double precision not null,
  seconds int not null check (seconds > 0),              -- 測った秒数
  devices smallint not null default 1,
  laeq real, l10 real, l50 real, l90 real, lmax real,    -- dB（A特性の目安）。話し声らしい秒は外した値
  peaks smallint not null default 0,                     -- 突然の大きな音の回数
  voice_frac real,                                       -- 話し声として外した割合
  quiet_seconds int not null default 0, quiet_laeq real, -- 「20秒静かに」で声が入らなかった時間とその値
  calibrated boolean not null default false,             -- 音合わせをした端末だけの値か
  sample boolean not null default false,                 -- 見本データ
  unique (day_id, piece, hour)
);
create index if not exists survey_sound_lat on public.survey_sound (lat1, lng1);

create table if not exists public.survey_surface (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  day_id uuid references public.survey_days(id) on delete set null,
  piece int not null check (piece >= 0),
  lat1 double precision not null, lng1 double precision not null, lat2 double precision not null, lng2 double precision not null,
  surface text check (surface in ('paved', 'rough', 'unpaved')),        -- 舗装 / でこぼこ（タイル・石畳など）/ 舗装なし
  walkway text check (walkway in ('walk', 'sidewalk', 'shared')),       -- 歩行者の道 / 歩道あり / 車と同じ道
  tactile boolean not null default false,  -- 点字ブロックがある
  step boolean not null default false,     -- 段差がある
  narrow boolean not null default false,   -- せまい・物が置かれている
  status text not null default 'checked' check (status in ('checked', 'review')), -- review：写真ではわからず、現地で確かめる
  photo text check (char_length(photo) <= 300), -- ドライブの中の写真の場所（公開しない）
  note text check (char_length(note) <= 300),
  sample boolean not null default false,
  unique (day_id, piece)
);
create index if not exists survey_surface_lat on public.survey_surface (lat1, lng1);

alter table public.survey_sound enable row level security;
alter table public.survey_surface enable row level security;
revoke all on public.survey_sound, public.survey_surface from anon, authenticated;
grant select on public.survey_sound to anon, authenticated;
grant select (id, day_id, piece, lat1, lng1, lat2, lng2, surface, walkway, tactile, step, narrow, status, sample, updated_at) on public.survey_surface to anon;
grant select, insert, update, delete on public.survey_surface to authenticated;
grant insert, update, delete on public.survey_sound to authenticated;

drop policy if exists "anyone reads survey sound" on public.survey_sound;
create policy "anyone reads survey sound" on public.survey_sound for select to anon, authenticated using (true);
drop policy if exists "admins write survey sound" on public.survey_sound;
create policy "admins write survey sound" on public.survey_sound for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "admins update survey sound" on public.survey_sound;
create policy "admins update survey sound" on public.survey_sound for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "admins delete survey sound" on public.survey_sound;
create policy "admins delete survey sound" on public.survey_sound for delete to authenticated using ((select public.is_admin()));

drop policy if exists "anyone reads checked surface" on public.survey_surface;
create policy "anyone reads checked surface" on public.survey_surface for select to anon, authenticated using (status = 'checked');
-- 管理者はすべて読める（anon は is_admin() を呼べないので、別の決まりにする）
drop policy if exists "admins read all surface" on public.survey_surface;
create policy "admins read all surface" on public.survey_surface for select to authenticated using ((select public.is_admin()));
drop policy if exists "admins write survey surface" on public.survey_surface;
create policy "admins write survey surface" on public.survey_surface for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "admins update survey surface" on public.survey_surface;
create policy "admins update survey surface" on public.survey_surface for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "admins delete survey surface" on public.survey_surface;
create policy "admins delete survey surface" on public.survey_surface for delete to authenticated using ((select public.is_admin()));
