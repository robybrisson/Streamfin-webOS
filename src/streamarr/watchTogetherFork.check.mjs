// Self-check for the Watch Together toggle: address derivation, who may be marked, and the
// load/toggle round trips against a stubbed service.
//   node --conditions=browser src/streamarr/watchTogetherFork.check.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// i18n pulls in the app's language tables; the toggle only needs $L to pass text through.
registerHooks({
  load(url, context, next) {
    if (url.endsWith('/src/services/i18n.js')) return { format: 'module', source: 'export default (s) => s', shortCircuit: true }
    if (url.endsWith('/src/utils/fetchTimeout.js')) return { format: 'module', source: 'export const fetchWithTimeout = () => Promise.reject(new Error("stubbed"))', shortCircuit: true }
    return next(url, context)
  },
})
const { createWatchTogether, watchTogetherBaseUrl, watchTogetherEligible } = await import('./watchTogetherFork.js')

// The configured Streamarr host wins (the companion services live on that box); without one
// the Jellyfin host is used, on port 8905 either way.
assert.equal(watchTogetherBaseUrl({ streamarrBaseUrl: 'http://192.168.1.102:8902', serverUrl: 'http://192.168.1.101:8096' }), 'http://192.168.1.102:8905')
assert.equal(watchTogetherBaseUrl({ streamarrBaseUrl: '', serverUrl: 'http://192.168.1.101:8096' }), 'http://192.168.1.101:8905')
assert.equal(watchTogetherBaseUrl({ streamarrBaseUrl: 'http://192.168.1.102:8902/', serverUrl: '' }), 'http://192.168.1.102:8905')
// The legacy placeholder Streamarr address counts as unset, like streamarrApi.js treats it,
// so derivation falls back to the Jellyfin host.
assert.equal(watchTogetherBaseUrl({ streamarrBaseUrl: 'http://192.168.1.100:8902', serverUrl: 'http://media.local:8096' }), 'http://media.local:8905')
assert.equal(watchTogetherBaseUrl({ serverUrl: 'http://[fd00::1]:8096' }), 'http://[fd00::1]:8905')
// An https setup is never downgraded to plain http (the request carries the profile token).
assert.equal(watchTogetherBaseUrl({ streamarrBaseUrl: 'https://media.example.com:8902', serverUrl: 'http://192.168.1.101:8096' }), 'https://media.example.com:8905')
assert.equal(watchTogetherBaseUrl({ serverUrl: 'https://media.example.com:8096' }), 'https://media.example.com:8905')
assert.equal(watchTogetherBaseUrl({}), '')
assert.equal(watchTogetherBaseUrl({ serverUrl: 'not a url' }), '')

// Only a library movie or series can be marked.
assert.equal(watchTogetherEligible({ Id: 'a', Type: 'Movie' }), true)
assert.equal(watchTogetherEligible({ Id: 'a', Type: 'Series' }), true)
for (const item of [
  null, {}, { Id: 'a', Type: 'Episode' }, { Id: 'a', Type: 'Season' }, { Id: 'a', Type: 'Person' },
  { Type: 'Movie' }, { Id: 'a', Type: 'Movie', _seerrMediaId: 5 }, { Id: 'a', Type: 'Series', _seerrImdbId: 'tt1' },
  { Id: 'a', Type: 'Series', _virtual: true },
]) assert.equal(watchTogetherEligible(item), false, JSON.stringify(item))

const movie = { Id: 'abc123', Type: 'Movie' }
const harness = (handler) => {
  const m = {}
  const calls = []
  const toasts = []
  let paints = 0
  const wt = createWatchTogether({
    m,
    baseUrl: () => 'http://192.168.1.100:8905',
    token: () => 'profile-token',
    paintSoon: () => { paints++ },
    toast: (text) => toasts.push(text),
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return handler(url, options)
    },
  })
  return { m, wt, calls, toasts, paints: () => paints }
}
const answer = (data, ok = true) => ({ ok, json: async () => data })
const tick = () => new Promise((done) => setTimeout(done, 0))

