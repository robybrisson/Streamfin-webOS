import {getFromStorage, saveToStorage, removeFromStorage} from './storage';
import {platformFetch} from './secureFetch';
import {detectServerType} from '../utils/connectionErrors';

// The earlier Moonfin TV app saved servers under these keys, so an in-place upgrade keeps reading them.
const SERVERS_KEY = 'jellyfin_servers';
const ACTIVE_SERVER_KEY = 'jellyfin_active_server';
const ACTIVE_USER_KEY = 'jellyfin_active_user';
const SWITCHABLE_TYPES = ['jellyfin', 'emby'];

// Saved servers keyed by server id, each holding its users keyed by user id. This module is
// the only writer of the three keys, so the blob and the active ids are kept in memory after
// the first read: on webOS every storage read is a DB8 round trip, and the profile picker used
// to pay for the same blob five times over before it could draw. Callers get a copy, since
// several of them edit the blob and save it back.
const clone = (value) => JSON.parse(JSON.stringify(value));
let serversCache = null;
let serversReading = null;
let activeCache = null;
let activeReading = null;

// For a wipe that bypasses this module (and the checks, which reset storage under it).
export const forgetSavedServersCache = () => {
	serversCache = null;
	serversReading = null;
	activeCache = null;
	activeReading = null;
};

export const getAllServers = () => {
	if (serversCache) return Promise.resolve(clone(serversCache));
	if (!serversReading) {
		serversReading = getFromStorage(SERVERS_KEY).then((serversData) => {
			serversCache = serversData && typeof serversData === 'object' ? serversData : {};
			serversReading = null;
			return clone(serversCache);
		}, (err) => {
			serversReading = null;
			throw err;
		});
	}
	return serversReading.then(clone);
};

const saveServers = async (servers) => {
	const previous = serversCache;
	serversCache = clone(servers);
	// A save storage refused (full, DB8 down) must not live on in memory alone.
	if ((await saveToStorage(SERVERS_KEY, servers)) === false) serversCache = previous;
};

const readActiveIds = () => {
	if (activeCache) return Promise.resolve({ ...activeCache });
	if (!activeReading) {
		activeReading = Promise.all([getFromStorage(ACTIVE_SERVER_KEY), getFromStorage(ACTIVE_USER_KEY)])
			.then(([serverId, userId]) => {
				activeCache = { serverId: serverId || null, userId: userId || null };
				activeReading = null;
				return { ...activeCache };
			}, (err) => {
				activeReading = null;
				throw err;
			});
	}
	return activeReading.then((ids) => ({ ...ids }));
};

const saveActiveIds = async (serverId, userId) => {
	const previous = activeCache;
	activeCache = { serverId: serverId || null, userId: userId || null };
	const saved = await Promise.all([
		serverId ? saveToStorage(ACTIVE_SERVER_KEY, serverId) : removeFromStorage(ACTIVE_SERVER_KEY),
		userId ? saveToStorage(ACTIVE_USER_KEY, userId) : removeFromStorage(ACTIVE_USER_KEY)
	]);
	if (saved.indexOf(false) >= 0) activeCache = previous;
};

// Whether a saved entry is a profile of the same Silo household as `self` (itself included): on the same server, the
// same account, or the same token (profiles saved before their account was, share it). Sign Out removes the household
// together, and ending the login needs every profile holding its token gone.
export const sameSiloHousehold = (entry, self, token = self?.accessToken) => Boolean(self) && self.serverType === 'silo' &&
	entry.serverId === self.serverId &&
	((Boolean(self.siloAccountId) && entry.siloAccountId === self.siloAccountId) ||
		(Boolean(token) && entry.accessToken === token));

// The type a saved Jellyfin or Emby server reports now, which differs from the stored one when another server took
// over its address or it was saved wrong. Waits two seconds at most and otherwise keeps the stored type, though an
// answer that comes later is still saved for next time.
export const checkServerType = (serverId, url, storedType) => {
	if (!SWITCHABLE_TYPES.includes(storedType) || !url) return Promise.resolve(storedType);
	const check = platformFetch(`${url}/System/Info/Public`, {}, 10000)
		.then((response) => (response.ok ? response.json() : null))
		.then(async (info) => {
			const detected = info && detectServerType(info.ProductName, info.Version);
			if (!SWITCHABLE_TYPES.includes(detected) || detected === storedType) return storedType;
			const servers = await getAllServers();
			if (servers[serverId]) {
				servers[serverId].serverType = detected;
				await saveServers(servers);
			}
			return detected;
		})
		.catch(() => storedType);
	return Promise.race([check, new Promise((resolve) => setTimeout(() => resolve(storedType), 2000))]);
};

