// streamarr-fork: the recommendation Home rows the fork injects — "Recommended for you"
// (blended Seerr/TMDB picks the library doesn't hold yet), the "Watch Together" collection,
// and "Watch together next" (the same blend seeded from recent watches in that collection).
// Seerr is reached only through the Moonbase proxy (services/seerrApi.js), so requests and
// the parental filter follow the signed-in profile; no TMDB key is used on the client.
// Cards are the ordinary Seerr cards (normalizeMediaItem), so opening one lands on the
// Seerr detail page with its Streamarr Play button and Add to library / Request button.
import { api, HOME_ROW_ITEM_FIELDS, getServerUrl, getUserId } from '../services/jellyfinApi.js'
import { scopedGetItems } from '../services/libraryScope.js'
import { byLastPlayedDesc } from '../utils/libraryScopeRules.js'
import seerrApi from '../services/seerrApi.js'
import { normalizeMediaItem } from '../utils/seerrHomeRows.js'
import { MEDIA_STATUS, isNsfw } from '../utils/seerrStatus.js'
import { getBlockedRatings } from '../services/parentalControls.js'
import { getFromStorage, saveToStorage } from '../services/storage.js'
import { loadCollectionRowItems } from '../utils/collectionRowItems.js'

export const RECOMMENDED_ROW_ID = 'streamfin_recommended'
export const WATCH_TOGETHER_ROW_ID = 'streamfin_watch_together'
export const WATCH_TOGETHER_NEXT_ROW_ID = 'streamfin_watch_together_next'
export const FORK_RECOMMENDATION_ROW_IDS = [RECOMMENDED_ROW_ID, WATCH_TOGETHER_ROW_ID, WATCH_TOGETHER_NEXT_ROW_ID]

const WATCH_TOGETHER_NAME = 'Watch Together'
const ROW_SIZE = 20
const SEED_CAP = 6
const JOINT_SEED_CAP = 6
// The blended rows are the expensive read on Home (two Seerr calls per seed), so a built
// row is kept for hours. The seed list is part of the key, so watching something new
// rebuilds the row on the next Home load instead of waiting the cache out.
export const RECOMMENDATION_CACHE_TTL_MS = 8 * 60 * 60 * 1000
const CACHE_STORAGE_KEY = 'streamfin_recommendations_cache_v1'
const CACHE_OWNER_CAP = 4

const itemsOf = (res) => (res && res.Items) || []

// A seed the blend can ask Seerr about: a movie or series with a name and a TMDB id.
// Anything else (no provider id, an episode, a nameless stub) can't seed a row.
export const seedOf = (item, extra = {}) => {
  if (!item || (item.Type !== 'Movie' && item.Type !== 'Series')) return null
  const name = String(item.Name || '').trim()
  const tmdbId = item.ProviderIds && item.ProviderIds.Tmdb
  if (!name || !/^\d+$/.test(String(tmdbId || ''))) return null
  const userData = item.UserData || {}
  return {
    key: `${item.Type === 'Series' ? 'tv' : 'movie'}:${tmdbId}`,
    tmdbId: String(tmdbId),
    mediaType: item.Type === 'Series' ? 'tv' : 'movie',
    name,
    favorite: userData.IsFavorite === true,
    played: userData.Played === true || Boolean(userData.LastPlayedDate) || extra.played === true,
    lastPlayed: userData.LastPlayedDate || extra.lastPlayed || '',
  }
}

// Favorites first (they say the most about taste), then the most recently played, one
// entry per title, capped. `recent` arrives newest first.
export const pickSeeds = (favorites, recent, cap = SEED_CAP) => {
  const seeds = []
  const seen = new Set()
  const take = (item, extra) => {
    if (seeds.length >= cap) return
    const seed = seedOf(item, extra)
    if (!seed || seen.has(seed.key)) return
    seen.add(seed.key)
    seeds.push(seed)
  }
  ;(favorites || []).forEach((item) => take(item))
  ;(recent || []).forEach((item) => take(item, { played: true }))
  return seeds
}

