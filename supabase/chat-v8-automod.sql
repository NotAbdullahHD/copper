-- Copper chat v8 · a little auto moderation, plus the profile columns the avatar decorations and profile effects need.
-- RUN THIS ONCE in Supabase > SQL Editor > New query > paste > Run. Safe to run again.
--
-- What it does (all on the server, so it cannot be skipped by editing the page):
--   * a message is held back (never posted) when it:
--       - contains a word from public.automod_words          (hard: counts as a strike)
--       - has an invite link to another chat server / an IP-logger link   (hard)
--       - pings more than 4 people with @                    (hard)
--       - repeats the same text 3 times within 30 seconds    (soft)
--       - is mostly CAPITALS (12+ letters, over 70%)         (soft)
--       - repeats one character 12+ times ("aaaaaaaaaaaa")    (soft)
--   * soft holds only tell the person why. Hard holds are also a strike and get a line in #mod-log.
--   * 3 strikes within 10 minutes = a 10 minute timeout (the same timeout the mods use), announced in #mod-log.
--   * mods, admins, the owner and the bot are never checked. Edits are checked too.
--   * words are matched as whole words after l33t and repeated letters are undone ("fuuuck" and "sh1t" are caught, "f.u.c.k" is not).
--
-- Turn it off / on without deleting anything:  update public.bot_config set value = 'off' where key = 'automod';   ('on' to turn it back on)
-- Add a word:     insert into public.automod_words (word) values ('someword') on conflict do nothing;
-- Remove a word:  delete from public.automod_words where word = 'someword';
-- The starter list below is only strong swearing and scam phrases. Add the slurs you want blocked yourself, with the insert above.

-- ---------- profile columns for avatar decorations and profile effects (older scripts, now in one place) ----------
alter table public.profiles add column if not exists avatar_decoration  text;
alter table public.profiles add column if not exists profile_decoration text;
do $$
declare c record;
begin   -- an old check that listed the allowed decorations would reject new ones, so drop it
  for c in select conname from pg_constraint
           where conrelid = 'public.profiles'::regclass and contype = 'c'
             and (pg_get_constraintdef(oid) ilike '%avatar_decoration%' or pg_get_constraintdef(oid) ilike '%profile_decoration%')
  loop execute format('alter table public.profiles drop constraint %I', c.conname); end loop;
end $$;
alter table public.profiles drop constraint if exists profiles_decoration_len;
alter table public.profiles add constraint profiles_decoration_len
  check (char_length(coalesce(avatar_decoration, '')) <= 24 and char_length(coalesce(profile_decoration, '')) <= 24);
grant update (avatar_decoration, profile_decoration) on public.profiles to authenticated;

-- ---------- settings, word list, strikes ----------
insert into public.bot_config (key, value) values ('automod', 'on') on conflict (key) do nothing;

create table if not exists public.automod_words (word text primary key check (word = lower(word) and char_length(word) between 2 and 40));
create table if not exists public.automod_strikes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  rule text not null,
  created_at timestamptz not null default now()
);
create index if not exists automod_strikes_recent on public.automod_strikes (user_id, created_at desc);

alter table public.automod_words   enable row level security;
alter table public.automod_strikes enable row level security;
drop policy if exists automod_words_read   on public.automod_words;
drop policy if exists automod_words_admin  on public.automod_words;
drop policy if exists automod_strikes_read on public.automod_strikes;
create policy automod_words_read   on public.automod_words   for select to authenticated using (public.is_mod());
create policy automod_words_admin  on public.automod_words   for all    to authenticated using (public.is_admin()) with check (public.is_admin());
create policy automod_strikes_read on public.automod_strikes for select to authenticated using (public.is_mod());
revoke all on public.automod_words, public.automod_strikes from anon;
grant select, insert, delete on public.automod_words to authenticated;
grant select on public.automod_strikes to authenticated;

insert into public.automod_words (word) values
  ('fuck'), ('fucks'), ('fucked'), ('fucker'), ('fucking'), ('motherfucker'), ('shit'), ('shits'), ('shitty'), ('bullshit'),
  ('bitch'), ('bitches'), ('asshole'), ('assholes'), ('cunt'), ('dickhead'),
  ('free nitro'), ('nitro giveaway'), ('steam gift card'), ('free robux'), ('robux generator')
on conflict do nothing;

-- ---------- the check itself ----------
-- Returns null when the text is fine, or 'hard|reason' / 'soft|reason'. It only reads, so the site can also call it to explain a hold.
create or replace function public.automod_norm(t text) returns text language sql immutable as $$
  select trim(regexp_replace(
    regexp_replace(
      translate(lower(coalesce(t, '')), '0134578@$!', 'oieastbasi'),      -- l33t: 0->o 1->i 3->e 4->a 5->s 7->t 8->b @->a $->s !->i
      '(.)\1+', '\1', 'g'),                                                -- fuuuck -> fuck
    '[^a-z0-9]+', ' ', 'g')) $$;

