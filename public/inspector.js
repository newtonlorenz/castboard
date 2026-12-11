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
    const [health, app, report] = await Promise.all(['admin/health','runtime-config','admin/devices'].map(async path => {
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
        const latest = health.sources.filter(s=>s.id===source).sort((a,b)=>b.attempt-a.attempt)[0];
        const support = view.type==='web-page' ? 'Browser · native placeholder' :
          !view.hasNativeView ? 'Browser · image mode needs renderer' : 'Native view available · check layout in Displays';
        const row = add(section,'article','');
        add(row,'strong',panel.id+' → '+source);
        add(row,'div',support);
        if (latest) {
          add(row,'div','Last read '+time(latest.attempt)+' · last success '+time(latest.success));
          if (latest.failure) add(row,'div','Check '+latest.failure+' in Plugins and test the connection.');
        } else add(row,'div','No data read recorded since startup or settings change.');
      }
      for (const client of health.clients.filter(c=>c.screenId===id)) {
        add(section,'article','Browser '+time(client.lastSeenAt)+' · '+client.panels.map(p=>p.id+' '+p.state).join(', '));
      }
      for (const device of report.devices.filter(d=>d.screenId===id)) {
        add(section,'article',[device.name,'Last request '+time(device.status?.lastSeenAt),...(device.mode==='native'?device.nativeIssues:report.rendererConfigured?[]:['Configure the image renderer'])].join(' · '));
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
