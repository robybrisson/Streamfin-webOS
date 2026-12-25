// Self-check for the fork's recommendation rows:
//   node --conditions=browser src/streamarr/recommendationsFork.check.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

const STUBS = {
  'services/jellyfinApi.js': `export const api = {}
    export const HOME_ROW_ITEM_FIELDS = ''
    export const getServerUrl = () => 'http://server'
    export const getApiKey = () => ''
    export const getUserId = () => 'user-1'`,
  'pages/Details/studioLogos.js': `export const studioLogoIndex = () => ({ byName: new Map(), byNormalizedName: new Map() })`,
  'services/indiearrApi.js': `export const health = async () => false
    export const discover = async () => []`,
  'utils/indieMerge.js': `export const mergeIndieIntoRow = (items) => items
    export const youtubeNetworkItem = () => ({})`,
  'utils/streamarrLibrary.js': `export const isStreamarrLibrary = () => false`,
  'services/libraryScope.js': `export const scopedGetItems = async () => ({ Items: [] })`,
  'services/seerrApi.js': `export default {}`,
  'utils/seerrHomeRows.js': `export const normalizeMediaItem = (item) => item`,
  'services/parentalControls.js': `export const getBlockedRatings = () => []`,
  'services/storage.js': `export const getFromStorage = async () => null
    export const saveToStorage = async () => {}`,
  'utils/collectionRowItems.js': `export const loadCollectionRowItems = async () => []`,
  'services/i18n.js': `export default (text) => text`,
}
registerHooks({
  resolve(spec, context, next) {
    if (spec.startsWith('.') && !/\.m?js$/.test(spec)) spec += '.js'
    return next(spec, context)
  },
  load(url, context, next) {
    const key = Object.keys(STUBS).find((k) => url.endsWith('/src/' + k))
    return key ? { format: 'module', source: STUBS[key], shortCircuit: true } : next(url, context)
  },
})
const {
  blendRecommendations, cachedRowFresh, isRecommendable, pickSeeds, playedKeysOf,
  recommendationCacheKey, seedListsFresh, seedOf, RECOMMENDATION_CACHE_TTL_MS, SEED_LISTS_TTL_MS,
} = await import('./recommendationsFork.js')
const { addDiscoveryRows } = await import('./homeRowsFork.js')
const { forkDefaultHomeRows, withForkDefaults } = await import('./defaultsFork.js')

// Seeds: favorites first, then recent plays, deduped, capped, and only titles Seerr
// can be asked about (a name and a numeric TMDB id).
const movie = (id, tmdb, extra = {}) => ({ Id: id, Type: 'Movie', Name: `Movie ${id}`, ProviderIds: { Tmdb: String(tmdb) }, UserData: {}, ...extra })
const series = (id, tmdb, extra = {}) => ({ Id: id, Type: 'Series', Name: `Series ${id}`, ProviderIds: { Tmdb: String(tmdb) }, UserData: {}, ...extra })
const fav = movie('a', 1, { UserData: { IsFavorite: true, Played: true } })
const seeds = pickSeeds(
  [fav, { Id: 'x', Type: 'Movie', Name: 'No id', ProviderIds: {} }, series('b', 2)],
  [movie('a2', 1), movie('c', 3), { Id: 'e', Type: 'Episode', Name: 'Ep', ProviderIds: { Tmdb: '9' } }, series('d', 4)],
  3,
)
assert.deepEqual(seeds.map((s) => s.key), ['movie:1', 'tv:2', 'movie:3'])
assert.equal(seeds[0].favorite, true)
assert.equal(seeds[0].played, true)
assert.equal(seeds[2].played, true, 'a recent play counts as watched for the subtitle')
assert.equal(seedOf({ Type: 'Movie', Name: '  ', ProviderIds: { Tmdb: '5' } }), null)
assert.deepEqual([...playedKeysOf([movie('a', 1), series('b', 2), { Type: 'Movie', Name: 'No id' }])], ['movie:1', 'tv:2'])

// Candidates: not-in-library only. Available, partial, requested, processing and
// blocklisted stay out on either track, as do adult, metadata-less, seed and played
// titles.
const cand = (id, extra = {}) => ({ id, media_type: 'movie', title: `Title ${id}`, poster_path: '/p.jpg', release_date: '2020-01-01', vote_average: 7, vote_count: 50, ...extra })
assert.equal(isRecommendable(cand(10), new Set()), true)
for (const status of [2, 3, 4, 5, 6]) {
  assert.equal(isRecommendable(cand(10, { mediaInfo: { status } }), new Set()), false, `status ${status} stays out`)
  assert.equal(isRecommendable(cand(10, { mediaInfo: { status: 1, status4k: status } }), new Set()), false, `status4k ${status} stays out`)
}
assert.equal(isRecommendable(cand(10, { mediaInfo: { status: 1 } }), new Set()), true, 'unknown status is not in the library')
assert.equal(isRecommendable(cand(10, { mediaInfo: { status: 7 } }), new Set()), true, 'deleted can be recommended again')
assert.equal(isRecommendable(cand(10), new Set(['movie:10'])), false, 'excluded keys stay out')
assert.equal(isRecommendable(cand(10, { poster_path: null }), new Set()), false, 'no poster, no card')
assert.equal(isRecommendable(cand(10, { title: '' }), new Set()), false)
assert.equal(isRecommendable(cand(10, { release_date: '', vote_count: 0 }), new Set()), false, 'metadata-less stays out')
assert.equal(isRecommendable(cand(10, { adult: true }), new Set()), false)
assert.equal(isRecommendable({ id: 11, media_type: 'person', name: 'Someone', poster_path: '/p.jpg' }, new Set()), false)

