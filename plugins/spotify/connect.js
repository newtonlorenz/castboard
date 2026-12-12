import {account} from '../../src/core/oauth.js';
import {fetchText} from '../../src/core/providers.js';

const actions = new Set(['play','pause','toggle','previous','next','shuffle','repeat','volume-up','volume-down','playlist']);
const repeatModes = ['off','context','track'];
const pageSize = 50;
const lastOffset = 100000;
const playlistId = /^[a-zA-Z0-9]{22}$/;

// Keep the touchscreen and the final preflight check in agreement.
function unavailableControls(playback) {
  const denied = playback.actions?.disallows || {};
  const index = repeatModes.indexOf(playback.repeat_state);
  return Object.entries({
    previous:denied.skipping_prev, next:denied.skipping_next,
    pause:denied.pausing, play:denied.resuming,
    shuffle:typeof playback.shuffle_state !== 'boolean' || denied.toggling_shuffle,
    repeat:index < 0 || (index === 0 ? denied.toggling_repeat_context : denied.toggling_repeat_track)
  }).filter(([,disabled]) => disabled).map(([key]) => key);
}

class PlaybackError extends Error {
  constructor(status, message = 'Spotify control is unavailable. Check the speaker and account in Spotify.') {
    super(message);
    this.status = status;
    this.statusCode = {'rate-limited':429,auth:403,offline:502}[status] || 409;
  }
}

