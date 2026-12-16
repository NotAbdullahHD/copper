# Chat v5

Files changed: `public/index.html`, `public/css/style.css`, `public/js/chat.js`, `public/js/settings.js`, `public/js/router.js`, `public/js/guide.js`, plus `supabase/chat-v4-channels.sql` and this file. Delete the stray file named `download` in the repo root (it is a .gitignore draft that ended up under the wrong name).

1. **Run the channel script once** (Supabase > SQL Editor > New query > paste `supabase/chat-v4-channels.sql` > Run). It cuts the server down to rules, announcements, general, games, arcade, support (+ vip-lounge and the staff channels). It deletes the other channels and their messages. Without it the page works but you keep every old channel.
2. Nothing else changes in the database.

What is in the chat
- One sidebar: friends, channel categories, direct messages, and your name + status at the bottom.
- Unread dots and @mention badges, a red NEW line where you left off, @mention suggestions while typing, typing indicator, date dividers.
- Status: click your name at the bottom left. It shows under your name in the member list while you are online.
- Light formatting: `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `||spoiler||`, `> quote`. Links work only in staff channels.
- Member list: staff first (owner, admins, mods, vip, og) among those online, then everyone else online, then offline.
- Icons are Lucide.

Profile and account now live in **Settings > account** (the same window as everything else). Opening Settings from the dock starts on General. Opening it from the chat (gear or your profile) starts on Account. If you are not signed in, the Account tab shows the sign in / sign up form.

Note: `supabase/schema.sql` in this repo is the old v2 script. Your live database already has the later columns (avatar_url, banner_url, pronouns, gif_url), so do not re-run schema.sql.

---


# Chat setup v2 (Supabase, free plan)

You already have a Supabase project and `public/js/config.local.js`. Keep both. This update only needs three things in the dashboard and one SQL run.

## 1. Auth settings (Authentication → Sign In / Providers)
- **Email provider → turn OFF "Confirm email".** Sign-ups use a hidden address (`username@members.copper-chat.app`), no mail is ever sent. If "Confirm email" stays on, sign-up will say it is not ready.
- **Minimum password length: 8** (same page, optional but matches the site).
- **Anonymous sign-ins can now be switched OFF.** The new database refuses accounts without a username anyway.
- Recommended before you share the link: **Attack Protection → CAPTCHA** (Cloudflare Turnstile) so bots cannot mass-create accounts.

## 2. Run the new database script
- **SQL Editor → New query**, paste all of `supabase/schema.sql`, **Run**.
- **This wipes the old chat tables** (old profiles and messages). That is intended, the old anonymous accounts cannot sign in with a password.
- Success looks like "Success. No rows returned". You can re-run it any time to reset chat completely.
- Optional cleanup: **Authentication → Users**, delete the old anonymous users.

## 3. Deploy the new site files
Upload/deploy the whole project as usual (`public/js/chat.js`, `chat-api.js`, `css/style.css`, `index.html` changed).

## 4. Make yourself owner
1. Open Copper → chat → **sign up** (username + password, email optional).
2. SQL Editor:
   ```sql
   update public.profiles set role = 'owner' where username = 'yourusername';
   ```
3. Reload chat. You now see the **staff** category too.

## Roles
| role | what it can do |
|---|---|
| owner | everything, can make admins. Set only through SQL. Cannot be deleted from the app |
| admin | make mod / vip / og, create channels (Table Editor), plus all mod powers |
| mod | delete messages, time out and ban, read staff channels and reports, post in info channels |
| vip, og | cosmetic badge + access to `#vip-lounge` (use og for early members, vip for supporters) |
| member | normal |

Click a name → **set role**. The bot logs role changes, bans and timeouts in `#mod-log`, and reports in `#mod-reports`.

## The bot (Copper Helper)
Lives in the database, so nobody can fake it. It answers `/help /rules /roll 20 /coinflip /8ball /choose a, b /slots /ping /about` in any channel, or `@copperbot help`. In a DM with it, it answers everything. New people get a welcome in `#general` and a DM from it.
Edit its texts (rules, about, welcome) in **Table Editor → bot_config**. Do not change the `email_domain` row.