// Blending: agreement between seeds beats one seed's lead pick, recommendations
// outrank similar at the same position, excluded titles never land, and the top
// seed is the one that contributed most to the row as drawn.
const seedA = seedOf(fav)
const seedB = seedOf(series('b', 2, { UserData: { Played: true } }))
const shared = cand(20)
const onlyA = cand(21)
const onlyB = { id: 22, media_type: 'tv', name: 'Show 22', poster_path: '/p.jpg', first_air_date: '2021-01-01', vote_average: 7, vote_count: 50 }
const blended = blendRecommendations([
  { seed: seedA, recommendations: [onlyA, shared, cand(1)], similar: [cand(23)] },
  { seed: seedB, recommendations: [onlyB, shared], similar: [] },
], new Set(['movie:1']))
assert.deepEqual(blended.items.map((i) => i.id), [20, 21, 22, 23])
assert.equal(blended.topSeed.key, 'movie:1', 'the favorite seed contributed most')
assert.equal(blendRecommendations([], new Set()).items.length, 0)
assert.equal(blendRecommendations([{ seed: seedA, recommendations: [cand(30, { mediaInfo: { status: 5 } })], similar: [] }], new Set()).items.length, 0)

// Cache: keyed by owner, row, seeds and blocked ratings; fresh only inside the TTL
// and only with items to show.
const key = recommendationCacheKey('server|user-1', 'streamfin_recommended', seeds, [])
assert.notEqual(key, recommendationCacheKey('server|user-2', 'streamfin_recommended', seeds, []), 'another profile, another key')
assert.notEqual(key, recommendationCacheKey('server|user-1', 'streamfin_recommended', seeds.slice(1), []), 'new seeds rebuild')
assert.notEqual(key, recommendationCacheKey('server|user-1', 'streamfin_recommended', seeds, ['R']), 'new blocked ratings rebuild')
const now = 1000000000000
assert.equal(cachedRowFresh({ key, savedAt: now - 1000, items: [{}] }, key, now), true)
assert.equal(cachedRowFresh({ key, savedAt: now - RECOMMENDATION_CACHE_TTL_MS - 1, items: [{}] }, key, now), false)
assert.equal(cachedRowFresh({ key, savedAt: now, items: [] }, key, now), false, 'an empty row is never cached fresh')
assert.equal(cachedRowFresh(null, key, now), false)
assert.equal(seedListsFresh({ at: now - 1000 }, now), true)
assert.equal(seedListsFresh({ at: now - SEED_LISTS_TTL_MS - 1 }, now), false, 'seed reads expire instead of pinning a session')
assert.equal(seedListsFresh(null, now), false)

// Home order: in-progress rows, then the recommendation rows and the layout's
// Since You Watched rows, then Discover with Upcoming last. A disabled Since You
// Watched row (absent from the sections) is not injected back.
const sections = [
  { id: 'resume' }, { id: 'nextup' }, { id: 'latest-media' },
  { id: 'sinceyouwatched1' }, { id: 'sinceyouwatched2' }, { id: 'collections' },
]
addDiscoveryRows(sections)
assert.deepEqual(sections.map((s) => s.id), [
  'resume', 'nextup', 'latest-media',
  'streamfin_recommended', 'streamfin_watch_together', 'streamfin_watch_together_next',
  'sinceyouwatched1', 'sinceyouwatched2',
  'seerr_trending', 'seerr_new_movies', 'seerr_new_series', 'seerr_popular_movies',
  'seerr_popular_series', 'seerr_movie_genres', 'seerr_series_genres', 'seerr_networks',
  'seerr_studios', 'seerr_upcoming_movies', 'seerr_upcoming_series',
  'collections',
])
const noSyw = [{ id: 'resume' }]
addDiscoveryRows(noSyw)
assert.equal(noSyw.some((s) => s.id.indexOf('sinceyouwatched') === 0), false)
assert.equal(noSyw.filter((s) => s.id === 'streamfin_recommended').length, 1, 'injected once')

// Fork defaults: hybrid Since You Watched over recent movies and shows, watched
// titles out, and both rows on for a fresh profile.
const defaults = withForkDefaults({})
assert.equal(defaults.sinceYouWatchedSource, 'hybrid')
assert.equal(defaults.sinceYouWatchedSourceItem, 'recentlyWatched')
assert.equal(defaults.sinceYouWatchedSourceType, 'both')
assert.equal(defaults.sinceYouWatchedIncludeWatched, false)
const rows = forkDefaultHomeRows([
  { id: 'sinceyouwatched1', enabled: false }, { id: 'sinceyouwatched2', enabled: false },
  { id: 'sinceyouwatched3', enabled: false }, { id: 'seerr_trending', enabled: false },
])
assert.deepEqual(rows.map((r) => [r.id, r.enabled]), [
  ['sinceyouwatched1', true], ['sinceyouwatched2', true], ['sinceyouwatched3', false],
  ['seerr_trending', true], ['seerr_new_movies', true], ['seerr_new_series', true],
])
