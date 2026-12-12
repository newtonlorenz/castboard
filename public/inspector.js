const hints = {
  'stale observation':'Reading is stale. Check updatedAt and the producer clock.',
  'timeout':'Request timed out. Check the source and timeout setting.',
  'authorization':'Access denied. Check the provider credentials.',
  'quota':'Provider limit reached. Increase the refresh interval.',
  'provider or schema':'Check the source and its expected data format.',
  'cache write':'Check write permissions for the local cache.'
};
const main = document.querySelector('main');
const status = document.querySelector('[role=status]');
const time = value => value ? new Date(value).toLocaleString() : 'never';
function add(parent, tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}
async function inspect() {
  main.replaceChildren();
  status.textContent = 'Checking…';
  const token = sessionStorage.getItem('castboard-admin-token');
  try {
    const [health, app, report] = await Promise.all(['admin/health','admin/inspector','admin/devices'].map(async path => {
      const response = await fetch('/api/'+path, {cache:'no-store',headers:token ? {Authorization:'Bearer '+token} : {}});
      if (!response.ok) throw new Error();
      return response.json();
    }));
    for (const [id, screen] of Object.entries(app.screens)) {
      const section = add(main,'section','');
      add(section,'h2',screen.title || id);
      for (const panel of screen.panels) {
        const view = app.plugins.find(p=>p.id===panel.plugin);
        const source = panel.source || panel.bindings?.[view?.config?.sourceAlias] || view?.defaultSource || panel.plugin;
        const sources=new Set([source,...Object.values({...view?.bindings,...panel.bindings})]);
        for (const key of sources) {
          for (const value of Object.values(app.plugins.find(p=>p.id===key)?.bindings || {})) sources.add(value);
        }
        const support = !view ? 'Missing plugin · check the panel in Studio' : view.type==='web-page' ? 'Browser · native placeholder' :
          !view.hasNativeView ? 'Browser · image mode needs renderer' : 'Native view available · check layout in Displays';
        const row = add(section,'article','');
        add(row,'strong',panel.id+' → '+source);
        add(row,'div',support);
        for (const key of sources) {
          const latest=health.sources.filter(s=>s.id===key).sort((a,b)=>b.attempt-a.attempt)[0];
          if (latest) {
            add(row,'strong',key);
            if (latest.pending) add(row,'div','Fetching data…');
            add(row,'div','Last read '+time(latest.attempt)+' · last success '+time(latest.success));
            if (latest.failure) {
              add(row,'div',hints[latest.failure] || latest.failure);
              const link = add(row,'a','Configure ' + key);
              link.href = '/admin/plugins?plugin=' + encodeURIComponent(key);
            }
          } else if (app.plugins.find(p=>p.id===key)?.hasData) add(row,'div',key+' · No data read since startup or settings change.');
        }
      }
      for (const client of health.clients.filter(c=>c.screenId===id)) {
        add(section,'article','Browser '+time(client.lastSeenAt)+' · '+client.panels.map(p=>p.id+' '+p.state).join(', '));
      }
      for (const device of report.devices.filter(d=>d.screenId===id)) {
        add(section,'article',[device.name,'Last request '+time(device.status?.lastSeenAt),'Rendered '+time(device.status?.renderedAt),'Receiver acknowledgement '+time(device.status?.acknowledgedAt),...(device.mode==='native'?device.nativeIssues:report.rendererConfigured?[]:['Configure the image renderer'])].join(' · '));
      }
    }
    status.textContent = 'Updated '+time(Date.now())+'. Requests do not confirm physical display output.';
  } catch {
    main.replaceChildren();
    status.textContent = 'Unable to load diagnostics. Sign in through Plugins and retry.';
  }
}
document.querySelector('button').onclick = inspect;
inspect();
