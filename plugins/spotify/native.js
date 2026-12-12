// The ESP32 receiver stacks each panel's buttons vertically at 44 px.
// Place one button per panel to get a touch grid without a firmware change.
const shorten = (value, limit) => {
  const chars = Array.from(String(value || '').replace(/\s+/g,' ').trim());
  return chars.length > limit ? chars.slice(0,limit-3).join('') + '...' : chars.join('');
};

// The 320 x 240 example leaves 16 characters for the reading on its music
// tile. Keep the next step on the full display, where the receiver wraps text.
const problems = {
  inactive: {tile:'Select speaker', help:'Select this room in Spotify and play a song.'},
  unavailable: {tile:'Room not found', help:'Check the speaker name and select this room in Spotify.'},
  ambiguous: {tile:'Duplicate name', help:'Use a unique speaker name and update Castboard.'},
  restricted: {tile:'Restricted', help:'Check Spotify Premium, app access and speaker support.'},
  auth: {tile:'Link account', help:'On the Castboard server, run\nnpm run account -- spotify-control'},
  'rate-limited': {tile:'Try later', help:'Spotify is busy. Castboard will retry.'},
  offline: {tile:'No connection', help:'Check the server connection. Castboard will retry.'}
};

export function spotifyTile({data, options, bounds}) {
  const limit = Math.max(8, Math.floor(((bounds?.width || 160) - 16) / 10));
  const ready = data.status === 'ready';
  return {
    title: shorten(options.title || 'Spotify', limit),
    ...(options.showControls !== false ? {detail:{
      title:'Spotify', label:'Open Spotify', minWidth:240, minHeight:216, state:{page:'now'}, render:spotifyRemote
    }} : {}),
    lines: [{kind:'small', text:shorten(ready ? data.title || 'Nothing playing' : problems[data.status]?.tile || 'Unavailable', limit)}]
  };
}

async function spotifyRemote({state, width, height, read, register, style}) {
  const {page, offset = 0} = state;
  const panels = [];
  const gap = 6;
  const row = 50;
  const start = height - 3 * row - gap;
  const line = text => ({kind:'small',text});
  function box(id, x, y, w, h, content) {
    panels.push({id, bounds:{x, y, width:w, height:h}, appearance:{...style,padding:2,fontScale:100},
      state:'live', title:'', lines:[], ...content});
  }
  function navigate(page, extra = {}) {
    return {type:'nativeDetail', state: page ? {page, ...extra} : null};
  }
  function buttons(index, entries) {
    const w = Math.floor((width - gap * (entries.length + 1)) / entries.length);
    entries.forEach(([label, target], column) => {
      const id = 'spotify-' + index + '-' + column;
      const x = gap + column * (w + gap);
      if (typeof target === 'string' && data.disabled?.includes(target)) {
        box(id,x,start + index * row,w,48,{lines:[{kind:'muted',text:label}]});
        return;
      }
      const event = 'control:' + id;
      const interaction = typeof target === 'string' ? {type:'action',action:target} : target;
      register(event,interaction);
      box(id, x, start + index * row, w, 48, {
        controls:[{event, label:shorten(label, Math.max(5,Math.floor((w - 16) / 10)))}]
      });
    });
  }
  function heading(title, subtitle) {
    const available = width - 126;
    const limit = Math.floor(available / 10);
    box('speaker',120,6,available,52,{title:shorten(title, limit),lines:[line(shorten(subtitle,limit))]});
  }
  register('back',navigate(page === 'now' ? null : 'now'));
  const list = page === 'playlists';
  const fetchPage = list && !state.library;
  const url = new URL('http://localhost/?playlists=1');
  if (offset) url.searchParams.set('offset',String(offset));
  let data;
  try {
    data = fetchPage ? await read({url}) : await read();
  } catch {
    data = {status:'offline'};
  }
  if (data.status !== 'ready' || !data.controllable || data.stale) {
    heading('Spotify',data.device || 'Disconnected');
    box('status',gap,70,width-2*gap,height-80,{state:'unavailable',
      lines:[line(problems[data.status]?.help || 'Playback unavailable')]});
    return panels;
  }

  if (list) {
    if (fetchPage && !data.playlistsUnavailable && Array.isArray(data.playlists)) {
      // Freeze this page's labels and IDs together across refreshes and confirmations.
      const rows = data.playlists.slice(0,50).filter(p => typeof p?.id === 'string' && p.id && p.id.length <= 128)
        .map(p => ({id:p.id, name:shorten(p.name,60) || 'Untitled playlist'}));
      const next = Number.isSafeInteger(data.nextOffset) && data.nextOffset > offset ? data.nextOffset : null;
      state.library = {rows,next};
    }
    const {rows = [],next = null} = state.library || {};
    const last = Math.max(0,Math.floor((rows.length-1)/2)*2);
    const first = Math.min(state.first || 0,last);
    heading('Playlists',rows.length ? (offset+first+1) + ' - ' + (offset+Math.min(first+2,rows.length)) : data.device);
    if (!rows.length) box('empty',gap,start,width-2*gap,90,{
      lines:[line(state.library ? 'No playlists here' : 'Playlists unavailable')]});
    rows.slice(first,first+2).forEach(({id,name},index) => {
      buttons(index, [[name,{type:'action',action:'playlist',payload:{playlistId:id},afterSuccess:{page:'now'},
        confirmation:'Play ' + name + ' on ' + shorten(data.device,24) + '?'}]]);
    });
    const pages = [];
    const go = first => navigate('playlists',{offset,first,library:state.library});
    if (first > 0) pages.push(['Previous',go(first-2)]);
    else if (offset) pages.push(['Previous',navigate('playlists',{offset:Math.max(0,offset-50),first:48})]);
    if (first < last) pages.push(['Next',go(first+2)]);
    else if (next !== null) pages.push(['Next',navigate('playlists',{offset:next})]);
    if (pages.length) buttons(2,pages);
  } else if (page === 'sound') {
    heading(data.device, data.canVolume && Number.isFinite(data.volume) ? 'Volume ' + data.volume + '%' : 'Playback options');
    if (data.canVolume) buttons(0,[['Volume -','volume-down'],['Volume +','volume-up']]);
    else box('fixed-volume',gap,start,width-2*gap,48,{lines:[line('Use the speaker for volume')]});
    buttons(1, [['Shuffle ' + (data.shuffle ? 'on' : 'off'),'shuffle']]);
    buttons(2, [['Repeat ' + ({context:'all',track:'one'}[data.repeat] || 'off'),'repeat']]);
  } else {
    heading(data.device, data.playing ? 'Playing' : 'Paused');
    const limit = Math.floor((width-2*gap)/10);
    box('track',gap,start,width-2*gap,48,{title:shorten(data.title,limit),lines:[line(shorten(data.artist,limit))]});
    buttons(1, [['Prev','previous'],data.playing ? ['Pause','pause'] : ['Play','play'],['Next','next']]);
    buttons(2, [['Playlists',navigate('playlists')],['Sound',navigate('sound')]]);
  }
  return panels;
}
