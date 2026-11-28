-- Recovery emails are gmail-only.
-- Run once in Supabase: SQL Editor > paste > Run. Safe to run again.
--
-- Why: the recovery email is the only real address Copper stores, and a throwaway
-- address there means a forgotten password can never be recovered. Names on
-- gmail.com are real mailboxes people keep; temp-mail domains are not.
-- googlemail.com is the same inbox as gmail.com in some countries, so it passes.
--
-- Accounts themselves are unaffected: chat signs people up with a hidden
-- <username>@members.copper-chat.app address, so no real email is needed to join.
-- Addresses saved before this change stay as they are until the person edits them.

create or replace function public.set_recovery_email(e text) returns void
language plpgsql security definer set search_path = public as $$
begin
  e := nullif(lower(trim(coalesce(e, ''))), '');
  if e is not null and e !~ '^[^@\s]+@(gmail|googlemail)\.com$' then
    raise exception 'use a gmail address (name@gmail.com), or leave it empty';
  end if;
  insert into public.profiles_private (id, recovery_email) values (auth.uid(), e)
  on conflict (id) do update set recovery_email = excluded.recovery_email;
end $$;

revoke all on function public.set_recovery_email(text) from public, anon;
grant execute on function public.set_recovery_email(text) to authenticated;
