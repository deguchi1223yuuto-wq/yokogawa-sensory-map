-- 横川 感覚マップ：投稿テーブルと録音の保存場所
-- Supabase の SQL Editor に貼って Run してください（1回だけ）

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  place text,
  recorded_at timestamptz not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0=日曜
  hour smallint not null check (hour between 0 and 23),
  avg_dbfs real not null,
  max_dbfs real not null,
  db_offset real,
  est_avg_db real,
  crowd smallint check (crowd between 1 and 3),
  light smallint check (light between 1 and 3),
  smell smallint check (smell between 1 and 3),
  feel smallint check (feel between 1 and 3),
  device text,
  audio_path text,
  status text not null default 'pending' check (status in ('pending','approved','rejected'))
);

alter table public.submissions enable row level security;

-- 新しいプロジェクトでは自動で権限が付かないことがあるので明示する
grant insert, select on public.submissions to anon, authenticated;

-- 誰でも投稿できる。ただし必ず「承認待ち」で入る
drop policy if exists "anyone can submit" on public.submissions;
create policy "anyone can submit" on public.submissions
  for insert to anon, authenticated
  with check (status = 'pending');

-- 誰でも見られるのは承認済みだけ
drop policy if exists "anyone can read approved" on public.submissions;
create policy "anyone can read approved" on public.submissions
  for select to anon, authenticated
  using (status = 'approved');

-- 録音の保存場所（承認画面ができるまでの仮設定）
insert into storage.buckets (id, name, public)
values ('recordings', 'recordings', true)
on conflict (id) do nothing;

drop policy if exists "anyone can upload recordings" on storage.objects;
create policy "anyone can upload recordings" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'recordings');
