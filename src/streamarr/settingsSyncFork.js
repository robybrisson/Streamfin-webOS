// streamarr-fork: the fork's changes to Moonbase settings sync, moved out of
// src/state/settingsSync.js — which keys sync, and the one-time migrations of settings a
// profile carried over from stock Moonfin still stores.
import { getFromStorage, saveToStorage } from '../services/storage.js'
import { getServerUrl, getUserId } from '../services/jellyfinApi.js'
import * as settings from '../state/settings.js'

// Keys the fork keeps device-local (not synced), with their fork defaults and migrations below.
const FORK_LOCAL_KEYS = ['showShuffleButton', 'stillWatchingBehavior', 'showSeerrButton']

// Upstream's SYNCABLE_KEYS without the fork's device-local keys, plus the synced
// virtualWatched map (watched state of Seerr-only seasons/episodes), kept in the
// position the fork has always had it (after hiddenNextUpSeries).
export const forkSyncableKeys = (keys) => {
  const out = keys.filter((k) => FORK_LOCAL_KEYS.indexOf(k) < 0)
  const at = out.indexOf('hiddenNextUpSeries')
  out.splice(at >= 0 ? at + 1 : out.length, 0, 'virtualWatched')
  return out
}

// The fork defaults Focus Expansion off, but a profile carried over from stock Moonfin already
// stores it on (stock's default was on), so the new default never takes effect there — the
// focused card keeps growing and scrolling lags. Once per device, a stored on becomes off, after
// the login pull, so the change pushes back to the server profile and sticks. The toggle in
// Settings still turns it back on.
// The fork defaults the Still Watching prompt off and keeps it device-local (not synced), but a
// profile carried over from stock Moonfin stores it on. Once per device, force it off after the
// login pull. The toggle in Settings still turns it back on.
const FORK_STILL_WATCHING_MIGRATION_KEY = 'streamarrForkStillWatchingMigrated'
const migrateForkStillWatching = async () => {
  try {
    if (await getFromStorage(FORK_STILL_WATCHING_MIGRATION_KEY)) return
    if (settings.get('stillWatchingBehavior') !== 'disabled') settings.set('stillWatchingBehavior', 'disabled')
    await saveToStorage(FORK_STILL_WATCHING_MIGRATION_KEY, true)
  } catch (e) {
    console.warn('[settingsSync] still watching migration failed:', e.message)
  }
}

// The fork defaults the idle screensaver to 10 minutes (stock: 90 seconds, which interrupts
// browsing), but a profile carried over from stock stores the short timeout. Once per device,
// set it to 600s after the login pull. The Settings option still changes it.
const FORK_SCREENSAVER_MIGRATION_KEY = 'streamarrForkScreensaverMigrated'
const migrateForkScreensaverTimeout = async () => {
  try {
    if (await getFromStorage(FORK_SCREENSAVER_MIGRATION_KEY)) return
    if (settings.get('screensaverTimeout') !== 600) settings.set('screensaverTimeout', 600)
    await saveToStorage(FORK_SCREENSAVER_MIGRATION_KEY, true)
  } catch (e) {
    console.warn('[settingsSync] screensaver migration failed:', e.message)
  }
}

// Seerr is a source, not a screen: its rows and search stay, but the nav
// entry goes. Same for Surprise Me. Both device-local (not synced), forced
// off once per device after the login pull; Settings toggles still work.
const FORK_NAV_MIGRATION_KEY = 'streamarrForkNavMigrated'
const migrateForkNav = async () => {
  try {
    if (await getFromStorage(FORK_NAV_MIGRATION_KEY)) return
    if (settings.get('showSeerrButton') !== false) settings.set('showSeerrButton', false)
    if (settings.get('showShuffleButton') !== false) settings.set('showShuffleButton', false)
    await saveToStorage(FORK_NAV_MIGRATION_KEY, true)
  } catch (e) {
    console.warn('[settingsSync] nav migration failed:', e.message)
  }
}

