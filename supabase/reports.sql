-- 道の報告（段差、急な坂、路面、止まっているエレベーター、店の入口など）。実行済み（2026-12-17）
-- 誰でも送れるが「承認待ち」で入り、承認されたものだけ誰でも見られる（submissions と同じ考え方）
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('step','slope','surface','narrow','elevator_out','no_curb_cut','shop_ramp','shop_step','toilet','tactile_ok','tactile_gap','signal_sound','noisy','other')),
  note text check (char_length(note) <= 300),
  place text check (char_length(place) <= 80),
  lat double precision not null check (lat between 34.2 and 34.6),
  lng double precision not null check (lng between 132.2 and 132.7),
  profiles text[] check (coalesce(array_length(profiles, 1), 0) <= 8),
  status text not null default 'pending' check (status in ('pending','approved','rejected'))
);
alter table public.reports enable row level security;
grant insert, select on public.reports to anon, authenticated;
grant update (status) on public.reports to authenticated;

drop policy if exists "anyone can report" on public.reports;
create policy "anyone can report" on public.reports
  for insert to anon, authenticated with check (status = 'pending');
drop policy if exists "anyone can read approved reports" on public.reports;
create policy "anyone can read approved reports" on public.reports
  for select to anon, authenticated using (status = 'approved');
drop policy if exists "admins read all reports" on public.reports;
create policy "admins read all reports" on public.reports
  for select to authenticated using ((select public.is_admin()));
drop policy if exists "admins review reports" on public.reports;
create policy "admins review reports" on public.reports
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- 位置は約5m単位に丸めて保存する（細かすぎる位置を残さない）
create or replace function public.round_report_pos() returns trigger language plpgsql set search_path = '' as $$
begin
  new.lat := round((round(new.lat / 0.00005) * 0.00005)::numeric, 6); new.lng := round((round(new.lng / 0.00005) * 0.00005)::numeric, 6);
  return new;
end $$;
drop trigger if exists round_report_pos on public.reports;
create trigger round_report_pos before insert or update of lat, lng on public.reports for each row execute function public.round_report_pos();
revoke execute on function public.round_report_pos() from public, anon, authenticated;