// TMDB keys of everything the profile has played, so a title watched and later removed
// from the library doesn't come back as a recommendation.
export const playedKeysOf = (items) => {
  const keys = new Set()
  ;(items || []).forEach((item) => {
    const seed = seedOf(item)
    if (seed) keys.add(seed.key)
  })
  return keys
}

const candidateKey = (item) => {
  if (!item || !/^\d+$/.test(String(item.id == null ? '' : item.id))) return null
  const mediaType = item.media_type || item.mediaType || (item.title ? 'movie' : 'tv')
  if (mediaType !== 'movie' && mediaType !== 'tv') return null
  return { key: `${mediaType}:${item.id}`, mediaType }
}

// A candidate the row may show: it has the metadata a card needs (a title and a poster,
// and a date or votes behind it), it isn't adult, and Seerr doesn't already hold it —
// available, partially available, requested/processing and blocklisted titles all stay
// out, on either the regular or the 4K track. Seeds, played titles and anything the
// caller excludes (the Watch Together list itself) stay out too.
const DROP_STATUSES = [MEDIA_STATUS.PENDING, MEDIA_STATUS.PROCESSING, MEDIA_STATUS.PARTIALLY_AVAILABLE, MEDIA_STATUS.AVAILABLE, MEDIA_STATUS.BLOCKLISTED]
export const isRecommendable = (item, excludedKeys) => {
  const found = candidateKey(item)
  if (!found) return false
  if (excludedKeys && excludedKeys.has(found.key)) return false
  const title = String(item.title || item.name || '').trim()
  const poster = item.poster_path || item.posterPath
  const dated = item.release_date || item.releaseDate || item.first_air_date || item.firstAirDate
  const votes = item.vote_count != null ? item.vote_count : item.voteCount
  if (!title || !poster || (!dated && !(votes > 0))) return false
  if (isNsfw(item)) return false
  const mediaInfo = item.mediaInfo || {}
  if (DROP_STATUSES.indexOf(mediaInfo.status) >= 0) return false
  if (DROP_STATUSES.indexOf(mediaInfo.status4k) >= 0) return false
  return true
}

const seedWeight = (seed, index) => (seed.favorite ? 1.4 : 1) * Math.pow(0.85, index)
const positionDecay = (position) => 1 / Math.sqrt(position + 1)
const voteBoost = (item) => {
  const average = item.vote_average != null ? item.vote_average : item.voteAverage
  if (!(average > 0)) return 0
  const votes = item.vote_count != null ? item.vote_count : item.voteCount
  const confidence = votes > 0 ? Math.min(1, votes / 100) : 0.5
  return (average / 10) * 0.25 * confidence
}

// One blended row from every seed's Seerr lists. `lists` is [{seed, recommendations,
// similar}] in seed order; a title several seeds point at collects every contribution,
// so agreement between seeds outranks one seed's first pick. Returns the ranked raw
// Seerr items plus the seed that contributed most to the row as drawn, which is the
// seed the subtitle names.
export const blendRecommendations = (lists, excludedKeys, limit = ROW_SIZE) => {
  const byKey = new Map()
  ;(lists || []).forEach(({ seed, recommendations, similar }, seedIndex) => {
    const weight = seedWeight(seed, seedIndex)
    const add = (items, sourceWeight) => {
      ;(items || []).forEach((item, position) => {
        if (!isRecommendable(item, excludedKeys)) return
        const { key } = candidateKey(item)
        const score = weight * sourceWeight * positionDecay(position)
        const entry = byKey.get(key) || { item, score: voteBoost(item), contributions: new Map(), firstSeen: byKey.size }
        entry.score += score
        entry.contributions.set(seed.key, (entry.contributions.get(seed.key) || 0) + score)
        byKey.set(key, entry)
      })
    }
    add(recommendations, 1)
    add(similar, 0.6)
  })
  const ranked = [...byKey.values()]
    .sort((a, b) => b.score - a.score || a.firstSeen - b.firstSeen)
    .slice(0, limit)
  const seedByKey = new Map((lists || []).map(({ seed }) => [seed.key, seed]))
  const totals = new Map()
  ranked.forEach((entry) => {
    entry.contributions.forEach((score, seedKey) => totals.set(seedKey, (totals.get(seedKey) || 0) + score))
  })
  let topSeed = null
  let topScore = -1
  totals.forEach((score, seedKey) => {
    if (score > topScore) {
      topScore = score
      topSeed = seedByKey.get(seedKey) || null
    }
  })
  return { items: ranked.map((entry) => entry.item), topSeed }
}