// One entry for each user on each server.
const allFrom = (serversData) => {
	const result = [];

	for (const serverId in serversData) {
		if (Object.prototype.hasOwnProperty.call(serversData, serverId)) {
			const server = serversData[serverId];
			const users = server.users || {};

			for (const userId in users) {
				if (Object.prototype.hasOwnProperty.call(users, userId)) {
					const user = users[userId];
					result.push({
						id: serverId,
						name: server.name,
						url: server.url,
						serverType: server.serverType || 'jellyfin',
						serverId: serverId,
						userId: userId,
						username: user.username,
						accessToken: user.accessToken,
						primaryImageTag: user.primaryImageTag || null,
						plexToken: user.plexToken || null,
						siloAccountId: user.siloAccountId || null,
						siloHasPin: user.siloHasPin === true,
						machineId: server.machineId || null,
						candidateAddresses: server.candidateAddresses || null,
						addedDate: server.addedDate,
						lastConnected: user.lastConnected,
						connected: user.connected
					});
				}
			}
		}
	}

	return result;
};

export const getAllServersArray = async () => allFrom(await getAllServers());

const uniqueFrom = (servers) => {
	const result = [];

	for (const serverId in servers) {
		if (Object.prototype.hasOwnProperty.call(servers, serverId)) {
			const server = servers[serverId];
			const userCount = Object.keys(server.users || {}).length;

			result.push({
				id: serverId,
				serverId: serverId,
				name: server.name,
				url: server.url,
				serverType: server.serverType || 'jellyfin',
				version: server.version || null,
				machineId: server.machineId || null,
				candidateAddresses: server.candidateAddresses || null,
				addedDate: server.addedDate,
				userCount: userCount
			});
		}
	}

	return result;
};

export const getUniqueServers = async () => uniqueFrom(await getAllServers());

const activeFrom = (servers, activeServerId, activeUserId) => {
	if (!activeServerId || !activeUserId) {
		return null;
	}

	const server = servers[activeServerId];

	if (!server || !server.users || !server.users[activeUserId]) {
		return null;
	}

	const user = server.users[activeUserId];

	return {
		id: activeServerId,
		name: server.name,
		url: server.url,
		serverType: server.serverType || 'jellyfin',
		serverId: activeServerId,
		userId: activeUserId,
		username: user.username,
		accessToken: user.accessToken,
		plexToken: user.plexToken || null,
		siloAccountId: user.siloAccountId || null,
		siloHasPin: user.siloHasPin === true,
		machineId: server.machineId || null,
		candidateAddresses: server.candidateAddresses || null,
		addedDate: server.addedDate,
		lastConnected: user.lastConnected,
		connected: user.connected
	};
};

export const getActiveServer = async () => {
	const [servers, ids] = await Promise.all([getAllServers(), readActiveIds()]);
	return activeFrom(servers, ids.serverId, ids.userId);
};

// Everything the sign-in screens and the account menu read, from one storage read of each key
// (and none at all once cached) instead of five overlapping ones.
export const getServersSnapshot = async () => {
	const [servers, ids] = await Promise.all([getAllServers(), readActiveIds()]);
	return {
		all: allFrom(servers),
		unique: uniqueFrom(servers),
		active: activeFrom(servers, ids.serverId, ids.userId),
		activeServerId: ids.serverId
	};
};

export const updateServer = async (serverId, updates, userId, userUpdates) => {
	const servers = await getAllServers();
	const server = servers[serverId];

	if (!server) {
		return false;
	}

	if (updates) {
		for (const key in updates) {
			if (Object.prototype.hasOwnProperty.call(updates, key) && key !== 'id' && key !== 'users') {
				server[key] = updates[key];
			}
		}
	}

	if (userId && userUpdates && server.users[userId]) {
		for (const userKey in userUpdates) {
			if (Object.prototype.hasOwnProperty.call(userUpdates, userKey) && userKey !== 'userId') {
				server.users[userId][userKey] = userUpdates[userKey];
			}
		}
	}

	await saveServers(servers);
	return true;
};

