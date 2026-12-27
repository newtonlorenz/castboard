import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {mapMetrics} from '../src/core/recipes.js';
import {readTextFile} from '../src/core/providers.js';
import {createPlugin} from '../plugins/metrics/plugin.js';

const root = new URL('../examples/connectors/', import.meta.url);
const examples = (await fs.readdir(root, {withFileTypes:true})).filter(entry => entry.isDirectory());
assert.ok(examples.length, 'Expected a connector example');

for (const {name} of examples) {
  test('connector example works as a file, mapping and native scene input — ' + name, async () => {
    assert.match(name, /^[a-z][a-z0-9-]*$/);
    const dir = new URL(name + '/', root);
    const recipe = JSON.parse(await readTextFile(new URL('recipe.json', dir)));
    const fixture = JSON.parse(await readTextFile(new URL('fixture.json', dir)));
    const expected = JSON.parse(await readTextFile(new URL('expected.json', dir)));
    assert.deepEqual(mapMetrics(recipe, fixture), expected);

    const plugin = createPlugin({
      config:{provider:'file-json', path:'fixture.json', recipe},
      context:{configDir:fileURLToPath(dir)}
    });
    const data = await plugin.getData();
    assert.deepEqual(data.metrics.map(({label, value, unit}) => ({label, value, unit})), expected.metrics);
    const scene = plugin.nativeView({data, options:{}});
    assert.equal(scene.lines.length, expected.metrics.length);
    const {stdout} = await promisify(execFile)(process.execPath, ['scripts/maker.mjs', 'preview', fileURLToPath(dir)]);
    const [panel] = JSON.parse(stdout.slice(stdout.indexOf('[')));
    assert.equal(panel.state, 'live');
    assert.deepEqual(panel.lines, scene.lines);
    for (const [i, metric] of expected.metrics.entries()) {
      assert.ok(scene.lines[i].text.startsWith(metric.label + ': '));
      assert.ok(scene.lines[i].text.includes(metric.value === null ? 'Unknown' : metric.value.toFixed(1)));
    }
  });
}
