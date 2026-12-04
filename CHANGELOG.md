# changelog

## 1.1.1 "winter" — 2026-12-04

The same app with a coat on, and nine new games. The coat is cosmetic — it lives in
`public/winter/` (two files, two tags in `index.html`), and has a switch in settings >
appearance that leaves nothing behind when it is off. The games are not part of the
coat: they stay whether it is on or off.

### winter
- Snowfall on the start page: pixel flakes drawn on a canvas at half size and scaled
  up, so they stay sharp. It pauses while a site, a game or a film is open.
- A lit garland across the top, redrawn to the width of the window.
- Snow on the search bar, the shortcut tiles and the streak counter.
- The golem gets a santa hat and a scarf. The hat hops when it hops, and it shivers
  now and then.
- A gift button on the dock opens an advent calendar: one door a day from 1 to 25
  December, an ornament on the tree per day opened, and six scarves unlocked as the
  count grows. The scarf you pick is the one the golem wears.
- `prefers-reduced-motion` stops the falling snow and the animations and keeps the
  still parts.

### games
- Nine new games, each read from its own repository — Level Devil, Baseball Bros,
  Clumsy Bird, A Dark Room, Little Alchemy 2, Sandboxels and HexGL — with Candy Box 2
  from its published site (its repository holds TypeScript, not the built game) and
  Zeli, 150 mini games, built into `public/zeli/` (Apache-2.0, licence kept there).
- Every one of the nine has artwork of its own in `public/covers/`, so none of them
  falls back to an initials tile.
- The library is 56 games now, up from 46. A game in `games-data.js` may also name a
  full address, or a file this site serves, and its own icon rather than a folder's
  logo — which is how those nine were added without putting them on ShadowDevLabs.

### changed
- Settings > appearance has a winter row under wallpaper. The choice is stored like
every other setting and survives a reload, and another tab picks it up live.
- The coat adds no network request and no new dependency. The proxy, the players,
  chat and analytics are untouched.
- The nine games are their authors' code, read at play time. Their cards are the only
  thing that changed in the library, and Zeli's copy is the only thing it added to the
  upload (about 1 MB).

## 1.1.0 — 2026-11-27

The first release. Everything below is in the build that goes out.

### the start page
- One bar that decides for itself: a domain opens as a tab, anything else goes to
  the engine you picked. A badge says which before you press enter.
- Six-column shortcut grid in `localStorage` (click × to remove, + to add), plus
  a row of recent sites.
- Notes, a replayable guide, and badges for mileage.
- The golem: blinks, leans into the bar, and oxidizes from fresh copper to green
  over ten days. Click to wax it back, shift-click to let it age.
- Themes (system/light/dark), nine accents plus a custom colour, four wallpapers.

### browsing
- Four engines behind the address bar: Lite (the default, shown as "fast"),
  Scramjet v2, Ultraviolet, and direct. A tab that never finished remembers it, so
  ↻ retries it on the other engine instead of waiting out the same silence.
- Real addresses — `/games`, `/settings/general`, `/movies/movie/:id` — with back
  and forward. The dev server now behaves like the deployed SPA fallback.
- Dock latency dot for the Lite worker, red when it stops answering.
- Tab cloaking (Docs, Classroom, Drive, Calendar or your own title/icon), a panic
  key, and a proxy section that points at your own worker or Wisp server.

### pages
- **Games:** a hand-picked library of 46 games, each card using its folder's real
  logo where the folder ships one (16 keep an initials tile), plus Golem Hop built
  in. Search, categories, fullscreen, open-in-tab fallback.
- **Manga:** MangaDex popular/latest, search, a saved library and reading
  progress, with retries when MangaDex serves a challenge page.
- **Movies:** films and shows, a shelf from our own movies api (TMDB as the
  fallback), and our own player — server switching, subtitles, resume, PiP,
  keyboard controls, no embeds and no ads.
- **Chat:** channels and DMs on Supabase, with a hidden login domain.

### fixed since v1.0.5
- Deep links answered "Cannot GET /home" on the dev server only.
- The film player's fullscreen box was styled as a class while the markup used an id.
- Manga covers came from the wrong endpoint; the Lite worker handed MangaDex a
  browser user-agent and stalled on its challenge bounce.
- Every asset was re-downloaded on each visit.
- The dock's "join discord" link had no styling at all and sat off the baseline;
  it is now a Discord mark, alignment-checked against its neighbours.

### changed
- The sounds page is gone.
- One wrangler config for the Lite worker (`wrangler.lite.jsonc`); the duplicate
  `worker/wrangler.toml` that would have deployed a differently-named worker is gone.

## 1.0.5 — 2026-11-19

Tagged on `main`: dock tooltips, proxy latency, the url/search badge, and cleaner
chrome around the bar.