export const setActiveServer = async (serverId, userId) => {
	const servers = await getAllServers();
	const server = servers[serverId];

	if (!server || !server.users[userId]) {
		return false;
	}

	await saveActiveIds(serverId, userId);

	await updateServer(serverId, null, userId, {
		lastConnected: new Date().toISOString()
	});

	return true;
};

// A Silo login with no profile picked yet: its server is the one in use, with nobody signed in.
export const setServerWithoutUser = async (serverId) => {
	await saveActiveIds(serverId, null);
};

export const getActiveServerId = async () => (await readActiveIds()).serverId;

export const addServer = async (serverUrl, serverName, userId, username, accessToken, primaryImageTag, serverType = null, serverVersion = null) => {
	const servers = await getAllServers();

	let existingServerId = null;
	for (const sId in servers) {
		if (Object.prototype.hasOwnProperty.call(servers, sId) && servers[sId].url === serverUrl) {
			existingServerId = sId;
			break;
		}
	}

	let serverId = existingServerId;

	if (!serverId) {
		serverId = 'server_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
		servers[serverId] = {
			id: serverId,
			name: serverName,
			url: serverUrl,
			serverType: serverType || 'jellyfin',
			version: serverVersion || null,
			addedDate: new Date().toISOString(),
			users: {}
		};
	} else {
		// Signing in again found out what the server is now, which can be Emby where Jellyfin was saved or the
		// other way around. An entry that predates serverType is filled in.
		const stored = servers[serverId].serverType;
		servers[serverId].serverType = SWITCHABLE_TYPES.includes(stored) && SWITCHABLE_TYPES.includes(serverType)
			? serverType
			: stored || serverType || 'jellyfin';
		if (serverVersion) servers[serverId].version = serverVersion;
	}

	servers[serverId].users[userId] = {
		userId: userId,
		username: username,
		accessToken: accessToken,
		primaryImageTag: primaryImageTag || null,
		lastConnected: new Date().toISOString(),
		connected: true,
		addedDate: new Date().toISOString()
	};

	await saveServers(servers);

	const activeIds = await readActiveIds();

	if (!activeIds.serverId || !activeIds.userId) {
		await setActiveServer(serverId, userId);
	}

	return {
		id: serverId,
		serverId: serverId,
		userId: userId,
		name: serverName,
		url: serverUrl,
		username: username,
		accessToken: accessToken
	};
};

// Removes one user, or the whole server when no user is given. keepServer leaves the server saved when its last
// user goes, as signing out does.
export const removeServer = async (serverId, userId, {keepServer = false} = {}) => {
	const servers = await getAllServers();

	if (!servers[serverId]) {
		return false;
	}

	if (userId && servers[serverId].users[userId]) {
		delete servers[serverId].users[userId];

		const remainingUsers = Object.keys(servers[serverId].users);
		if (remainingUsers.length === 0 && !keepServer) {
			delete servers[serverId];
		}
	} else {
		delete servers[serverId];
	}

	await saveServers(servers);

	const activeIds = await readActiveIds();

	if (activeIds.serverId === serverId && (!userId || activeIds.userId === userId)) {
		let firstServer = null;
		let firstUser = null;

		for (const sId in servers) {
			if (Object.prototype.hasOwnProperty.call(servers, sId)) {
				for (const uId in servers[sId].users) {
					if (Object.prototype.hasOwnProperty.call(servers[sId].users, uId)) {
						firstServer = sId;
						firstUser = uId;
						break;
					}
				}
				if (firstServer) break;
			}
		}

		if (firstServer && firstUser) {
			await setActiveServer(firstServer, firstUser);
		} else {
			await saveActiveIds(null, null);
		}
	}

	return true;
};

export const hasMultipleServers = async () => {
	const servers = await getAllServers();
	const serverCount = Object.keys(servers).length;
	return serverCount > 1;
};

export const getTotalUserCount = async () => {
	const servers = await getAllServers();
	let count = 0;

	for (const serverId in servers) {
		if (Object.prototype.hasOwnProperty.call(servers, serverId) && servers[serverId].users) {
			count += Object.keys(servers[serverId].users).length;
		}
	}

	return count;
};
