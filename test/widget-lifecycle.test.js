import test from 'node:test';
import assert from 'node:assert/strict';
import { createWidgetContext } from '../public/widget-kit.js';

function context() {
  const plugin = { id: 'clock' };
  return createWidgetContext({ app: { plugins: [plugin] }, screen: {}, plugin, panel: {}, element: {} });
}

test('widget disposal releases late async mounts immediately and exactly once', () => {
  const widget = context();
  const calls = [];
  widget.onDispose(() => calls.push('first'));
  widget.onDispose(() => { calls.push('second'); throw new Error('failed cleanup'); });
  widget.dispose();
  widget.onDispose(() => calls.push('late mount'));
  widget.dispose();
  assert.deepEqual(calls, ['second', 'first', 'late mount']);
  assert.equal(widget.signal.aborted, true);
});

test('an async widget cannot create polling timers after disposal', t => {
  const widget = context();
  widget.dispose();
  let intervals = 0;
  t.mock.method(globalThis, 'setInterval', () => { intervals++; });
  widget.schedule(() => { throw new Error('Disposed widgets must not refresh'); }, 1000);
  assert.equal(intervals, 0);
});

test('a failed poll drops old stale markers unless keepLastGood was requested', async t => {
  let payload;
  t.mock.method(globalThis,'fetch',async () => Response.json(payload));
  for (const keepLastGood of [false,true]) {
    const plugin = {id:'readings'};
    const classes = new Set();
    const element = {
      dataset:{}, removeAttribute() {},
      classList:{add:name => classes.add(name), remove:(...names) => names.forEach(name => classes.delete(name))}
    };
    const widget = createWidgetContext({app:{plugins:[plugin]}, plugin, panel:{options:{keepLastGood}}, element});
    t.after(() => widget.dispose());
    payload = {ok:true,data:{stale:!keepLastGood, metrics:[{value:0}]}};
    const first = await widget.data();
    payload = {ok:false};
    if (keepLastGood) assert.equal(await widget.data(),first);
    else await assert.rejects(widget.data(),/Unable to load/);
    assert.equal(classes.has('widget-stale'),keepLastGood);
    assert.equal(element.dataset.freshness, keepLastGood ? 'stale' : 'unavailable');
    payload = {ok:true,data:{metrics:[{value:1}]}};
    await widget.data();
    assert.equal(element.dataset.freshness,'live');
    assert.equal(classes.has('widget-stale'),false);
  }
});

test('stale age uses the observation, never the latest successful poll', async () => {
  const {staleLabel} = await import('../public/reading-time.js');
  const now = Date.parse('2026-01-03T08:30:00Z');
  const lastSuccess = new Date(now).toISOString();
  const label = ageMs => staleLabel({observedAt:new Date(now - ageMs).toISOString(),lastSuccess},now);
  assert.equal(label(30000),'Stale · under 1m');
  assert.equal(label(300000),'Stale · 5m ago');
  assert.equal(label(7200000),'Stale · 2h ago');
  assert.equal(label(172800000),'Stale · 2d ago');
  assert.equal(label(-1000),'Stale · check clock');
  assert.equal(staleLabel({lastSuccess},now),'Stale · saved copy');
  assert.equal(staleLabel({updatedAt:lastSuccess},now),'Stale · time unknown');
});