// A marked title: the button shows once the service answers, carrying the profile token.
{
  const h = harness(async () => answer({ id: movie.Id, marked: true }))
  h.wt.load(movie, () => true)
  assert.equal(h.m.watchTogether.shows, false, 'hidden until the service answers')
  await tick()
  assert.deepEqual(
    { shows: h.m.watchTogether.shows, marked: h.m.watchTogether.marked },
    { shows: true, marked: true },
  )
  assert.equal(h.calls[0].url, 'http://192.168.1.100:8905/watch-together/abc123')
  assert.equal(h.calls[0].options.headers['X-Emby-Token'], 'profile-token')
  assert.equal(h.paints(), 1)
}

// Anyone the service doesn't sync (401), a dead service, and a garbled answer all leave the
// button off the page, with no repaint.
for (const handler of [
  async () => answer({ error: 'unauthorized' }, false),
  async () => { throw new Error('unreachable') },
  async () => answer({ nope: true }),
]) {
  const h = harness(handler)
  h.wt.load(movie, () => true)
  await tick()
  assert.equal(h.m.watchTogether.shows, false)
  assert.equal(h.paints(), 0)
}

// An ineligible title never asks the service at all.
{
  const h = harness(async () => answer({ marked: false }))
  h.wt.load({ Id: 'e1', Type: 'Episode' }, () => true)
  await tick()
  assert.equal(h.m.watchTogether, null)
  assert.equal(h.calls.length, 0)
}

// A late answer for a page that moved on is dropped.
{
  const h = harness(async () => answer({ id: movie.Id, marked: true }))
  h.wt.load(movie, () => false)
  await tick()
  assert.equal(h.m.watchTogether.shows, false)
  assert.equal(h.paints(), 0)
}

// Toggling posts the flipped mark and takes the service's word for the result.
{
  const h = harness(async (url, options) => options.method === 'POST'
    ? answer({ id: movie.Id, marked: true, items: [{ id: movie.Id }] })
    : answer({ id: movie.Id, marked: false }))
  h.wt.load(movie, () => true)
  await tick()
  await h.wt.toggle(movie)
  const post = h.calls[1]
  assert.equal(post.url, 'http://192.168.1.100:8905/watch-together')
  // Exact wire keys: the service reads camelCase itemId and 400s on anything else.
  assert.equal(post.options.body, '{"itemId":"abc123","marked":true}')
  assert.equal(post.options.headers['X-Emby-Token'], 'profile-token')
  assert.equal(h.m.watchTogether.marked, true)
  assert.deepEqual(h.toasts, ['Added to Watch Together'])
}

// A second press while a toggle is in flight doesn't post again; a failed toggle keeps the
// shown state and says so.
{
  let release
  const gate = new Promise((done) => { release = done })
  const h = harness(async (url, options) => {
    if (options.method !== 'POST') return answer({ id: movie.Id, marked: true })
    await gate
    return answer({ error: 'down' }, false)
  })
  h.wt.load(movie, () => true)
  await tick()
  const first = h.wt.toggle(movie)
  const second = h.wt.toggle(movie)
  assert.equal(h.m.watchTogether.marked, false, 'the label flips at once, before the service answers')
  release()
  await Promise.all([first, second])
  assert.equal(h.calls.filter((c) => c.options.method === 'POST').length, 1)
  assert.equal(h.m.watchTogether.marked, true, 'a failed toggle flips the label back')
  assert.equal(h.m.watchTogether.busy, false)
  assert.deepEqual(h.toasts, ['Watch Together is unavailable right now'])
}

// No base address or no token: no call, no button.
{
  const m = {}
  let called = 0
  const wt = createWatchTogether({
    m, baseUrl: () => '', token: () => 'profile-token',
    paintSoon: () => {}, toast: () => {}, fetchImpl: async () => { called++ },
  })
  wt.load(movie, () => true)
  await tick()
  assert.equal(called, 0)
  assert.equal(m.watchTogether.shows, false)
}

// A toggle that lands after the page closed neither toasts nor repaints.
{
  let alive = true
  const h = harness(async (url, options) => options.method === 'POST'
    ? answer({ id: movie.Id, marked: true })
    : answer({ id: movie.Id, marked: false }))
  h.wt.load(movie, () => alive)
  await tick()
  const paintsBefore = h.paints()
  const pending = h.wt.toggle(movie)
  alive = false
  await pending
  assert.deepEqual(h.toasts, [])
  assert.equal(h.paints(), paintsBefore + 1, 'only the immediate flip painted')
}

console.log('watchTogetherFork ok')