create or replace function public.automod_scan(uid uuid, txt text, is_new boolean, in_channel boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare t text := coalesce(txt, ''); n text; letters text; caps int; total int; w record; wn text;
begin
  if uid = public.bot_id() or coalesce((select value from public.bot_config where key = 'automod'), 'on') <> 'on' then return null; end if;
  if public.rank((select role from public.profiles where id = uid)) >= 3 then return null; end if;

  n := ' ' || public.automod_norm(t) || ' ';
  if in_channel then
    for w in select word from public.automod_words loop
      wn := public.automod_norm(w.word);
      if wn <> '' and position(' ' || wn || ' ' in n) > 0 then return 'hard|that word is not allowed here'; end if;
    end loop;
  end if;
  if t ~* '(discord\.gg|discord(app)?\.com/invite|dsc\.gg)/' or t ~* '(grabify|iplogger|2no\.co|yip\.su|leancoding\.co|stopify\.co)' then
    return 'hard|invite and tracking links are not allowed'; end if;
  if (select count(*) from regexp_matches(t, '@[A-Za-z0-9_]{2,}', 'g')) > 4 then return 'hard|too many @ pings in one message'; end if;

  if t ~ '(.)\1{11,}' then return 'soft|too many repeated characters'; end if;
  letters := regexp_replace(t, '[^A-Za-z]', '', 'g'); total := char_length(letters);
  if total >= 12 then
    caps := char_length(regexp_replace(letters, '[^A-Z]', '', 'g'));
    if caps::numeric / total > .7 then return 'soft|please ease off the caps lock'; end if;
  end if;
  if is_new and char_length(t) >= 4 and (select count(*) from public.messages
        where user_id = uid and created_at > now() - interval '30 seconds' and content = t and not deleted) >= 2
  then return 'soft|you already sent that'; end if;
  return null;
end $$;

-- the site asks this after a hold, to tell the person why (it never stores anything)
create or replace function public.automod_check(txt text, dm boolean default false) returns text
language sql stable security definer set search_path = public as $$
  select split_part(public.automod_scan(auth.uid(), txt, true, not dm), '|', 2) where public.automod_scan(auth.uid(), txt, true, not dm) is not null $$;
revoke all on function public.automod_scan(uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.automod_check(text, boolean) to authenticated;

-- ---------- on every new message: the old rate limit and reply check, plus automod ----------
create or replace function public.messages_before_insert() returns trigger language plpgsql security definer set search_path = public as $$
declare hit text; kind text; why text; who text; strikes int;
begin
  if new.user_id <> public.bot_id() and
     (select count(*) from public.messages where user_id = new.user_id and created_at > now() - interval '10 seconds') >= 5 then
    raise exception 'slow down';
  end if;
  if new.reply_to is not null and not exists (
       select 1 from public.messages r where r.id = new.reply_to
       and r.channel_id is not distinct from new.channel_id and r.dm_id is not distinct from new.dm_id) then
    raise exception 'you can only reply to a message in the same place';
  end if;

  hit := public.automod_scan(new.user_id, new.content, true, new.channel_id is not null);
  if hit is not null then
    kind := split_part(hit, '|', 1); why := split_part(hit, '|', 2);
    if kind = 'hard' then
      insert into public.automod_strikes (user_id, rule) values (new.user_id, why);
      select username into who from public.profiles where id = new.user_id;
      perform public.bot_say('mod-log', '🛡️ automod held a message from @' || who || ' (' || why || '): ' || left(replace(new.content, E'\n', ' '), 80));
      select count(*) into strikes from public.automod_strikes where user_id = new.user_id and created_at > now() - interval '10 minutes';
      if strikes >= 3 then
        insert into public.bans (user_id, reason, until, by) values (new.user_id, 'automod: repeated rule breaks', now() + interval '10 minutes', null)
          on conflict (user_id) do update set reason = excluded.reason, until = excluded.until, created_at = now()
          where public.bans.until is not null;                -- never shorten or replace a permanent ban
        delete from public.automod_strikes where user_id = new.user_id;
        perform public.bot_say('mod-log', '🔇 automod timed out @' || who || ' for 10 min (3 strikes)');
      end if;
    end if;
    return null;    -- the row is not stored; the site notices and asks automod_check for the reason
  end if;
  return new;
end $$;

-- edits are checked too, so a clean message cannot be turned into a bad one afterwards
create or replace function public.messages_edit_automod() returns trigger language plpgsql security definer set search_path = public as $$
declare hit text;
begin
  if new.deleted or new.content is not distinct from old.content then return new; end if;
  hit := public.automod_scan(new.user_id, new.content, false, new.channel_id is not null);
  if hit is not null then raise exception 'automod: %', split_part(hit, '|', 2); end if;
  return new;
end $$;
drop trigger if exists messages_edit_automod_t on public.messages;
create trigger messages_edit_automod_t before update on public.messages
  for each row execute function public.messages_edit_automod();

notify pgrst, 'reload schema';
