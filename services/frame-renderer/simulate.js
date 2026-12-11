import {chromium} from 'playwright';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import {once} from 'node:events';
import {encodeFrame} from '../../display-adapters/.examples/monochrome/adapter.mjs';

export async function simulate(app,folder,scene) {
  await fs.mkdir(folder);
  const browser=await chromium.launch({headless:true,...(process.env.CASTBOARD_CHROMIUM_PATH?{executablePath:process.env.CASTBOARD_CHROMIUM_PATH}:{})});
  try {
    app.server.listen(0,'127.0.0.1');
    await once(app.server,'listening');
    const origin='http://127.0.0.1:'+app.server.address().port;
    for (const id of ['office','kitchen','small','paper']) {
      const {viewport,path:route}=app.config.screens[id];
      const page=await browser.newPage({viewport,serviceWorkers:'block'});
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      await page.goto(origin+route);
      await page.locator('.metric-value').first().waitFor({timeout:8000});
      await page.evaluate(()=>document.fonts.ready);
      const png=await page.screenshot({path:path.join(folder,id+'.png'),animations:'disabled'});
      if(id==='paper') {
        const {width,height}=viewport;
        const raw=await sharp(png).removeAlpha().raw().toBuffer();
        const data=Buffer.alloc(width*height*2);
        for(let i=0;i<width*height;i++) data.writeUInt16LE(((raw[3*i]&248)<<8)|((raw[3*i+1]&252)<<3)|(raw[3*i+2]>>3),2*i);
        const mono=encodeFrame({data,width,height,format:'rgb565'},{options:{}}).data;
        await fs.writeFile(path.join(folder,'paper.mono1'),mono);
        const gray=Buffer.alloc(width*height);
        for(let i=0;i<gray.length;i++) gray[i]=mono[i>>3]&(128>>(i&7))?255:0;
        await sharp(gray,{raw:{width,height,channels:1}}).png().toFile(path.join(folder,'paper-preview.png'));
      }
      await page.close();
    }
    await fs.writeFile(path.join(folder,'scene.json'),JSON.stringify(scene,null,2));
    const native=await browser.newPage({viewport:{width:scene.width,height:scene.height}});
    await native.evaluate(scene=>{
      document.body.style.background=scene.background;
      for(const panel of scene.panels){
        const {bounds:b,appearance:a}=panel;
        const node=document.createElement('section');
        Object.assign(node.style,{position:'absolute',boxSizing:'border-box',overflow:'hidden',left:b.x+'px',top:b.y+'px',width:b.width+'px',height:b.height+'px',padding:a.padding+'px',background:a.background,color:a.textColor,font:'18px/1.5 sans-serif',whiteSpace:'pre-line'});
        node.textContent=[panel.title,...panel.lines.map(l=>l.text)].join('\n');
        document.body.append(node);
      }
    },scene);
    await native.screenshot({path:path.join(folder,'native.png')});
  } finally {
    await browser.close();
    app.server.close();
    app.server.closeAllConnections();
  }
}
