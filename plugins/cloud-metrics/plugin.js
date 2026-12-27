import {fetchJson,readJsonSource} from '../../src/core/providers.js';

import {account} from '../../src/core/oauth.js';

const providers = ['demo','youtube','ga4','spotify-state','nest-chime'];
export function createPlugin({config, context}) {
  const {provider='demo',apiKey,channelId,propertyId} = config;
  const managed = config.managedOAuth===true && ['ga4','spotify-state'].includes(provider);
  const accessToken = provider==='ga4' ? config.analyticsToken : config.spotifyToken;
  if (!providers.includes(provider)) throw new Error('Unsupported metrics provider');
  if (provider==='youtube' && (!apiKey || !/^[\w-]{1,64}$/.test(channelId||''))) throw new Error('Supply a YouTube channel ID and API key');
  if (provider==='ga4' && !/^\d+$/.test(propertyId||'')) throw new Error('Supply a numeric GA4 property ID');
  if (['spotify-state','ga4'].includes(provider) && !managed && !accessToken) throw new Error('Supply a read-only OAuth access token');
  if (provider==='nest-chime' && !config.path) throw new Error('Supply an authorized SDM event file');
  const metric = (label,value,unit='')=>({label,value,unit,warningAbove:null,warningBelow:null,detail:''});
  const count = value=>{
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Provider returned an invalid count');
    return Number(value);
  };
  return {
    id:'cloud-metrics', name:'Cloud metrics', contract:'metrics@1',
    dataSchema:{type:'object',required:['metrics'],properties:{metrics:{type:'array',items:{type:'object',required:['label','value']}}}},
    async getData(){
      const metrics=[];
      const token = managed ? await account(provider==='ga4'?'ga4':'spotify').access() : accessToken;
      const auth = {Authorization:'Bearer '+token};
      if (provider==='youtube') {
        const result = await fetchJson('https://www.googleapis.com/youtube/v3/channels?part=statistics&id='+encodeURIComponent(channelId),
          {redirect:'error',headers:{'X-Goog-Api-Key':apiKey}});
        const stats=result?.items?.[0]?.statistics;
        if (!stats) throw new Error('No public channel statistics returned');
        metrics.push(metric('YouTube views',count(stats.viewCount)));
        if (!stats.hiddenSubscriberCount && stats.subscriberCount!=null) metrics.push(metric('YouTube subscribers (rounded)',count(stats.subscriberCount)));
      } else if (provider==='ga4') {
        const report=await fetchJson('https://analyticsdata.googleapis.com/v1beta/properties/'+propertyId+':runReport',{
          method:'POST',redirect:'error',headers:{...auth,'Content-Type':'application/json'},
          body:JSON.stringify({dateRanges:[{startDate:'yesterday',endDate:'yesterday'}],metrics:[{name:'activeUsers'}]})
        });
        metrics.push(metric('GA4 active users yesterday',report?.rowCount===0 ? 0 : count(report?.rows?.[0]?.metricValues?.[0]?.value)));
      } else if (provider==='spotify-state') {
        const state=await fetchJson('https://api.spotify.com/v1/me/player/currently-playing',{redirect:'error',headers:auth});
        if (state!==null && typeof state?.is_playing!=='boolean') throw new Error('Invalid Spotify response');
        metrics.push(metric('Spotify playing',state===null?null:Number(state.is_playing),'1 yes / 0 no'));
      } else if (provider==='nest-chime') {
        const event=await readJsonSource({provider:'file-json',path:config.path},context);
        const pressed=Date.parse(event?.timestamp);
        if (!event?.resourceUpdate?.events?.['sdm.devices.events.DoorbellChime.Chime'] ||
            !Number.isFinite(pressed) || pressed>Date.now()) throw new Error('Expected a timestamped SDM chime event');
        const when=new Date(pressed).toISOString().slice(0,16).replace('T',' ');
        metrics.push(metric('Doorbell '+when+' UTC',1,'press'));
      } else metrics.push(metric('Room temperature',21.5,'°C'));
      return {metrics,demo:provider==='demo',updatedAt:new Date().toISOString()};
    }
  };
}