// Home law: Continue, Next Up, Recently Added, then Discover (Trending, New
// Movies/Series, Popular, Genres, Networks with the YouTube tile, Studios,
// Upcoming last). A profile carried over from stock/Roku can store those
// rows disabled; force them on once per device after the login pull. The
// discovery rows are also injected in planHomeRows regardless of layout.
const FORK_HOME_ROWS_MIGRATION_KEY = 'streamarrForkHomeRowsMigrated'
const FORK_HOME_ROW_IDS = ['resume', 'nextup', 'latest-media', 'seerr_trending', 'seerr_new_movies', 'seerr_new_series', 'seerr_popular_movies', 'seerr_popular_series', 'seerr_movie_genres', 'seerr_series_genres', 'seerr_networks', 'seerr_studios', 'seerr_upcoming_movies', 'seerr_upcoming_series']
const migrateForkHomeRows = async () => {
  try {
    if (await getFromStorage(FORK_HOME_ROWS_MIGRATION_KEY)) return
    const rows = settings.get('homeRows')
    if (Array.isArray(rows)) {
      let changed = false
      const next = rows.map((row) => {
        if (row && FORK_HOME_ROW_IDS.indexOf(row.id) >= 0 && row.enabled !== true) { changed = true; return { ...row, enabled: true } }
        return row
      })
      FORK_HOME_ROW_IDS.forEach((id) => {
        if (!next.some((row) => row && row.id === id)) { next.push({ id, name: id, enabled: true, order: next.length }); changed = true }
      })
      if (changed) settings.set('homeRows', next)
    }
    await saveToStorage(FORK_HOME_ROWS_MIGRATION_KEY, true)
  } catch (e) {
    console.warn('[settingsSync] home rows migration failed:', e.message)
  }
}

// The recommendation rows: two Since You Watched rows on, hybrid source, seeded from
// the most recently watched movies and shows, watched titles left out. A profile
// carried over from stock (or from before these rows) stores the rows off and the
// local/movies defaults, so the fork defaults never reach it. Once per profile —
// the marker names the server and user it ran for, so a second profile signing in
// on this TV still gets its own migration — set them after the login pull. The
// Settings toggles and row editor still change everything afterwards. The injected
// Recommended / Watch Together rows need no migration: they are not layout rows.
const FORK_RECOMMENDATIONS_MIGRATION_KEY = 'streamarrForkRecommendationsMigrated'
const FORK_RECOMMENDATION_ROW_IDS = ['sinceyouwatched1', 'sinceyouwatched2']
const migrateForkRecommendations = async () => {
  try {
    const owner = `${String(getServerUrl() || '').replace(/\/+$/, '')}|${getUserId() || ''}`
    const done = await getFromStorage(FORK_RECOMMENDATIONS_MIGRATION_KEY)
    const owners = done && typeof done === 'object' && Array.isArray(done.owners) ? done.owners : []
    if (owners.indexOf(owner) >= 0) return
    if (settings.get('sinceYouWatchedSource') !== 'hybrid') settings.set('sinceYouWatchedSource', 'hybrid')
    if (settings.get('sinceYouWatchedSourceItem') !== 'recentlyWatched') settings.set('sinceYouWatchedSourceItem', 'recentlyWatched')
    if (settings.get('sinceYouWatchedSourceType') !== 'both') settings.set('sinceYouWatchedSourceType', 'both')
    if (settings.get('sinceYouWatchedIncludeWatched') !== false) settings.set('sinceYouWatchedIncludeWatched', false)
    const rows = settings.get('homeRows')
    if (Array.isArray(rows)) {
      let changed = false
      const next = rows.map((row) => {
        if (row && FORK_RECOMMENDATION_ROW_IDS.indexOf(row.id) >= 0 && row.enabled !== true) { changed = true; return { ...row, enabled: true } }
        return row
      })
      FORK_RECOMMENDATION_ROW_IDS.forEach((id) => {
        if (!next.some((row) => row && row.id === id)) { next.push({ id, name: id, enabled: true, order: next.length }); changed = true }
      })
      if (changed) settings.set('homeRows', next)
    }
    await saveToStorage(FORK_RECOMMENDATIONS_MIGRATION_KEY, { owners: owners.concat(owner).slice(-8) })
  } catch (e) {
    console.warn('[settingsSync] recommendations migration failed:', e.message)
  }
}

const FORK_ZOOM_MIGRATION_KEY = 'streamarrForkZoomMigrated'
const migrateForkFocusZoom = async () => {
  try {
    if (await getFromStorage(FORK_ZOOM_MIGRATION_KEY)) return
    if (settings.get('cardFocusZoom') === true) settings.set('cardFocusZoom', false)
    await saveToStorage(FORK_ZOOM_MIGRATION_KEY, true)
  } catch (e) {
    console.warn('[settingsSync] focus zoom migration failed:', e.message)
  }
}

// After the login pull: a profile carried over from stock Moonfin stores Focus Expansion on,
// which the fork's off default never reaches. Migrate it once here, before the queued
// push goes out, so the off value lands on the server profile too.
export const runForkMigrations = async () => {
  await migrateForkFocusZoom()
  await migrateForkStillWatching()
  await migrateForkScreensaverTimeout()
  await migrateForkNav()
  await migrateForkHomeRows()
  await migrateForkRecommendations()
}
