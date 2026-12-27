import {randomBytes} from 'node:crypto';
import {authenticateDevice} from './devices.js';

export function browserSessions() {
  const sessions = new Map();
  const maxAge=86400;
  const cookie = req => /(?:^|; *)castboard_view=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  function issue(req,res,value,seconds) {
    const local=/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host);
    res.setHeader('Set-Cookie','castboard_view='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds+(local?'':'; Secure'));
  }
  return {
    create(req,res,config,id,key){
      const device=authenticateDevice(config,id,'Bearer '+key);
      sessions.delete(cookie(req));
      if (sessions.size>=256) sessions.delete(sessions.keys().next().value);
      const value=randomBytes(32).toString('base64url');
      sessions.set(value,{id,hash:device.tokenHash,expires:Date.now()+maxAge*1000});
      issue(req,res,value,maxAge);
      return config.screens[device.screenId].path;
    },
    get(req,config){
      const value=cookie(req);
      const session=sessions.get(value);
      if (!session) return;
      const device=config.devices?.[session.id];
      if (!device?.enabled || device.tokenHash!==session.hash || session.expires<=Date.now()) {
        sessions.delete(value);
        return;
      }
      return device;
    },
    end(req,res){sessions.delete(cookie(req));issue(req,res,'',0);}
  };
}
