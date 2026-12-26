// Self-check for the saved-servers snapshot: one read of each storage key serves the whole
// sign-in path, later reads come from memory, and writes through the manager stay coherent.
// On webOS each storage read is a DB8 round trip, so the count is the point.
//   node src/services/multiServerManager.check.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const src = join(dirname(fileURLToPath(import.meta.url)), '..')
const STUBS = {
  'services/storage.js': `
    const data = (globalThis.__storage = {})
    export const reads = (globalThis.__reads = [])
    export const getFromStorage = async (k) => { reads.push(k); return k in data ? JSON.parse(data[k]) : null }
    export const saveToStorage = async (k, v) => { data[k] = JSON.stringify(v) }
    export const removeFromStorage = async (k) => { delete data[k] }`,
  'services/secureFetch.js': `export const platformFetch = async () => ({ ok: false })`,
  'utils/connectionErrors.js': `export const detectServerType = () => null`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if ((spec.startsWith('.') || spec.startsWith('file:')) && !/\.(m?js|json)$/.test(spec)) spec += '.js'
    return next(spec, ctx)
  },
  load(url, ctx, next) {
    const rel = url.startsWith('file:') ? fileURLToPath(url).slice(src.length + 1) : ''
    if (STUBS[rel]) return { format: 'module', shortCircuit: true, source: STUBS[rel] }
    return next(url, ctx)
  },
})
const msm = await import('./multiServerManager.js')
const reads = globalThis.__reads
const data = globalThis.__storage

data.jellyfin_servers = JSON.stringify({
  srv: {
    id: 'srv', name: 'Home', url: 'http://server.test:8096', serverType: 'jellyfin', version: '10.11.0',
    users: { 'roby-id': { userId: 'roby-id', username: 'roby', accessToken: 'tok', primaryImageTag: 'tag' } },
  },
})
data.jellyfin_active_server = JSON.stringify('srv')
data.jellyfin_active_user = JSON.stringify('roby-id')

const snap = await msm.getServersSnapshot()
assert.deepEqual(reads.slice().sort(), ['jellyfin_active_server', 'jellyfin_active_user', 'jellyfin_servers'],
  'one read of each key for all + unique + active')
assert.deepEqual(snap.all.map((e) => e.username), ['roby'])
assert.deepEqual(snap.unique.map((e) => e.serverId), ['srv'])
assert.equal(snap.active.userId, 'roby-id')
assert.equal(snap.activeServerId, 'srv')

reads.length = 0
await msm.getServersSnapshot()
await msm.getAllServersArray()
await msm.getUniqueServers()
await msm.getActiveServer()
assert.equal(await msm.getActiveServerId(), 'srv')
assert.deepEqual(reads, [], 'the picker path re-reads nothing from storage')

// Callers edit the blob they were handed; the cache must not see it until they save.
const blob = await msm.getAllServers()
blob.srv.users['roby-id'].username = 'mutated'
assert.equal((await msm.getActiveServer()).username, 'roby')

// A write through the manager is what later reads see, still without touching storage.
await msm.updateServer('srv', null, 'roby-id', { primaryImageTag: 'new-tag' })
assert.equal((await msm.getAllServersArray())[0].primaryImageTag, 'new-tag')
assert.deepEqual(reads, [])
assert.equal(JSON.parse(data.jellyfin_servers).srv.users['roby-id'].primaryImageTag, 'new-tag', 'and it persisted')

await msm.setServerWithoutUser('srv')
assert.equal(await msm.getActiveServer(), null)
assert.equal(await msm.getActiveServerId(), 'srv')
assert.deepEqual(reads, [])

console.log('multiServerManager ok')
