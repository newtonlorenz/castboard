// A separate player per installed copy. No Spotify account, network or audio.
const mixes = [
  ['Morning Light', 'A New Morning', 'The Castboard Ensemble'],
  ['Sunday Jazz', 'After the Rain', 'Window Trio'],
  ['Deep Focus', 'Low Orbit', 'Parallel Lines'],
  ['Dinner with Friends', 'A Place at the Table', 'The Long Weekends'],
  ['Evening Acoustic', 'Winding Road', 'June & Co.'],
  ['Coastal Drive', 'Salt Air', 'The Headlands'],
  ['Late Night Piano', 'Still Water', 'The Quiet Hours'],
  ['Kitchen Disco', 'Last Dance', 'The Floorboards']
].map(([name,title,artist],i) => ({id:'mix-' + (i+1), name, title, artist}));

export function createDemo(config) {
  let track = 0, playing = true, volume = 34, shuffle = false, repeat = 'off', progressMs = 74000;
  return {
    async getData({url} = {}) {
      const device = config.deviceName || 'Local speakers';
      // Each tab walks the sample independently. A poll never advances it.
      if (config.demoRecovery) {
        const step = url?.searchParams.get('sampleStep');
        if (step !== 'ready') {
          const linked = step === 'unavailable';
          return {device, demo:true, controllable:false, playing:false,
            status:linked ? 'unavailable' : 'auth', nextSample:linked ? 'ready' : 'unavailable'};
        }
      }
      const song = mixes[track];
      const list = url?.searchParams.get('playlists') === '1';
      return {
        title:song.title, artist:song.artist, album:song.name, artworkUrl:null,
        device, playing, progressMs, durationMs:218000,
        volume, shuffle, repeat, status:'ready', controllable:true, canVolume:true, demo:true,
        updatedAt:new Date().toISOString(),
        ...(list ? {playlists:mixes.map(({id,name}) => ({id,name})), nextOffset:null} : {})
      };
    },
    async action(payload) {
      const action = payload?.action;
      switch (action) {
        case 'previous': case 'next':
          track = (track + mixes.length + (action === 'next' ? 1 : -1)) % mixes.length;
          progressMs = 0;
          break;
        case 'play': case 'pause': case 'toggle':
          playing = action === 'toggle' ? !playing : action === 'play';
          break;
        case 'volume-up': volume = Math.min(100,volume + 5); break;
        case 'volume-down': volume = Math.max(0,volume - 5); break;
        case 'shuffle': shuffle = !shuffle; break;
        case 'repeat': repeat = {off:'context',context:'track',track:'off'}[repeat]; break;
        case 'playlist': {
          const index = mixes.findIndex(mix => mix.id === payload.playlistId);
          if (index < 0) throw new Error('Choose a listed playlist');
          track = index;
          progressMs = 0;
          playing = true;
          break;
        }
        default: throw new Error('Unsupported Spotify action');
      }
      return {accepted:true,action};
    }
  };
}
