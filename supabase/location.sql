-- 位置（約50mのマス）を保存する列。実行済み（2026-12-11）
alter table public.submissions add column if not exists cell_lat double precision, add column if not exists cell_lng double precision;
-- 端末から細かい位置が送られてきても、保存前にマスの中心へ丸める
create or replace function public.snap_cell() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.cell_lat is not null and new.cell_lng is not null then
    new.cell_lat := round((floor(new.cell_lat / 0.00045) * 0.00045 + 0.000225)::numeric, 6);
    new.cell_lng := round((floor(new.cell_lng / 0.00055) * 0.00055 + 0.000275)::numeric, 6);
  else
    new.cell_lat := null; new.cell_lng := null;
  end if;
  return new;
end $$;
drop trigger if exists snap_cell on public.submissions;
create trigger snap_cell before insert or update of cell_lat, cell_lng on public.submissions for each row execute function public.snap_cell();
revoke execute on function public.snap_cell() from public, anon, authenticated;
