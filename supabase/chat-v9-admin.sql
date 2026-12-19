-- Copper chat v9 · admin panel (list users, manage them) and IP bans. Run once in Supabase > SQL Editor. Safe to run again.
-- The site reports each person's IP after they sign in (record_ip). An IP ban bans the person, every other account seen on the same IP,
-- and anyone who later signs in from it. NOTE: the IP is reported by the page, so a technical user can fake it; it stops casual ban evasion, not a determined one.
create table if not exists public.user_ips (user_id uuid not null references public.profiles(id) on delete cascade, ip text not null,
  last_seen timestamptz not null default now(), primary key (user_id, ip));
create table if not exists public.ip_bans (ip text primary key, reason text not null default '',
  by uuid references public.profiles(id) on delete set null, created_at timestamptz not null default now());
alter table public.user_ips enable row level security; alter table public.ip_bans enable row level security;
revoke all on public.user_ips, public.ip_bans from anon, authenticated;   -- only the functions below can touch them

create or replace function public.record_ip(addr text) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or addr is null or addr !~ '^[0-9a-fA-F:.]{3,45}$' then return; end if;
  insert into public.user_ips (user_id, ip) values (auth.uid(), addr) on conflict (user_id, ip) do update set last_seen = now();
  if exists (select 1 from public.ip_bans where ip = addr) and public.my_rank() < 3 then
    insert into public.bans (user_id, reason, until) values (auth.uid(), 'ip ban', null) on conflict (user_id) do update set until = null, reason = 'ip ban';
  end if;
end $$;

create or replace function public.admin_users() returns table (id uuid, username text, display_name text, role text, created_at timestamptz,
  banned boolean, ban_until timestamptz, ips text[], ip_banned boolean) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query select p.id, p.username, p.display_name, p.role, p.created_at,
    b.user_id is not null and (b.until is null or b.until > now()), b.until,
    coalesce((select array_agg(u.ip order by u.last_seen desc) from public.user_ips u where u.user_id = p.id), '{}'),
    exists (select 1 from public.user_ips u join public.ip_bans i on i.ip = u.ip where u.user_id = p.id)
  from public.profiles p left join public.bans b on b.user_id = p.id
  where p.id <> public.bot_id() order by p.created_at desc;
end $$;

create or replace function public.ban_ip(target uuid, why text default '') returns void language plpgsql security definer set search_path = public as $$
declare tn text; mn text; n int;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if target = auth.uid() or public.rank((select role from public.profiles where id = target)) >= public.my_rank() then
    raise exception 'you cannot act on that person'; end if;
  if not exists (select 1 from public.user_ips where user_id = target) then raise exception 'no ip known for that person yet'; end if;
  insert into public.ip_bans (ip, reason, by) select ip, left(coalesce(why, ''), 200), auth.uid() from public.user_ips where user_id = target
    on conflict (ip) do nothing;
  insert into public.bans (user_id, reason, until, by)
    select distinct u.user_id, 'ip ban', null::timestamptz, auth.uid() from public.user_ips u join public.profiles p on p.id = u.user_id
    where u.ip in (select ip from public.user_ips where user_id = target) and public.rank(p.role) < public.my_rank()
    on conflict (user_id) do update set until = null, reason = 'ip ban';
  get diagnostics n = row_count;
  select username into tn from public.profiles where id = target; select username into mn from public.profiles where id = auth.uid();
  perform public.bot_say('mod-log', '⛔ @' || mn || ' ip banned @' || tn || ' (' || n || ' account' || case when n = 1 then '' else 's' end || ')');
end $$;

create or replace function public.unban_ip(target uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  delete from public.ip_bans where ip in (select ip from public.user_ips where user_id = target);
  delete from public.bans where user_id in (select user_id from public.user_ips where ip in (select ip from public.user_ips where user_id = target)) and reason = 'ip ban';
end $$;
notify pgrst, 'reload schema';
