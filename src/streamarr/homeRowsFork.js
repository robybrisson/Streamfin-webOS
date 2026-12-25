// streamarr-fork: the fork's Home row additions, moved out of src/state/homeRows.js —
// Seerr Discover rows injected under the in-progress rows, Indiearr titles merged into
// the series rows (YouTube tile on Networks), white Networks/Studios logos, and the
// libraries kept off Home.
import { api, getApiKey, getServerUrl } from '../services/jellyfinApi.js'
import { studioLogoIndex } from '../pages/Details/studioLogos.js'
import * as indiearrApi from '../services/indiearrApi.js'
import { mergeIndieIntoRow, youtubeNetworkItem } from '../utils/indieMerge.js'
import { isStreamarrLibrary } from '../utils/streamarrLibrary.js'
import { FORK_RECOMMENDATION_ROW_IDS } from './recommendationsFork.js'

// homeRows.js's own row limit.
const ROW_LIMIT = 20

// Indiearr candidates merge into the series Discover rows by metadata (no
// separate section); the Networks row gains the YouTube tile. Indiearr
// absent or unhealthy leaves every row exactly as Seerr made it.
const INDIE_MERGE_ROWS = { trending: null, newTv: null, popularTv: null, upcomingTv: null }
export const withIndieMerged = async (cfg, items) => {
  if (cfg.id === 'networks') {
    return (await indiearrApi.health().catch(() => false)) ? [youtubeNetworkItem()].concat(items) : items
  }
  if (!(cfg.id in INDIE_MERGE_ROWS)) return items
  const candidates = await indiearrApi.discover().catch(() => [])
  if (!candidates.length) return items
  return mergeIndieIntoRow(items, candidates, { limit: ROW_LIMIT, genres: INDIE_MERGE_ROWS[cfg.id] })
}

// Networks/Studios logos monochrome like Roku: Moonbase serves white versions
// of dark TMDB logos; Seerr's are colored/dark and wash out on dark tiles.
let studioLogosPromise = null
export const withWhiteLogos = async (items) => {
  if (!api.getStudioLogos) return items
  studioLogosPromise = studioLogosPromise || api.getStudioLogos().catch(() => null)
  const logoList = await studioLogosPromise
  if (!logoList || !logoList.success || !Array.isArray(logoList.companies)) return items
  const { byName, byNormalizedName } = studioLogoIndex(logoList.companies, getServerUrl(), getApiKey())
  const norm = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return items.map((it) => {
    if (it._indieNetwork) return it
    const logo = byName.get(String(it.Name || '').trim().toLowerCase()) || byNormalizedName.get(norm(it.Name))
    return logo ? { ...it, _externalLogoUrl: logo } : it
  })
}

// A Seerr row's cards with the fork's changes: Indiearr titles merged into the series rows (the
// YouTube tile on Networks) and white logos on Networks/Studios.
// `indie: false` (the Seerr Discover page, whose cards can't open Indiearr titles) keeps only the logos.
export const withForkSeerrItems = async (cfg, items, { indie = true } = {}) => {
  let merged = indie ? await withIndieMerged(cfg, items).catch(() => items) : items
  if (cfg.type === 'studio' || cfg.type === 'network') merged = await withWhiteLogos(merged).catch(() => merged)
  return merged
}

// Whether a row holds Indiearr cards (or the YouTube tile).
export const hasIndieItems = (items) => (items || []).some((it) => it && (it._indiearr || it._indieNetwork))

// Not called in Kids mode, whose allow list (utils/kidsMode.js) keeps every row
// injected here off a child's Home.
export const addDiscoveryRows = (sections) => {
  // Streamarr fork: Home is Seerr's Discover view under the in-progress rows.
  // The discovery rows are not user-configurable rows. They sit after the
  // in-progress/unwatched rows (Continue Watching, Next Up, Recently Added)
  // and before the rest, so a finished title never sits above them (row
  // ordering rule). Upcoming sits last because it can't be watched yet. A row
  // the layout already enables is not added twice. There is no My Library row:
  // Roby reaches his libraries from the left nav.
  // The recommendation rows lead the discovery block: Recommended for you
  // (not-in-library picks), Watch Together and Watch together next, then the
  // layout's Since You Watched rows moved up with them. A Since You Watched row
  // the layout leaves disabled stays off; the injected rows hide themselves
  // when they have nothing to show (no Seerr, no such collection).
  const inProgress = ['resume', 'nextup', 'continue-nextup', 'latest-media', 'recently-released']
  const sinceYouWatched = sections.filter((section) => section.id.indexOf('sinceyouwatched') === 0)
  const rest = sections.filter((section) => sinceYouWatched.indexOf(section) < 0)
  let at = 0
  rest.forEach((section, i) => {
    if (inProgress.indexOf(section.id) >= 0) at = i + 1
  })
  const discovery = ['seerr_trending', 'seerr_new_movies', 'seerr_new_series', 'seerr_popular_movies', 'seerr_popular_series', 'seerr_movie_genres', 'seerr_series_genres', 'seerr_networks', 'seerr_studios', 'seerr_upcoming_movies', 'seerr_upcoming_series']
  const inject = (ids) => ids
    .filter((id) => !rest.some((section) => section.id === id))
    .map((id) => ({ id }))
  const block = inject(FORK_RECOMMENDATION_ROW_IDS)
    .concat(sinceYouWatched, inject(discovery))
  sections.length = 0
  sections.push(...rest.slice(0, at), ...block, ...rest.slice(at))
}

export const homeLibraries = (libraries) => {
  // The Streamarr library never feeds a Home row: not the latest-media rows, not the library
  // tiles. It stays in Jellyfin for the web picker on PC. Music is out too — Roby doesn't
  // listen to music from Moonfin, so no Music rows. Music stays in Jellyfin with its left-nav
  // entry if he ever wants it.
  const ownLibs = (libraries || []).filter((lib) => !isStreamarrLibrary(lib)
    && String(lib.CollectionType || '').toLowerCase() !== 'music')
  return ownLibs
}
