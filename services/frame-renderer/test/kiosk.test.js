import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../../../src/server.js';
import {deviceTokenHash} from '../../../src/core/devices.js';

const enabled=process.env.CASTBOARD_BROWSER_TESTS==='1';
test('pair kiosk, inspect provider, and sign out without displaying secrets',{skip:!enabled,timeout:30000},async t=>{
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CASTBOARD_CHROMIUM_PATH||undefined});
  t.after(()=>browser.close());
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'kiosk-test-'));
  const configPath=path.join(dir,'castboard.config.json');
  const key='synthetic-key-for-this-playwright-run-only';
  const config={
    server:{host:'127.0.0.1',port:8787},branding:{timeZone:'UTC'},
    plugins:{cloud:{type:'cloud-metrics',provider:'demo'},metrics:{provider:'demo'}},
    screens:{home:{path:'/',type:'single',title:'Desk',panels:[{id:'sample',plugin:'metrics',source:'cloud'}]}},
    devices:{desk:{name:'Desk',screenId:'home',mode:'native',width:320,height:240,refreshMs:5000,format:'rgb565',touch:false,allowActions:false,enabled:true,tokenHash:deviceTokenHash(key)}}
  };
  await fs.writeFile(configPath,JSON.stringify(config));
  const app=await createApp({configPath,env:{CASTBOARD_PRIVATE_DISPLAYS:'1'}});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  t.after(async()=>{app.server.closeAllConnections();app.server.close();await app.dispose();await fs.rm(dir,{recursive:true});});
  const base='http://127.0.0.1:'+app.server.address().port;
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(base);
  await page.getByLabel('Display ID').fill('desk');
  await page.getByLabel('Connection key').fill(key);
  await page.getByRole('button',{name:'Open dashboard'}).click();
  await page.locator('.metric-value').waitFor();
  assert.match(await page.locator('.metric-value').innerText(),/21.5/);
  assert.doesNotMatch(await page.content(),new RegExp(key));
  await page.goto(base+'/admin/inspector');
  await page.getByText('sample → cloud').waitFor();
  assert.match(await page.locator('main').innerText(),/last success/);
  await page.goto(base+'/admin/catalog');
  await page.getByRole('searchbox').fill('indoor air');
  await page.getByRole('button',{name:'Add sample to Plugins'}).click();
  await page.waitForURL('**/admin/plugins?plugin=sample-air');
  assert.equal(app.config.plugins['sample-air'].metrics[0].value,600);
  assert.equal(app.config.plugins['sample-air'].recipe.fields[0].path,'air.co2');
  await page.goto(base+'/admin/pair');
  await page.getByText('Forget this browser').click();
  await page.getByText('Pairing cleared.').waitFor();
  assert.equal((await page.request.get(base+'/api/config')).status(),401);
  assert.deepEqual(errors,[]);
});
