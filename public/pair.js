const status=document.querySelector('[role=status]');
async function pair(body) {
  try {
    if (!window.isSecureContext) throw new Error();
    const response=await fetch('/api/view-session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    if (!response.ok) throw new Error();
    if (result.path) location.replace(result.path);
    else status.textContent='Pairing cleared.';
  } catch { status.textContent='Use HTTPS or localhost and check the display ID and key.'; }
}
document.querySelector('form').onsubmit=event=>{
  event.preventDefault();
  const fields=new FormData(event.target);
  event.target.reset();
  pair(Object.fromEntries(fields));
};
document.querySelector('#logout').onclick=()=>pair({logout:true});