// The browser never supplies a device ID, Spotify URI, HTTP method or endpoint.
export function createConnect({config, normalize, getAccount = () => account('spotify-control')}) {
  const name = typeof config.deviceName === 'string' ? config.deviceName.trim() : '';
  const pages = new Map();
  let retryAt = 0;
  let writing = false;

  async function api(route, method = 'GET', body, retry = true) {
    if (Date.now() < retryAt) throw new PlaybackError('rate-limited');
    let client, token;
    try {
      client = getAccount();
      token = await client.access();
    } catch { throw new PlaybackError('auth'); }
    const {response, text} = await fetchText('https://api.spotify.com/v1/me/' + route, {
      method, redirect:'error',
      headers:{Authorization:'Bearer ' + token, Accept:'application/json', ...(body && {'Content-Type':'application/json'})},
      body:body && JSON.stringify(body)
    }, config.timeoutMs || 8000);
    if (response.status === 401) {
      client.invalidate(token);
      // A stale token can be refreshed once for reads. Never replay a tap.
      if (retry && method === 'GET') return api(route, method, body, false);
      throw new PlaybackError('auth');
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after'));
      retryAt = Date.now() + 1000 * (Number.isFinite(seconds) && seconds > 0 ? seconds : 30);
      throw new PlaybackError('rate-limited');
    }
    if (response.status === 403) throw new PlaybackError('restricted');
    if (!response.ok) throw new PlaybackError('offline');
    return text && method === 'GET' ? JSON.parse(text) : null;
  }

  // Check both endpoints on every action. Spotify can rotate Connect IDs or
  // switch to another room while an old frame is still on the touchscreen.
  async function target() {
    if (!name) throw new PlaybackError('unavailable');
    const list = await api('player/devices');
    const matches = list?.devices?.filter(device => device?.name === name);
    if (!matches?.length) throw new PlaybackError('unavailable');
    if (matches.length !== 1) throw new PlaybackError('ambiguous');
    const [speaker] = matches;
    if (typeof speaker.id !== 'string' || !speaker.id.trim() || speaker.is_restricted !== false ||
        speaker.is_private_session) throw new PlaybackError('restricted');
    if (speaker.is_active !== true) throw new PlaybackError('inactive');
    const playback = await api('player');
    const active = playback?.device;
    if (active?.id !== speaker.id || active.name !== name || active.is_active !== true) throw new PlaybackError('inactive');
    if (active.is_restricted !== false || active.is_private_session) throw new PlaybackError('restricted');
    const volume = active.volume_percent;
    const canVolume = speaker.supports_volume === true && active.supports_volume === true &&
      Number.isInteger(volume) && volume >= 0 && volume <= 100;
    return {playback,canVolume};
  }

  async function browse(offset) {
    if (!Number.isInteger(offset) || offset < 0 || offset > lastOffset) throw new PlaybackError('unavailable');
    const cached = pages.get(offset);
    if (cached?.expires > Date.now()) return cached.data;
    const result = await api('playlists?limit=' + pageSize + '&offset=' + offset);
    if (!Array.isArray(result?.items)) throw new PlaybackError('offline');
    const playlists = result.items.slice(0,pageSize)
      .filter(item => typeof item?.id === 'string' && playlistId.test(item.id) && typeof item.name === 'string')
      .map(({id,name}) => ({id, name:name.slice(0,200)}));
    // Never follow a returned URL. Build the next request against the same fixed origin.
    const nextOffset = result.next && offset + pageSize <= lastOffset ? offset + pageSize : null;
    const data = {playlists,nextOffset,playlistsUnavailable:false};
    pages.delete(offset);
    if (pages.size >= 8) pages.delete(pages.keys().next().value);
    pages.set(offset,{expires:Date.now()+300000,data});
    return data;
  }

  async function getData(request = {}) {
    const params = request.url?.searchParams;
    const wantsPlaylists = params?.get('playlists') === '1';
    const empty = {playlists:[],nextOffset:null,playlistsUnavailable:true};
    try {
      const {playback,canVolume} = await target();
      const data = {...normalize(playback), device:name, status:'ready', controllable:true, canVolume,
        disabled:unavailableControls(playback),
        shuffle:playback.shuffle_state === true, repeat:repeatModes.includes(playback.repeat_state) ? playback.repeat_state : 'off'};
      if (wantsPlaylists) {
        const page = await browse(Number(params.get('offset'))).catch(() => empty);
        Object.assign(data,page);
      }
      return data;
    } catch (error) {
      // Do not leak track details from another room or raw provider errors.
      return {...normalize(null), device:name, status:error instanceof PlaybackError ? error.status : 'offline',
        controllable:false, canVolume:false, shuffle:false, repeat:'off', ...(wantsPlaylists && empty)};
    }
  }

  async function action(payload) {
    const action = payload?.action;
    if (!actions.has(action) || Object.keys(payload).some(key => key !== 'action' && !(action === 'playlist' && key === 'playlistId'))) {
      throw Object.assign(new Error('Unsupported Spotify action'), {statusCode:422});
    }
    if (action === 'playlist') {
      const known = [...pages.values()].some(page => page.expires > Date.now() &&
        page.data.playlists.some(item => item.id === payload.playlistId));
      if (!known) throw new PlaybackError('unavailable','Open Playlists again and choose a playlist.');
    }
    if (writing) throw new PlaybackError('busy');
    writing = true;
    try {
      const {playback,canVolume} = await target();
      let command = action === 'toggle' ? (playback.is_playing ? 'pause' : 'play') : action;
      const params = new URLSearchParams({device_id:playback.device.id});
      if (unavailableControls(playback).includes(command)) throw new PlaybackError('restricted');
      let body;
      if (action === 'playlist') {
        command = 'play';
        body = {context_uri:'spotify:playlist:' + payload.playlistId};
      } else if (action === 'volume-up' || action === 'volume-down') {
        if (!canVolume) throw new PlaybackError('restricted');
        command = 'volume';
        const volume = playback.device.volume_percent + (action === 'volume-up' ? 5 : -5);
        params.set('volume_percent', Math.min(100, Math.max(0,volume)));
      } else if (command === 'shuffle') {
        params.set('state', !playback.shuffle_state);
      } else if (command === 'repeat') {
        const index = repeatModes.indexOf(playback.repeat_state);
        const next = repeatModes[(index+1) % repeatModes.length];
        params.set('state',next);
      }
      const method = command === 'next' || command === 'previous' ? 'POST' : 'PUT';
      await api('player/' + command + '?' + params, method, body);
      return {accepted:true,action};
    } catch (error) {
      throw error instanceof PlaybackError ? error : new PlaybackError('offline');
    } finally { writing = false; }
  }

  function connectionIssue(data) {
    if (data.status === 'ready') return null;
    return ({
      auth:'Authorize Spotify on the server with npm run account -- spotify-control.',
      inactive:'Select this speaker in Spotify and start a song.',
      unavailable:'Check that the configured speaker name matches a device listed in Spotify.',
      ambiguous:'Give the speaker a unique name in Spotify and update the plugin.',
      restricted:'Check Spotify Premium, app permissions and speaker support.',
      'rate-limited':'Spotify has paused requests. Wait before testing again.'
    })[data.status] || 'Unable to reach Spotify. Check the server connection.';
  }
  return {getData,action,connectionIssue};
}