// The cache is keyed by server and profile, so switching profiles never serves the
// previous profile's row, and by the seed list and blocked ratings it was built under.
export const recommendationCacheKey = (owner, rowId, seeds, blockedRatings) =>
  [owner, rowId, (seeds || []).map((seed) => seed.key).join(','), (blockedRatings || []).join(',')].join('|')

export const cachedRowFresh = (entry, key, now = Date.now()) =>
  Boolean(entry && entry.key === key && entry.savedAt > 0 && now - entry.savedAt < RECOMMENDATION_CACHE_TTL_MS && Array.isArray(entry.items) && entry.items.length)

const ownerKey = () => `${String(getServerUrl() || '').replace(/\/+$/, '')}|${getUserId() || ''}`

const readCache = async () => {
  try {
    const stored = await getFromStorage(CACHE_STORAGE_KEY)
    return stored && typeof stored === 'object' && stored.owners && typeof stored.owners === 'object' ? stored : { owners: {} }
  } catch (e) {
    return { owners: {} }
  }
}

// Writes are serialized: the personal and joint rows build in parallel, and two
// read-modify-writes of the one cache record would otherwise drop each other's row.
let cacheWrite = Promise.resolve()
const writeCacheRow = (owner, rowId, entry) => {
  cacheWrite = cacheWrite.then(async () => {
    try {
      const cache = await readCache()
      const mine = cache.owners[owner] || {}
      mine[rowId] = entry
      mine.savedAt = entry.savedAt
      cache.owners[owner] = mine
      // Keep the cache to the profiles this TV actually uses, newest first.
      const owners = Object.keys(cache.owners).sort((a, b) => (cache.owners[b].savedAt || 0) - (cache.owners[a].savedAt || 0))
      owners.slice(CACHE_OWNER_CAP).forEach((stale) => delete cache.owners[stale])
      await saveToStorage(CACHE_STORAGE_KEY, cache)
    } catch (e) {
      // A row that can't be cached still shows; it just rebuilds next time.
    }
  })
  return cacheWrite
}

// Per-seed Seerr lists, shared while Home loads so the personal and joint rows don't
// ask twice for a seed they have in common. Owner-scoped like the row cache, and
// short-lived: a row rebuilt after its own cache expires must fetch fresh lists,
// and a brief Seerr outage must not pin empty lists for the whole session.
export const SEED_LISTS_TTL_MS = 10 * 60 * 1000
export const seedListsFresh = (entry, now = Date.now()) =>
  Boolean(entry && entry.at > 0 && now - entry.at < SEED_LISTS_TTL_MS)
const seedListsCache = new Map()
const seedLists = (owner, seed) => {
  const key = `${owner}|${seed.key}`
  const held = seedListsCache.get(key)
  if (!seedListsFresh(held)) {
    const read = (fn) => fn(seed.tmdbId, 1).then((res) => (res && res.results) || []).catch(() => [])
    const tv = seed.mediaType === 'tv'
    seedListsCache.set(key, {
      at: Date.now(),
      promise: Promise.all([
        read(tv ? seerrApi.getTvRecommendations : seerrApi.getMovieRecommendations),
        read(tv ? seerrApi.getTvSimilar : seerrApi.getMovieSimilar),
      ]).then(([recommendations, similar]) => ({ seed, recommendations, similar })),
    })
    if (seedListsCache.size > 64) seedListsCache.delete(seedListsCache.keys().next().value)
  }
  return seedListsCache.get(key).promise
}

