// Who the profile picker lists for a server: the accounts saved on this device first (they
// resume with their token), then the server's public users who aren't saved yet (they sign in
// with a password), then any Plex Home members not already listed. Pure, so the picker can
// draw the saved profiles the moment it opens and merge the server's answer in when it lands,
// without the two lists disagreeing about a profile's state.

export const savedLoginUsers = (accounts, serverId, serverType) =>
  (accounts || [])
    .filter((account) => account.serverId === serverId)
    .map((account) => ({
      id: account.userId,
      name: account.username,
      // A Silo profile's picture is looked up by its id, so it only needs a marker.
      imageTag: serverType === 'silo' ? 'silo' : account.primaryImageTag,
      hasToken: true,
      hasPassword: true,
      // A saved Plex account is a Home member until the merge says otherwise, so an
      // always-authenticate pick before the merge opens its PIN screen, not plex.tv sign-in.
      plexHome: serverType === 'plex',
      siloAccountId: account.siloAccountId,
    }))

// The full list once the server has answered, plus the saved avatar tags the server has moved
// on from, for the caller to persist.
export const mergeLoginUsers = ({ accounts, serverId, serverType, publicUsers, homeUsers }) => {
  const users = []
  const byId = {}
  const imageTagUpdates = []
  ;(accounts || []).forEach((account) => {
    if (account.serverId !== serverId) return
    byId[account.userId] = true
    const home = (homeUsers || []).find((u) => u.id === account.userId)
    // The tag saved at sign-in goes stale, so the server's current one wins when it lists this user.
    const listed = (publicUsers || []).find((u) => u.Id === account.userId)
    const imageTag = listed ? listed.PrimaryImageTag || null : serverType === 'silo' ? 'silo' : account.primaryImageTag
    if (listed && imageTag !== (account.primaryImageTag || null)) {
      imageTagUpdates.push({ serverId: account.serverId, userId: account.userId, imageTag })
    }
    users.push({
      id: account.userId,
      name: account.username,
      imageTag,
      hasToken: true,
      hasPassword: home ? home.hasPin : true,
      plexHome: !!home,
      siloAccountId: account.siloAccountId,
    })
  })
  ;(publicUsers || []).forEach((u) => {
    if (byId[u.Id]) return
    byId[u.Id] = true
    users.push({ id: u.Id, name: u.Name, imageTag: u.PrimaryImageTag, hasToken: false, hasPassword: u.HasPassword !== false })
  })
  ;(homeUsers || []).forEach((u) => {
    if (byId[u.id]) return
    byId[u.id] = true
    users.push({ id: u.id, name: u.name, imageTag: 'plex', hasToken: false, hasPassword: u.hasPin, plexHome: true })
  })
  return { users, imageTagUpdates }
}
