# Streamfin — Streamarr Play + Seerr Discover Home

Streamfin is a rebranded fork of [Moonfin](https://github.com/Moonfin-Client/Smart-TV) 3.1.1
(Smart-TV app, SolidJS/Vite; upstream attribution and license retained — see
LICENSE and Settings → About → Based on). It turns the Moonfin client into a Stremio-style
front end for [Streamarr](https://github.com/robybrisson/streamarr):
browse Seerr's catalogue, hit Play, and watch a torrent stream now —
while Streamarr also requests it for your library. The Home page is
Seerr's Discover view, not a list of libraries.

Branch: `streamarr-fork`. Upstream: Moonfin-Client/Smart-TV.
Checks: `npm run check` (240 checks, all passing at the time of writing).
Keeping up with upstream: see [UPSTREAM_SYNC.md](UPSTREAM_SYNC.md). Fork logic lives in
`src/streamarr/`, and upstream files only carry hooks marked `streamarr-fork`.

## Screenshots

Home is Seerr Discover — Trending, New Movies, and the rest below
Continue Watching:

![Discover home rows](docs/screenshots/discover-home.jpg)

A title that isn't in the library yet gets a **Play** button first in
the action row (one-click **Add to library** is the `+` below it):

![Title page with Play button](docs/screenshots/title-play.jpg)

Play opens the stream options on the page — quality, size, seeders,
auto-picked "Best" — and playing also adds the title to the library:

![Stream options sheet](docs/screenshots/stream-options.jpg)

## What the fork adds

### Streamarr Play (needs a Streamarr server)

- **Play button** on title pages (first in the action row), next to
  **Add to library**. Play shows the stream options on the page —
  quality, size, seeders, auto-pick "Best" — then plays in place.
  Per-row play is available too. Play also adds the title to
  Sonarr/Radarr, so watching it *is* requesting it.
- **Per-episode source resolution**: each episode plays from the
  downloaded library file if Sonarr has it, else streams via
  Streamarr. The switch is invisible — a chain can run
  stream → file → file → stream without the viewer noticing.
- **Next-episode continuity**: a "Play next episode" prompt near the
  end keeps the same release group and quality as the episode just
  watched (unless the downloaded copy is already there). The next
  episode's stream is prefetched/buffered while the current one plays.
- **Buffering stats** while a stream starts: seeds connected, download
  speed, MB buffered vs MB needed before playback starts, estimated
  time to start, and a **Try next stream** button.
- **One-click Add to library**: the first click submits immediately
  with the default profile (Flexible 1080p) and default seasons — no
  confirmation popup. The full profile/season sheet is on long-press
  and on season cards. The sheet stays invisible while it loads and
  only appears when the request needs the viewer (Sonarr match pick,
  quota block, failed lookup).
- **Stream sheet performance**: the sheet draws only the rows near
  the viewport (it used to lay out all ~230 stream rows twice per
  focus move, which felt like the UI reloading data on every move).
  Adult releases are rejected from the resolver results, and the
  focused row / Play-best button follow the theme accent.
- **No Streamarr library in Moonfin**: the Streamarr Jellyfin library
  is hidden from Home and the left nav. It stays in Jellyfin for the
  PC picker. Stream and library quality are separate tracks — a fast
  stream never downgrades the Sonarr/Radarr library copy.

### Home is Seerr Discover (works without Streamarr)

This part needs only **Seerr + the Moonfin Server plugin** — no
Streamarr server. If you run Moonfin + Seerr and want this Home, this
is the feature to take:

- Home rows are Seerr's Discover rows under the in-progress rows:
  Trending, New Movies, New Series, Popular Movies, Popular Series,
  Movie Genres, Series Genres, Networks, Studios, Upcoming Movies,
  Upcoming Series (Upcoming last — it can't be watched yet). The "My
  Library" row is gone; libraries live in the left nav.
- **Recommendation rows** lead the Discover block: **Recommended for
  you** blends Seerr's per-title recommendations/similar lists for
  your favorites and recent plays into one row of titles you don't
  have yet (available, requested and blocklisted titles stay out;
  opening a card offers Streamarr Play and Add to library), a
  **Watch Together** row shows the Jellyfin collection of that name
  when one exists (a movie/series page also gets a **Watch Together**
  button that marks the title into that collection through the
  companion service on port 8905 beside Streamarr, which syncs
  watched/resume state between the two profiles it is configured
  for; the button only appears when that service answers for the
  signed-in profile), **Watch together next** blends picks seeded from
  recent watches in that collection, and two **Since You Watched**
  rows (hybrid source, recent movies and shows) are on by default.
  With no watch history yet, Recommended for you falls back to
  Trending as "Popular right now". None of these rows appear in
  Kids Mode.
- **Row order**: Continue Watching / Next Up / Recently Added first,
  then the recommendation rows and the Discover rows,
  watched/completed below — a finished title never sits above
  something you can watch.
- **Denser rows**: smaller cards, more across (8 at 1920 wide),
  closer to Seerr's discover density.
- **Focus Expansion off by default**: the focused card no longer
  grows (poster to wide art), which lagged scrolling on the TV.
  The toggle stays in Settings ("Focus Expansion Animation").
- **Music hidden from Home** (it stays in Jellyfin with its left-nav
  entry).
- Title-page headings are de-Seerred: About / Recommendations /
  Similar, no "Seerr" prefix.
- The only Streamarr reference in the Home code is filtering the
  Streamarr library out of Home rows — everything else is pure
  Seerr + plugin.

### Indiearr merge (needs an Indiearr server)

[Indiearr](https://github.com/robybrisson/indiearr) tracks indie /
YouTube-native series that have no TMDB/TVDB entry, so Seerr can't
see them. The fork merges Indiearr's ranked candidates into the
existing Discover rows by metadata — no separate Indiearr section:

- Indie candidates interleave into Trending / New Series / Popular
  Series / Upcoming Series after every two Seerr titles, capped at a
  third of each row; the first slot is always Seerr and Seerr order is preserved.
  Non-English/French candidates are demoted; series already followed
  are excluded (they're library titles).
- The one visible seam: a **YouTube tile** first in the
  Networks row — YouTube is these series' network — opening the
  ranked Indiearr catalogue.
- An indie title opens on the stock Details page, the same way a
  title only Seerr knows does, with Season N tabs and episode cards.
  **Play** downloads first via Indiearr, then plays the library
  episode; **Add to Library** follows the series. An episode card
  plays that episode (`src/streamarr/indieDetails.js`).
- Address auto-derives from the Jellyfin host on port 8904;
  override under **Settings → Account → Indiearr Address**
  (e.g. `http://192.168.1.100:8904`). If Indiearr is offline, Home
  is untouched.

### Installing beside stock Moonfin (fresh state)

Streamfin has its own webOS app id (`com.robybrisson.streamfin`), so it
installs **beside** stock Moonfin with fresh storage: server, login and
settings do **not** carry over and must be set up again on first launch.
Stock Moonfin is untouched and remains the rollback. (Earlier fork builds
shared Moonfin's app id; two fork behaviours below date from that era and
still guard profiles synced from stock Moonfin:

- **Focus Expansion migration**: stock's default was on, so a carried
  profile stores it on and the fork's off default never takes effect.
  After the login pull, the fork flips a stored `true` to `false`
  once per device and pushes it back to the server profile, so it
  sticks. The Settings toggle still turns it back on.
- **Own browse-cache key**: the fork keeps its own stored Home cache
  (`browse_cache_streamarr_v4`) instead of stock's (`browse_cache_v6`,
  cleaned up as stale). Stock's cache was written without the Discover
  rows, and Home restored it and re-saved it with a fresh timestamp,
  so the Discover rows never loaded. A fresh key means the first
  launch after installing the fork loads Home fresh.

## Prerequisites

- **Jellyfin** with the **Moonfin Server plugin** (Moonbase) and
  **Seerr** connected through it. The fork reads discovery, requests
  and settings sync through the plugin.
- For the Play features only: a running
  [Streamarr](https://github.com/robybrisson/streamarr) server (API +
  range server) on your LAN, plus Sonarr, Radarr and qBittorrent
  behind it.
- For installing on a TV: an LG webOS TV with **Developer Mode**
  enabled, and the webOS CLI (`@webos-tools/cli`, provides
  `ares-package`, `ares-install`, `ares-launch`) on the machine that
  packages/installs. The Developer Mode session lasts ~1000 hours;
  expiry (or 10 offline reboots) disables Developer Mode and
  uninstalls sideloaded apps. The release flavor renews the session
  whenever Streamfin is opened (its Luna service calls the renewal);
  the test flavor has no service and does not renew. Never toggle
  Developer Mode itself off — that removes all sideloaded apps.

## Configure the Streamarr URL

In the TV app: **Settings → Account → Streamarr Address**. Type the
base URL of your Streamarr API server (e.g. `http://192.168.1.100:8902`)
and save — the Streamarr client reads it live on every call, so no
restart is needed. Empty falls back to the built-in placeholder default
(`http://192.168.1.100:8902`); change it to your own. Only the Play features use it; Home, browsing and Add to
library work without a Streamarr server.

## Build

Fork [Moonfin-Client/Smart-TV](https://github.com/Moonfin-Client/Smart-TV)
on GitHub first (this fork is published as `Streamfin-webOS`), then:

```sh
git clone https://github.com/<you>/Streamfin-webOS.git
cd Streamfin-webOS
git checkout streamarr-fork
npm install
npm run check        # 240 checks — keep them green
```

## Package

```sh
npm run package:webos   # vite builds (legacy + modern) + ares-package
```

Two flavors come out of `scripts/package.mjs`:

- **Test** — app id `com.robybrisson.streamfin.test`, title "Streamfin Test",
  fresh profile, ships **without** the Luna service (no dev-mode renewal).
- **Release** — app id `com.robybrisson.streamfin`, title "Streamfin",
  installs *beside* production Moonfin (fresh settings/login), with the Luna
  service included (`com.robybrisson.streamfin.service`).

`ares-package` must be installed on the machine that runs the package
step. If your build machine lacks it, run the vite builds there, copy
`out/webos-release` + `packaging/webos/service` to a machine with the
webOS CLI, and run
`ares-package --no-minify -o <dir> webos-release webos/service` there.

## Install on the TV

```sh
ares-install --device <your-tv> Streamfin_webOS_v3.1.1.ipk
ares-launch --device <your-tv> com.robybrisson.streamfin
```

Register the TV first (`ares-setup-device` / the webOS CLI device
manager): the TV's Developer Mode app shows its address, and the
pairing key is the passphrase-protected key the Developer Mode app
issues — the passphrase is case-sensitive. On first launch, point the
app at your Jellyfin server (type the address by hand if
auto-discovery comes up empty). Rollback is simply launching stock Moonfin again — Streamfin never
replaced it. Uninstall Streamfin by its app id if unwanted.

A desktop smoke test without a TV: serve `out/webos-release` over
plain HTTP (e.g. `python3 -m http.server`) and open it in a desktop
browser pointed at your Jellyfin. The app stage is fixed at
1920×1080 — zoom out if the footer is cut off. The fork is built on
the Smart-TV (TV app) code, not the web app's Flutter code, so it
cannot run inside Moonfin's web app.

## Known gaps

- Stream duration is not reported, so the Next Up prompt only fires
  at `onEnded` (the Next Up card never shows for streams).
- The 50 MB start threshold is hardcoded in the Player; the API
  should expose a `buffer_threshold_bytes`.
- A failed Streamarr health probe is cached for the session, so a
  server that comes back up mid-session still reads as unavailable
  until the app restarts.
- No watchdog yet: a stalled stream doesn't automatically fall
  through to the next stream in the ranked list (the "Try next
  stream" button is the manual path).

## Branding

Streamfin name/icon are this fork's own. The green home-server house mark is the chosen logo
(source: `packaging/webos/streamfin-logo-source.webp`). To swap it, replace
`packaging/webos/icon-80.png`, `icon-130.png`, `splash.png`,
`public/resources/logo-and-text.webp`, `public/images/settings/logo-and-text.webp`,
`public/resources/banner-dark.webp` and `public/loading/streamfin-logo-*.webp`
(same dimensions)
and repackage — no code changes needed. Internal identifiers that still say
`moonfin` (theme/style values, Moonbase plugin API routes, event names) are
compatibility keys, not branding. Upstream Moonfin attribution stays in
LICENSE, this file, and Settings → About.
