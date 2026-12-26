// Self-check for the profile picker's list: saved profiles draw instantly with their signed-in
// state, the server's public users merge in behind them with their password state, and nobody
// is listed twice.
//   node src/ui/components/account/loginUsers.check.mjs
import assert from 'node:assert/strict'
import { mergeLoginUsers, savedLoginUsers } from './loginUsers.js'

const accounts = [
  { serverId: 'srv', userId: 'roby-id', username: 'roby', primaryImageTag: 'old-tag', siloAccountId: null },
  { serverId: 'other', userId: 'elsewhere', username: 'Elsewhere', primaryImageTag: null },
]
const publicUsers = [
  { Id: 'roby-id', Name: 'roby', PrimaryImageTag: 'new-tag', HasPassword: true },
  { Id: 'gigi-id', Name: 'Gigi', PrimaryImageTag: 'gigi-tag', HasPassword: true },
  { Id: 'kid-id', Name: 'Kid', PrimaryImageTag: null, HasPassword: false },
]

// Instant list: only this server's saved profile, signed in, before the server answers.
assert.deepEqual(savedLoginUsers(accounts, 'srv', 'jellyfin'), [
  { id: 'roby-id', name: 'roby', imageTag: 'old-tag', hasToken: true, hasPassword: true, plexHome: false, siloAccountId: null },
])
assert.deepEqual(savedLoginUsers(accounts, null, 'jellyfin'), [], 'a just-probed server has nobody saved')
assert.equal(savedLoginUsers(accounts, 'srv', 'plex')[0].plexHome, true, 'a saved Plex profile picks as a Home member before the merge')

// Merged list: roby stays first and signed in (avatar tag refreshed), Gigi is password-required,
// a passwordless public user stays passwordless, and roby is not duplicated from the public list.
const { users, imageTagUpdates } = mergeLoginUsers({
  accounts, serverId: 'srv', serverType: 'jellyfin', publicUsers, homeUsers: [],
})
assert.deepEqual(users.map((u) => [u.name, u.hasToken, u.hasPassword]), [
  ['roby', true, true],
  ['Gigi', false, true],
  ['Kid', false, false],
])
assert.equal(users[0].imageTag, 'new-tag')
assert.deepEqual(imageTagUpdates, [{ serverId: 'srv', userId: 'roby-id', imageTag: 'new-tag' }])

// Server unreachable (no public list): the saved profile still lists, tag kept, nothing to save.
const offline = mergeLoginUsers({ accounts, serverId: 'srv', serverType: 'jellyfin', publicUsers: [], homeUsers: [] })
assert.deepEqual(offline.users.map((u) => u.name), ['roby'])
assert.equal(offline.users[0].imageTag, 'old-tag')
assert.deepEqual(offline.imageTagUpdates, [])

// Plex Home members merge behind saved accounts, PIN state intact, saved member not duplicated.
const plex = mergeLoginUsers({
  accounts, serverId: 'srv', serverType: 'plex', publicUsers: [],
  homeUsers: [
    { id: 'roby-id', name: 'roby', hasPin: true },
    { id: 'gigi-id', name: 'Gigi', hasPin: false },
  ],
})
assert.deepEqual(plex.users.map((u) => [u.name, u.hasToken, u.hasPassword, u.plexHome]), [
  ['roby', true, true, true],
  ['Gigi', false, false, true],
])

console.log('loginUsers ok')