// Recently played movies and series (episodes folded back to their series), newest
// first. Shared by the personal seeds and the joint row's recent-watch matching.
const recentPlayed = async (limit = 40) => {
  const res = await scopedGetItems(api, {
    SortBy: 'DatePlayed',
    SortOrder: 'Descending',
    Filters: 'IsPlayed',
    Recursive: true,
    IncludeItemTypes: 'Movie,Episode',
    Limit: limit,
    Fields: `${HOME_ROW_ITEM_FIELDS},SeriesId`,
  }, { merge: byLastPlayedDesc }).catch(() => null)
  const raw = itemsOf(res)
  const seriesIds = []
  raw.forEach((item) => {
    if (item.Type === 'Episode' && item.SeriesId && seriesIds.indexOf(String(item.SeriesId)) < 0) seriesIds.push(String(item.SeriesId))
  })
  const seriesById = new Map()
  if (seriesIds.length) {
    const found = await api.getItems({ Ids: seriesIds.join(','), Fields: HOME_ROW_ITEM_FIELDS }).catch(() => null)
    itemsOf(found).forEach((series) => seriesById.set(String(series.Id), series))
  }
  const out = []
  const seen = new Set()
  raw.forEach((item) => {
    const title = item.Type === 'Episode' ? seriesById.get(String(item.SeriesId)) : item
    if (!title || seen.has(String(title.Id))) return
    seen.add(String(title.Id))
    const lastPlayed = (item.UserData && item.UserData.LastPlayedDate) || ''
    out.push(lastPlayed ? { ...title, UserData: { ...(title.UserData || {}), LastPlayedDate: lastPlayed } } : title)
  })
  return out
}

const favoriteTitles = async () => {
  const res = await scopedGetItems(api, {
    Filters: 'IsFavorite',
    Recursive: true,
    IncludeItemTypes: 'Movie,Series',
    Limit: 30,
    Fields: HOME_ROW_ITEM_FIELDS,
  }).catch(() => null)
  return itemsOf(res)
}

const playedTitles = async () => {
  const res = await scopedGetItems(api, {
    Filters: 'IsPlayed',
    Recursive: true,
    IncludeItemTypes: 'Movie,Series',
    Limit: 500,
    Fields: 'ProviderIds,UserData',
  }).catch(() => null)
  return itemsOf(res)
}

// The Watch Together collection, resolved by exact name so no server-specific id is
// baked into the fork. Both Watch Together rows share one read per owner, kept for a
// few minutes so a collection created while the app runs still turns up. Null when
// the server has no such collection.
let collectionCache = { owner: '', promise: null, at: 0 }
export const watchTogetherCollection = () => {
  const owner = ownerKey()
  if (collectionCache.owner !== owner || !collectionCache.promise || Date.now() - collectionCache.at > 5 * 60 * 1000) {
    collectionCache = {
      owner,
      at: Date.now(),
      promise: (async () => {
        const findExact = async (params) => {
          const res = await scopedGetItems(api, {
            IncludeItemTypes: 'BoxSet',
            Recursive: true,
            Fields: HOME_ROW_ITEM_FIELDS,
            ...params,
          }).catch(() => null)
          return itemsOf(res).filter((item) => String(item.Name || '').trim().toLowerCase() === WATCH_TOGETHER_NAME.toLowerCase())
        }
        // Search first; a server whose search doesn't surface the collection still
        // gets one plain sweep of its collections before the row gives up.
        let exact = await findExact({ SearchTerm: WATCH_TOGETHER_NAME, Limit: 50 })
        if (!exact.length) exact = await findExact({ SortBy: 'SortName', Limit: 200 })
        exact.sort((a, b) => (b.ChildCount || 0) - (a.ChildCount || 0))
        return exact[0] || null
      })(),
    }
  }
  return collectionCache.promise
}

const collectionMembers = async (collection, limit = 100) => {
  const res = await api.getItems({
    ParentId: collection.Id,
    Limit: limit,
    Fields: HOME_ROW_ITEM_FIELDS,
  }).catch(() => null)
  return itemsOf(res).filter((item) => String(item.Name || '').trim())
}