## Channels
Edit in **Table Editor → channels / categories**. Columns: `read_rank` and `write_rank` (1 member, 2 og/vip, 3 mod, 4 admin, 5 owner, 99 = bot only). Example:
```sql
insert into public.channels (category_id, name, topic, position, read_rank, write_rank)
values ((select id from public.categories where name='general'), 'memes', 'Funny stuff', 5, 1, 1);
```

## Friends and DMs
Friends page is the top item in the left list. DMs only work between friends (and with the bot), so strangers cannot message people. Unfriending makes the DM read-only.

## Passwords
- Logged-in people can change their password in chat → ⚙.
- The optional recovery email is **gmail only** (`name@gmail.com`, or `googlemail.com`, same inbox). The check lives in `public/js/chat-api.js` and in `set_recovery_email()`, so it cannot be skipped by calling the API directly. If the project was set up before this rule, run `supabase/gmail-only-recovery-email.sql` once; addresses saved earlier stay until that person edits them.
- The optional recovery email is **stored but not used yet**: Supabase sends mail to the hidden login address, so automatic reset needs custom email sending (SMTP + a domain) and a small function. Until then, if someone forgets, reset it for them in SQL Editor:
  ```sql
  update auth.users set encrypted_password = crypt('a-new-temporary-password', gen_salt('bf'))
  where email = 'theirusername@members.copper-chat.app';
  ```
  and tell them to change it after signing in.

## Running it
- **Reports:** Table Editor → `reports` (has the message text at report time, also for DMs, which staff cannot otherwise read).
- **Old messages:** `delete from public.messages where created_at < now() - interval '30 days';`
- **Free plan pause:** projects pause after 7 days with no activity. Regular visitors keep it awake.
- **Limits (free):** about 200 connected at once, 2 million realtime messages a month, 500 MB. Chat connections close whenever someone leaves the chat page.
- **People's data:** username, optional recovery email, hashed password, profile, friends, DMs, messages. Anyone can erase theirs in chat → ⚙ → delete my account.

## Auto moderation (chat-v8-automod.sql)
Run `supabase/chat-v8-automod.sql` once (SQL Editor → paste → Run; safe to run again). It also adds the `avatar_decoration` / `profile_decoration` columns, so run it before the decorations are used.
- Held, never posted: words from `automod_words`, invite / IP-logger links, more than 4 `@` pings, 12+ repeated characters, mostly-CAPITALS, the same text 3 times in 30 s. Edits are checked too.
- Word, link and ping hits are **strikes** and show up in `#mod-log`. 3 strikes in 10 minutes = a 10 minute timeout. Mods, admins, the owner and the bot are never checked.
- Words: `insert into public.automod_words (word) values ('word') on conflict do nothing;` · remove with `delete from public.automod_words where word = 'word';`. The starter list has strong swearing and scam phrases only; add the slurs you want blocked.
- Off / on: `update public.bot_config set value = 'off' where key = 'automod';` (`'on'` to restore).

## Voice channels (nothing to set up)
Three rooms (lounge, gaming, chill), up to 6 people each. They need **no table and no SQL**: Supabase Realtime only carries who is in which room and the connection handshake (`public/js/voice.js`); the audio goes straight between people (WebRTC) and is never stored. It needs https.
Free STUN is built in. People on strict networks (school wifi, some mobile data) may not connect without a TURN relay; add one in `config.local.js`: `COPPER_SUPABASE.turn = [{urls:'turn:host:3478', username:'..', credential:'..'}]`.
Timed-out people are refused at join, but nothing on the server can remove someone who is already in a room.


## Admin panel + IP bans (chat-v9-admin.sql)
Run `supabase/chat-v9-admin.sql` once. Owner and admins get a "manage users" button in the left panel: every account with role, status and last IP, plus role change, 10 min timeout, ban / unban and IP ban. An IP ban also bans every other account seen on that IP and anyone who signs in from it later. The page reports the IP itself, so a technical user can fake it: it stops casual ban evasion, not a determined one.
