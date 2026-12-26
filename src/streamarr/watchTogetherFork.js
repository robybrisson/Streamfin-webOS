// streamarr-fork: the Watch Together toggle on a movie/series detail page. Marking a title
// puts it in the Jellyfin "Watch Together" collection, and the companion service (port 8905,
// beside Streamarr) keeps watched/resume state in sync between the two profiles it is
// configured for. The service decides who those profiles are: it answers 401 to anyone else,
// and any failure here — unreachable, unauthorized, a bad answer — simply leaves the button
// off the page, so installs without the service see no trace of it.
import $L from '../services/i18n.js'
import { configuredBaseUrl } from '../utils/streamarrJob.js'
import { fetchWithTimeout } from '../utils/fetchTimeout.js'

export const WATCH_TOGETHER_PORT = 8905

const LOAD_TIMEOUT_MS = 6000
// Marking runs an immediate sync on the service before it answers, so it gets longer.
const TOGGLE_TIMEOUT_MS = 15000

// The service's address: the host the Streamarr setting names when one is set (the companion
// services live on that box), else the Jellyfin host, either way on port 8905 — the same
// derivation streamarrApi.js uses for Streamarr itself. The scheme follows the address it
// derived from, never downgrading an https setup to plain http for the token's sake; a
// service that only speaks http then simply doesn't answer and the button stays hidden.
// Empty when neither address is usable.
export const watchTogetherBaseUrl = ({ streamarrBaseUrl, serverUrl } = {}) => {
  const from = configuredBaseUrl(streamarrBaseUrl) || serverUrl || ''
  try {
    const url = new URL(from)
    if (!url.hostname) return ''
    const host = url.hostname.includes(':') && !url.hostname.startsWith('[') ? `[${url.hostname}]` : url.hostname
    return `${url.protocol === 'https:' ? 'https' : 'http'}://${host}:${WATCH_TOGETHER_PORT}`
  } catch (e) {
    return ''
  }
}

// Only a library movie or series can be marked. A title only Seerr or Indiearr knows has no
// Jellyfin item to put in the collection, and an episode/season is covered by marking its show.
export const watchTogetherEligible = (item) =>
  Boolean(item && item.Id && (item.Type === 'Movie' || item.Type === 'Series') &&
    item._seerrMediaId == null && item._seerrImdbId == null && !item._virtual)

// The toggle's state lives on the Details page's `m` as m.watchTogether:
// { itemId, shows, marked, busy }. `baseUrl` and `token` are read live on every call, like
// streamarrApi.js, so a profile switch or a settings change is picked up at once. The token
// is the signed-in profile's Jellyfin token; the service checks it against its two profiles.
export function createWatchTogether({ m, baseUrl, token, paintSoon, toast, fetchImpl }) {
  // fetchWithTimeout stops waiting even where AbortController is missing (older webOS),
  // so a service that accepts and then stalls can't lock the toggle busy forever.
  const doFetch = fetchImpl || fetchWithTimeout

  const request = async (path, { method = 'GET', body, timeoutMs } = {}) => {
    const base = baseUrl()
    const session = token()
    if (!base || !session) return null
    try {
      const response = await doFetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-Emby-Token': session },
        body: body ? JSON.stringify(body) : undefined,
      }, timeoutMs)
      if (!response.ok) return null
      const data = await response.json().catch(() => null)
      return data && typeof data.marked === 'boolean' ? data : null
    } catch (e) {
      return null
    }
  }

  const reset = () => {
    m.watchTogether = null
  }

  // Asked once the record is in. The button joins the row only when the service answers for
  // this profile; until then (and forever, when it doesn't) the row is as it was. `alive`
  // is the page's generation check, so a late answer never lands on the next title.
  const load = (item, alive) => {
    reset()
    if (!watchTogetherEligible(item)) return
    const state = { itemId: item.Id, shows: false, marked: false, busy: false, alive }
    m.watchTogether = state
    request(`/watch-together/${encodeURIComponent(item.Id)}`, { timeoutMs: LOAD_TIMEOUT_MS }).then((data) => {
      if (!data || m.watchTogether !== state || (alive && !alive())) return
      state.shows = true
      state.marked = data.marked
      paintSoon()
    })
  }

  const toggle = async (item) => {
    const state = m.watchTogether
    if (!state || !item || state.itemId !== item.Id || !state.shows || state.busy) return
    state.busy = true
    const wanted = !state.marked
    // Flip the label at once: the service syncs before it answers, and the press should
    // not look ignored meanwhile. A failure flips it back below.
    state.marked = wanted
    paintSoon()
    const data = await request('/watch-together', {
      method: 'POST',
      body: { itemId: item.Id, marked: wanted },
      timeoutMs: TOGGLE_TIMEOUT_MS,
    })
    state.busy = false
    // The page may have moved on (or closed) while the service synced; its answer is
    // still true, but repainting or toasting over another screen would not be.
    if (m.watchTogether !== state || (state.alive && !state.alive())) return
    if (!data) {
      state.marked = !wanted
      paintSoon()
      toast($L('Watch Together is unavailable right now'))
      return
    }
    state.marked = data.marked
    toast(data.marked ? $L('Added to Watch Together') : $L('Removed from Watch Together'))
    paintSoon()
  }

  return { reset, load, toggle }
}