// Builds (or reads back) one blended row. `fallback` asks for Trending under a
// "Popular right now" subtitle when there are no seeds or Seerr returns nothing
// usable, which is the cold-start case; the joint row passes no fallback so it never
// duplicates the personal row's Trending list.
const blendedRow = async ({ rowId, seeds, excludedKeys, fallback }) => {
  const owner = ownerKey()
  const key = recommendationCacheKey(owner, rowId, seeds, getBlockedRatings())
  const cache = await readCache()
  const entry = cache.owners[owner] && cache.owners[owner][rowId]
  if (cachedRowFresh(entry, key)) {
    return { items: entry.items, subtitleKind: entry.subtitleKind, seedName: entry.seedName || '' }
  }
  let items = []
  let subtitleKind = 'none'
  let seedName = ''
  if (seeds.length) {
    const lists = await Promise.all(seeds.map((seed) => seedLists(owner, seed)))
    const blended = blendRecommendations(lists, excludedKeys)
    items = blended.items.map(normalizeMediaItem)
    if (items.length && blended.topSeed) {
      subtitleKind = blended.topSeed.played ? 'watched' : 'favorited'
      seedName = blended.topSeed.name
    }
  }
  if (!items.length && fallback) {
    const trending = await seerrApi.trending(1).catch(() => null)
    items = ((trending && trending.results) || [])
      .filter((item) => isRecommendable(item, excludedKeys))
      .slice(0, ROW_SIZE)
      .map(normalizeMediaItem)
    if (items.length) {
      subtitleKind = 'popular'
      seedName = ''
    }
  }
  if (!items.length) return null
  await writeCacheRow(owner, rowId, { key, savedAt: Date.now(), items, subtitleKind, seedName })
  return { items, subtitleKind, seedName }
}

// "Recommended for you": favorites first, then recent plays, not-in-library only.
export const loadRecommendedRow = async () => {
  const [favorites, recent, played] = await Promise.all([favoriteTitles(), recentPlayed(), playedTitles()])
  const seeds = pickSeeds(favorites, recent)
  const excluded = playedKeysOf(played)
  seeds.forEach((seed) => excluded.add(seed.key))
  return blendedRow({ rowId: RECOMMENDED_ROW_ID, seeds, excludedKeys: excluded, fallback: true })
}

// "Watch Together": the collection itself, in its stored order where it has one.
export const loadWatchTogetherRow = async () => {
  const collection = await watchTogetherCollection()
  if (!collection) return null
  const items = await loadCollectionRowItems(api, collection.Id, {
    limit: ROW_SIZE,
    usePlaylistOrder: true,
    sortBy: 'SortName',
    sortOrder: 'Ascending',
    showEpisodes: false,
  }).catch(() => [])
  const named = (items || []).filter((item) => item && String(item.Name || '').trim())
  if (!named.length) return null
  return { items: named, collection: { Id: collection.Id, Name: collection.Name, Type: 'BoxSet' } }
}

// "Watch together next": the same blend seeded from the collection titles watched most
// recently. A collection nothing has been watched from yet seeds from its own titles,
// so the row still reads as more of what the list holds. Titles already on the list,
// already played, or already held/requested in Seerr stay out.
export const loadWatchTogetherNextRow = async () => {
  const collection = await watchTogetherCollection()
  if (!collection) return null
  const [members, recent, played] = await Promise.all([collectionMembers(collection), recentPlayed(100), playedTitles()])
  if (!members.length) return null
  const memberById = new Map(members.map((member) => [String(member.Id), member]))
  const watchedMembers = []
  recent.forEach((title) => {
    const member = memberById.get(String(title.Id))
    if (member && watchedMembers.indexOf(member) < 0) watchedMembers.push(member)
  })
  const seeds = watchedMembers.length
    ? pickSeeds([], watchedMembers, JOINT_SEED_CAP)
    : pickSeeds(members, [], JOINT_SEED_CAP)
  if (!seeds.length) return null
  const excluded = playedKeysOf(played)
  members.forEach((member) => {
    const seed = seedOf(member)
    if (seed) excluded.add(seed.key)
  })
  seeds.forEach((seed) => excluded.add(seed.key))
  const row = await blendedRow({ rowId: WATCH_TOGETHER_NEXT_ROW_ID, seeds, excludedKeys: excluded, fallback: false })
  if (!row) return null
  // Seeds taken from the list itself weren't necessarily watched, so the subtitle says
  // what the row is based on instead of claiming a watch.
  if (!watchedMembers.length) return { ...row, subtitleKind: 'watchTogetherList', seedName: '' }
  return row
}
