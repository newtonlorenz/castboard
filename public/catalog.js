import {inlineMetrics} from './recipes.js';
const status=document.querySelector('[role=status]');
const main=document.querySelector('main');
const search=document.querySelector('input');
const token=sessionStorage.getItem('castboard-admin-token');
async function request(route,body) {
  const response=await fetch('/api/admin/'+route,{
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{method:'PATCH',body:JSON.stringify(body)}:{})
  });
  if (!response.ok) throw new Error('Refresh the catalog or sign in through Plugins.');
  return response.json();
}
function add(parent,tag,content){
  const element=document.createElement(tag);
  element.textContent=content;
  parent.append(element);
  return element;
}
async function load(){
  const {entries,revision,installed}=await request('recipes');
  function render(){
    main.replaceChildren();
    for(const entry of entries){
      if(!JSON.stringify(entry).toLowerCase().includes(search.value.trim().toLowerCase())) continue;
      const card=add(main,'article','');
      add(card,'h2',entry.title);
      add(card,'small',entry.recipe.contract+' · v'+entry.recipe.version+' · no network access');
      for(const row of entry.metrics) add(card,'strong',(row.value??'—')+' '+row.unit);
      const details=add(card,'details','');
      add(details,'summary','Sample input and mapping');
      add(details,'pre',JSON.stringify({input:entry.fixture,fields:entry.recipe.fields},null,2));
      let id='sample-'+entry.id;
      for(let n=2;installed.includes(id);n++) id='sample-'+entry.id+'-'+n;
      const button=add(card,'button','Add sample to Plugins');
      button.onclick=async()=>{
        button.disabled=true;
        const value={type:'metrics',provider:'inline',displayName:entry.title,metrics:inlineMetrics(entry.metrics),recipe:entry.recipe};
        try {
          const result=await request('configuration',{revision,dryRun:false,operations:[{op:'set',path:'/plugins/'+id,value}]});
          if(result.applied)location.assign('/admin/plugins?plugin='+id);
        } catch(error){status.textContent=error.message;button.disabled=false;}
      };
    }
    status.textContent=main.children.length+' matching recipes';
  }
  search.oninput=render;
  render();
}
load().catch(error=>{status.textContent=error.message;});
