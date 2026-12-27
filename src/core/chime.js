import {fetchJson} from './providers.js';

// Consume a dedicated subscription only. Store a timestamp, never a camera payload.
export async function collectChimes({subscription,device,token,save,request=fetchJson}) {
  if (!/^projects\/[a-z0-9-]+\/subscriptions\/[\w.~%+-]+$/.test(subscription||'') ||
      !/^enterprises\/[\w-]+\/devices\/[\w-]+$/.test(device||'')) throw new Error('Supply subscription and exact SDM device resource names');
  const post=(method,body)=>request('https://pubsub.googleapis.com/v1/'+subscription+':'+method,{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)
  },35000);
  const {receivedMessages=[]}=await post('pull',{maxMessages:10});
  const ackIds=[];
  let newest=0;
  for(const {ackId,message} of receivedMessages){
    if (!ackId) continue;
    const event=JSON.parse(Buffer.from(message.data,'base64').toString('utf8'));
    const time=Date.parse(event.timestamp);
    if (event.resourceUpdate?.name===device && event.resourceUpdate.events?.['sdm.devices.events.DoorbellChime.Chime'] &&
        Number.isFinite(time) && time<=Date.now()) newest=Math.max(newest,time);
    ackIds.push(ackId);
  }
  if (newest) await save({timestamp:new Date(newest).toISOString(),resourceUpdate:{events:{'sdm.devices.events.DoorbellChime.Chime':{}}}});
  if (ackIds.length) await post('acknowledge',{ackIds});
  return ackIds.length;
}
