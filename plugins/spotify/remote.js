import {escapeHtml} from '/widget-kit.js?v=0.14.2';

const icons = {
  close:'M6 6l12 12M6 18L18 6',
  back:'M15 5l-7 7 7 7', forward:'M9 5l7 7-7 7',
  next:'M19 5v14 M5 5v14l10-7z', previous:'M5 5v14 M19 5v14L9 12z',
  play:'M7 4v16l13-8z', pause:'M7 5h3v14H7zM14 5h3v14h-3z',
  shuffle:'M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3-1 4-3m5-6c1-2 2-3 4-3h3m-3-3 3 3-3 3',
  repeat:'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3',
  minus:'M5 12h14', plus:'M5 12h14M12 5v14',
  speaker:'M4 9v6h4l5 4V5L8 9zM16 9q3 3 0 6m3-9q6 6 0 12',
  lists:'M3 6h17M3 12h9M3 18h7M16 11v9l6-4.5z',
  song:'M9 17V6l11-2v11M9 17a3 2.5 0 1 0-6 0 3 2.5 0 1 0 6 0m11-2a3 2.5 0 1 0-6 0 3 2.5 0 1 0 6 0',
  bars:'M4 10v4M8 5v14m4-11v8m4-13v18m4-12v6'
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${['play','pause','next','previous'].includes(name) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
const time = ms => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2,'0');
const issues = {
  inactive:['Select this speaker','In Spotify, choose this room under Devices and start a song.'],
  unavailable:['Speaker not found','Check the speaker name and select it in Spotify.'],
  ambiguous:['Duplicate speaker names','Give the speaker a unique name and update Castboard.'],
  restricted:['Control unavailable','Check Spotify Premium, app access and speaker support.'],
  auth:['Connect Spotify','On the Castboard server, run'],
  'rate-limited':['Spotify needs a break','Castboard will retry after Spotify’s waiting period.'],
  offline:['No connection','Check the server connection and try again.'],
  setup:['Choose Spotify Connect','Select Spotify Connect or Sample data in Plugins.'],
  pair:['Pair this display','Open the assigned screen on a paired display.'],
  locked:['View only','Enable touch and actions for this display to control playback.'],
  preview:['Studio preview','Playback controls are disabled in Studio.']
};

// The 320 × 240 dashboard leaves about 108 px beside the music icon.
const tileLabels = {
  auth:'Link account', unavailable:'Room not found', inactive:'Select speaker',
  ambiguous:'Duplicate name', restricted:'Restricted', 'rate-limited':'Try later',
  setup:'Set up remote', pair:'Pair display', preview:'Preview'
};

export function mountRemote({element, config, context}) {
  const {plugin, app, signal} = context;
  const preview = location.pathname === '/admin-preview';
  const compatible = plugin.config.remote && context.id === plugin.id && context.source(context.id).id === plugin.id;
  const canTouch = app.device?.touch !== false;
  const paired = !plugin.config.pairedOnly || Boolean(app.device);
  const writable = canTouch && app.device?.allowActions !== false && plugin.config.controllable &&
    config.showControls !== false && !preview && paired;
  let rendered, focusAfterSend, followUp;
  let current, sampleStep, playlist, choice, notice = '', busy = false, loading = false;
  let view = 'player', page = 0, version = 0;
  const pageSize = 3;
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'sp-tile';
  tile.dataset.castboardUi = 'local';
  tile.disabled = !canTouch;
  element.replaceChildren(tile);
  const dialog = document.createElement('dialog');
  dialog.className = 'screen-modal sp-remote';
  dialog.setAttribute('aria-label','Spotify remote');
  document.body.append(dialog);
  context.onDispose(() => {
    clearTimeout(followUp);
    dialog.remove();
  });

  function issue() {
    if (!compatible) return 'setup';
    if (preview) return 'preview';
    if (!paired) return 'pair';
    if (!current) return null;
    if (current.status !== 'ready') return Object.hasOwn(issues,current.status) ? current.status : 'offline';
    if (!writable || !current.controllable) return 'locked';
    return null;
  }

  function drawTile() {
    const error = issue();
    const text = error && !(current && ['locked','preview'].includes(error))
      ? tileLabels[error] || issues[error][0] : current?.title || 'Connecting…';
    const name = current?.device || 'Spotify';
    tile.setAttribute('aria-label','Open Spotify remote · ' + name + ' · ' + text);
    tile.innerHTML = `<span class="sp-symbol">${icon(current?.playing ? 'bars' : 'song')}</span>
      <span class="sp-tile-copy"><span>Spotify${current?.demo ? ' · Demo' : ''}</span><strong>${escapeHtml(text)}</strong><small>${escapeHtml(name)}</small></span>
      ${canTouch ? icon('forward') : ''}`;
  }

  function button(key,label,content,{disabled=false,pressed,local=false} = {}) {
    if (!local && current?.disabled?.includes(key)) disabled = true;
    return `<button type="button" data-key="${key}" aria-label="${escapeHtml(label)}"
      ${key === 'close' ? 'data-castboard-ui="close"' : local ? 'data-castboard-ui="local"' : ''} ${pressed === undefined ? '' : 'aria-pressed="' + pressed + '"'}
      ${disabled || (busy && key !== 'close') ? 'disabled' : ''}>${content}</button>`;
  }
  function header(title) {
    return `<header class="screen-modal-header">
      ${view !== 'player' ? button('back','Back',icon('back'),{local:true}) : icon('speaker')}
      <strong>${escapeHtml(title)}</strong>${current?.demo ? '<small>Demo</small>' : ''}
      ${button('close','Close Spotify',icon('close'),{local:true})}
    </header>`;
  }
  function message(title,hint,canRetry=true,command='') {
    return `<div class="sp-message" role="status"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(hint)}</span>
      ${command ? '<code>' + escapeHtml(command) + '</code>' : ''}
      ${canRetry ? button('retry','Check again','Check again',{local:true}) : ''}</div>`;
  }
  function player() {
    const {title,artist,playing,progressMs,durationMs,volume,canVolume,shuffle,repeat} = current;
    const validTime = Number.isFinite(progressMs) && Number.isFinite(durationMs) && durationMs > 0;
    const progress = validTime ? Math.max(0, Math.min(100, 100 * progressMs / durationMs)) : 0;
    return `<div class="sp-player">
      <div class="sp-track">
        <div class="sp-disc" aria-hidden="true">${icon(playing ? 'bars' : 'song')}</div>
        <div><strong>${escapeHtml(title)}</strong><span role="status">${escapeHtml(busy ? 'Sending…' : notice || artist || 'Spotify')}</span></div>
      </div>
      <div class="sp-timeline">${validTime ? `<span>${time(progressMs)}</span><div><i style="width:${progress}%"></i></div><span>${time(durationMs)}</span>` : ''}</div>
      <div class="sp-transport">
        ${button('shuffle','Shuffle',icon('shuffle'),{pressed:shuffle === true})}
        ${button('previous','Previous track',icon('previous'))}
        ${button(playing ? 'pause' : 'play',playing ? 'Pause' : 'Play',icon(playing ? 'pause' : 'play'))}
        ${button('next','Next track',icon('next'))}
        ${button('repeat','Repeat ' + repeat,icon('repeat') + (repeat === 'track' ? '<b>1</b>' : ''),{pressed:repeat !== 'off'})}
      </div>
      <div class="sp-bottom">
        ${canVolume ? `<div class="sp-volume">${button('volume-down','Volume down',icon('minus'),{disabled:volume <= 0})}
          <span>${icon('speaker')}${escapeHtml(volume)}</span>
          ${button('volume-up','Volume up',icon('plus'),{disabled:volume >= 100})}</div>` : '<span>Use speaker volume</span>'}
        ${button('list','Playlists',icon('lists')+'Playlists',{local:true})}
      </div>
    </div>`;
  }
  function lists() {
    if (loading) return message('Loading playlists…','',false);
    if (!playlist || playlist.playlistsUnavailable) return message('Playlists unavailable','Check Spotify access and try again.');
    const {items, offset, nextOffset} = playlist;
    if (!items.length && nextOffset == null && !offset) return message('No playlists yet','Save a playlist in Spotify first.');
    const start = page * pageSize;
    const visible = items.slice(start,start + pageSize);
    const range = visible.length ? (offset + start + 1) + '–' + (offset + start + visible.length) : 'No results';
    return `<div class="sp-lists"><div class="sp-rows">${visible.map((item,i) => button('choose-'+i,item.name,
      icon('song') + '<span>' + escapeHtml(item.name) + '</span>' + icon('forward'),{local:true})).join('')}</div>
      <div class="sp-pager">${button('earlier','Previous playlists',icon('back'),{local:true,disabled:!page && !offset})}
      <span>${range}</span>
      ${button('later','Next playlists',icon('forward'),{local:true,disabled:start + pageSize >= items.length && nextOffset == null})}</div></div>`;
  }
  function confirm() {
    return `<div class="sp-confirm"><span>Play on ${escapeHtml(current.device)}?</span><strong>${escapeHtml(choice.name)}</strong>
      <div>${button('cancel','Cancel','Cancel',{local:true})}${button('playlist','Play playlist',icon('play') + (busy ? 'Sending…' : 'Play'))}</div></div>`;
  }
  function draw() {
    drawTile();
    if (!dialog.open) return;
    const focused = dialog.contains(document.activeElement) && document.activeElement.dataset.key;
    const problem = issue();
    const name = view === 'list' ? 'Playlists' : view === 'confirm' ? 'Play playlist' : current?.device || 'Spotify';
    let body;
    if (problem === 'auth' && current.demo) body = message(issues.auth[0],'Tap Check again to simulate signing in. No account needed.');
    else if (problem === 'unavailable' && current.demo) body = message(issues.unavailable[0],'Tap Check again to bring the sample speaker back online.');
    else if (problem === 'auth') body = message(...issues.auth,true,'npm run account -- spotify-control');
    else if (problem) body = message(...issues[problem],!['setup','pair','locked','preview','rate-limited'].includes(problem));
    else if (!current) body = message('Connecting…','',false);
    else body = view === 'list' ? lists() : view === 'confirm' ? confirm() : player();
    const html = header(name) + body;
    if (rendered === html) return;
    rendered = html;
    dialog.dataset.view = view;
    dialog.innerHTML = html;
    const key = (!busy && focusAfterSend) || focused;
    if (key) {
      const match = ['play','pause'].includes(key) ? (current?.playing ? 'pause' : 'play') : key;
      const target = [...dialog.querySelectorAll('button:enabled')].find(el => el.dataset.key === match);
      (target || dialog.querySelector('button:enabled'))?.focus({preventScroll:true});
    }
  }
  async function load(offset, lastPage = false, afterSend = false) {
    if ((!afterSend && busy) || (loading && offset === undefined)) return;
    const request = ++version;
    if (offset !== undefined) { loading = true; draw(); }
    try {
      const params = offset === undefined ? {} : {playlists:1,offset};
      if (sampleStep) params.sampleStep = sampleStep;
      const reading = await context.data(params);
      if (request !== version || signal.aborted) return;
      current = element.dataset.freshness === 'stale' ? {status:'offline'} : reading;
      if (offset !== undefined) {
        const items = reading.playlists || [];
        playlist = {items,offset,nextOffset:reading.nextOffset,playlistsUnavailable:reading.playlistsUnavailable};
        page = lastPage ? Math.max(0,Math.ceil(items.length / pageSize) - 1) : 0;
      }
    } catch {
      if (request !== version || signal.aborted) return;
      current = {status:'offline'};
    } finally {
      if (request === version && !signal.aborted) {
        loading = false;
        if (afterSend) busy = false;
        if (issue()) { view='player'; playlist=choice=null; }
        draw();
        if (afterSend) focusAfterSend = null;
      }
    }
  }
  function reset() {
    view = 'player';
    playlist = choice = null;
    notice = '';
    page = 0;
    if (loading) { loading=false; version++; }
  }
  async function send(action) {
    if (busy || !current || issue()) return;
    const extra = action === 'playlist' ? {playlistId:choice.id} : {};
    clearTimeout(followUp);
    busy = true;
    focusAfterSend = action;
    version++;
    notice = '';
    draw();
    try {
      await context.action(action,extra);
    } catch {
      notice = 'Check Spotify before retrying';
    }
    if (signal.aborted) return;
    view = 'player';
    choice = playlist = null;
    await load(undefined,false,true);
    // Spotify can acknowledge before its playback state catches up.
    if (!signal.aborted && !notice && !current?.demo && !issue()) {
      followUp = setTimeout(() => { if (view === 'player') void load(); },1200);
    }
  }
  context.listen(tile,'click',() => {
    reset();
    dialog.dataset.castboardOverlay = `sp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    dialog.showModal();
    draw();
    dialog.querySelector('[data-key="close"]').focus({preventScroll:true});
  });
  context.listen(dialog,'close',() => { reset(); rendered = focusAfterSend = null; dialog.replaceChildren(); });
  context.listen(dialog,'click',event => {
    const key = event.target.closest('button')?.dataset.key;
    if (!key) return;
    if (key === 'close') return dialog.close();
    if (busy) return;
    if (key === 'back' || key === 'cancel') {
      if (view === 'confirm') { view='list'; choice=null; }
      else reset();
    } else if (key === 'retry') {
      if (current?.demo && current.nextSample) sampleStep = current.nextSample;
      return void load(view === 'list' ? playlist?.offset || 0 : undefined);
    } else if (key === 'list') {
      view = 'list';
      return void load(0);
    } else if (key === 'later') {
      if ((page+1)*pageSize >= playlist.items.length) return void load(playlist.nextOffset);
      page++;
    } else if (key === 'earlier') {
      if (!page) return void load(Math.max(0,playlist.offset-50),true);
      page--;
    } else if (key.startsWith('choose-')) {
      choice = playlist.items[page * pageSize + Number(key.slice(7))];
      view = 'confirm';
    } else return void send(key);
    draw();
  });
  drawTile();
  if (compatible && paired && !preview) context.schedule(() => load(),(config.refreshSeconds || 10) * 1000);
}
