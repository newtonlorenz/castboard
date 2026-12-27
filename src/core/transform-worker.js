import {parentPort,workerData} from 'node:worker_threads';
const {instance}=await WebAssembly.instantiate(workerData.bytes,{});
const fn=instance.exports.convert;
if (typeof fn!=='function') throw new Error('Expected convert export');
parentPort.postMessage(workerData.values.map(value=>value===null?null:fn(value)));
