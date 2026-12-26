// The profile picker's two public reads, started early. With auto login off nobody is signed
// in at boot, so nothing used to ask the server anything until the picker mounted, and then it
// asked one question at a time. Restore now starts both reads in parallel while the app is
// still building its first screen, and the picker takes the answer when it opens. Public
// endpoints only: no token is sent at boot (nobody is signed in yet) and none is kept here.
// One shot and short-lived, so a stale user list is never served twice.
import * as jellyfinApi from './jellyfinApi.js'

const FRESH_MS = 30000
let pending = null

const keyOf = (url, serverType) => `${serverType || 'jellyfin'}|${url || ''}`

// Both answers, whichever way they went: { info, publicUsers, publicUsersFailed }. The caller
// decides what a failure means (saved profiles still list; a swapped Jellyfin/Emby type
// retries the user list once it is known).
export const readPublicServer = (url, serverType) => {
  jellyfinApi.setServer(url)
  jellyfinApi.setServerType(serverType || 'jellyfin')
  return Promise.all([
    jellyfinApi.api.getPublicInfo().catch(() => null),
    jellyfinApi.api.getPublicUsers().then((users) => users || [], () => null),
  ]).then(([info, publicUsers]) => ({
    info,
    publicUsers: publicUsers || [],
    publicUsersFailed: publicUsers === null,
  }))
}

export const prefetchPublicServer = (url, serverType) => {
  const type = serverType || 'jellyfin'
  // Plex and Silo list their profiles another way; the picker asks those itself.
  if (!url || (type !== 'jellyfin' && type !== 'emby')) return
  const key = keyOf(url, type)
  if (pending && pending.key === key && Date.now() - pending.at < FRESH_MS) return
  pending = { key, at: Date.now(), promise: readPublicServer(url, type) }
}

// The prefetched answer for this server, or null when there is none worth using.
export const takePublicServer = (url, serverType) => {
  const key = keyOf(url, serverType)
  if (!pending || pending.key !== key || Date.now() - pending.at >= FRESH_MS) {
    if (pending && Date.now() - pending.at >= FRESH_MS) pending = null
    return null
  }
  const { promise } = pending
  pending = null
  return promise
}
