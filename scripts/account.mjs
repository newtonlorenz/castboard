import http from 'node:http';
import {credentials} from '../src/core/oauth.js';

const [, , provider, operation='login']=process.argv;
const client=credentials(provider);
if (operation==='forget') {
  await client.forget();
  console.log('Local refresh token removed. Restart Castboard and revoke access in the provider account.');
} else if (operation==='login') {
  const flow=client.login();
  const redirect=new URL(flow.redirect);
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    const target=new URL(req.url,redirect);
    if(req.method!=='GET'||req.headers.host!==redirect.host||target.origin!==redirect.origin||target.pathname!==redirect.pathname){
      res.writeHead(404).end();return;
    }
    try {
      await flow.complete(target.searchParams);
      res.end('Connected. Close this tab.');
      clearTimeout(timer);
      server.close();
    } catch {res.writeHead(400).end('Connection failed. Restart the login command.');}
  });
  const timer=setTimeout(()=>{server.close();process.exitCode=1;},300000);
  server.listen(Number(redirect.port),redirect.hostname,()=>console.log('Open on this computer:',flow.url.href));
} else throw new Error('Use login or forget');
