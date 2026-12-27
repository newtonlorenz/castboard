import {Worker} from 'node:worker_threads';

// Opt-in numeric extension ABI. No imports, memory, tables, globals or start function.
// A separate worker owns CPU time. No JavaScript from the connector is evaluated.
export function transform(bytes, values) {
  if (!(bytes instanceof Uint8Array) || bytes.length>32768 || !Array.isArray(values) ||
      values.length>12 || !values.every(v=>v===null||Number.isFinite(v))) throw new Error('Invalid transform input');
  let i=8;
  while(i<bytes.length) {
    if (![1,3,7,10].includes(bytes[i++])) throw new Error('Only function types, functions, exports and code are allowed');
    let length=0,shift=0;
    for(;;) {
      if (i>=bytes.length || shift>14) throw new Error('Invalid section length');
      const b=bytes[i++];
      length+=(b&127)<<shift;
      if (!(b&128)) break;
      shift+=7;
    }
    i+=length;
    if (i>bytes.length) throw new Error('Truncated transform');
  }
  return new Promise((resolve,reject)=>{
    const task=new Worker(new URL('./transform-worker.js',import.meta.url),{
      workerData:{bytes,values},env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:16,stackSizeMb:2}
    });
    const timer=setTimeout(()=>{reject(new Error('Transform timed out'));void task.terminate();},1000);
    task.once('error',reject);
    task.once('message',result=>{
      if (result.every(v=>v===null||Number.isFinite(v))) resolve(result);
      else reject(new Error('Invalid transform result'));
    });
    task.once('exit',code=>{clearTimeout(timer);if(code) reject(new Error('Transform failed'));});
  });
}
