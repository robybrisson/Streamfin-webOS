// Self-check for the profile picker's boot prefetch: both public reads start together, the
// answer is taken once for the server it was asked about, and Plex/Silo are left alone.
//   node src/services/publicServerPrefetch.check.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const src = join(dirname(fileURLToPath(import.meta.url)), '..')
const STUBS = {
  'services/jellyfinApi.js': `
    export const calls = (globalThis.__calls = [])
    export const setServer = (u) => calls.push(['setServer', u])
    export const setServerType = (t) => calls.push(['setServerType', t])
    export const api = {
      getPublicInfo: async () => { calls.push(['info']); return { ServerName: 'Home', Version: '10.11.0', ProductName: 'Jellyfin Server' } },
      getPublicUsers: async () => { calls.push(['users']); return [{ Id: 'gigi-id', Name: 'Gigi', HasPassword: true }] },
    }`,
}
registerHooks({
  load(url, ctx, next) {
    const rel = url.startsWith('file:') ? fileURLToPath(url).slice(src.length + 1) : ''
    if (STUBS[rel]) return { format: 'module', shortCircuit: true, source: STUBS[rel] }
    return next(url, ctx)
  },
})
const { prefetchPublicServer, takePublicServer } = await import('./publicServerPrefetch.js')
const calls = globalThis.__calls

prefetchPublicServer('http://server.test:8096', 'jellyfin')
assert.deepEqual(calls.map((c) => c[0]), ['setServer', 'setServerType', 'info', 'users'],
  'both public reads start together, before anyone waits on either')

assert.equal(takePublicServer('http://elsewhere.test:8096', 'jellyfin'), null, 'another server does not take it')
const answer = await takePublicServer('http://server.test:8096', 'jellyfin')
assert.equal(answer.info.ServerName, 'Home')
assert.deepEqual(answer.publicUsers.map((u) => u.Name), ['Gigi'])
assert.equal(answer.publicUsersFailed, false)
assert.equal(takePublicServer('http://server.test:8096', 'jellyfin'), null, 'taken once only')

calls.length = 0
prefetchPublicServer('http://server.test:32400', 'plex')
prefetchPublicServer('http://server.test:8096', 'silo')
assert.deepEqual(calls, [], 'Plex and Silo profiles are not prefetched this way')

console.log('publicServerPrefetch ok')
