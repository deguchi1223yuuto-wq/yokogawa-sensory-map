-- 承認画面用：管理者の一覧と、管理者だけが全件を見て承認・却下できる設定
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.admins enable row level security;
grant select on public.admins to authenticated;
drop policy if exists "see own admin row" on public.admins;
create policy "see own admin row" on public.admins
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$ select exists (select 1 from public.admins where user_id = (select auth.uid())) $$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

drop policy if exists "admins read all" on public.submissions;
create policy "admins read all" on public.submissions
  for select to authenticated using ((select public.is_admin()));

grant update (status) on public.submissions to authenticated;
drop policy if exists "admins review" on public.submissions;
create policy "admins review" on public.submissions
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- 管理者を追加するとき（メールアドレスを入れて実行）
-- insert into public.admins (user_id) select id from auth.users where email = '管理者のメールアドレス';
