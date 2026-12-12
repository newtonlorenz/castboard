const form = document.querySelector('form');
const controls = form.querySelector('fieldset');
const input = form.querySelector('input');
const status = form.querySelector('[role=status]');

// Use the real screens at their preset viewport sizes. Keep the result readable
// below each scaled screen, including when a later poll changes its freshness.
const screens = [...document.querySelectorAll('article')].map(article => {
  const frame = article.querySelector('iframe');
  const box = frame.parentElement;
  const caption = article.querySelector('p');
  const link = article.querySelector('a');
  box.style.aspectRatio = frame.width + '/' + frame.height;
  new ResizeObserver(([entry]) => {
    frame.style.transform = 'scale(' + entry.contentRect.width / frame.width + ')';
  }).observe(box);
  let observer;
  frame.addEventListener('load', () => {
    observer?.disconnect();
    const dashboard = frame.contentDocument?.querySelector('#dashboard');
    if (!dashboard) {
      caption.textContent = 'Preview unavailable. Check Diagnostics.';
      return;
    }
    function describe() {
      const reading = dashboard.querySelector('.metric-value');
      const badge = dashboard.querySelector('.record-display .widget-head small');
      const failure = dashboard.querySelector('.metric-unavailable');
      if (failure) caption.textContent = failure.innerText.replace(/\s*\n+\s*/g, ' · ');
      else if (reading) caption.textContent = [reading.textContent, badge?.textContent].filter(Boolean).join(' · ');
      else caption.textContent = 'Waiting for a reading…';
    }
    observer = new MutationObserver(describe);
    observer.observe(dashboard, {childList:true, subtree:true});
    describe();
  });
  return () => {
    caption.textContent = 'Loading…';
    frame.contentWindow.location.replace(link.href + '?sample=' + Date.now());
  };
});

async function sample(update) {
  const previous = document.activeElement;
  controls.disabled = true;
  status.classList.remove('error');
  try {
    const response = await fetch('/api/admin/maker', update && {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(update)
    });
    if (!response.ok) {
      status.classList.add('error');
      status.textContent = response.status === 409
        ? 'The source changed. Restart npm run demo to use the room sample again.'
        : 'Could not load or save the sample. Check Diagnostics and try again.';
      return;
    }
    const {temperature, state} = await response.json();
    input.value = temperature;
    status.textContent = {
      fresh:'The sample uses room.temperature. Readings become stale after five minutes.',
      stale:'The sample is dated two hours earlier. Send a reading to refresh it.',
      missing:'The room.temperature field is missing. Send a reading to restore it.',
      unknown:'The field contains null, so the value is unknown. Send a reading to restore it.'
    }[state];
    for (const refresh of screens) refresh();
  } catch {
    status.classList.add('error');
    status.textContent = 'Cannot reach the sample. Check that npm run demo is still running, then reload.';
  } finally {
    controls.disabled = false;
    if (controls.contains(previous) && document.activeElement === document.body) previous.focus({preventScroll:true});
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  sample({state:event.submitter?.value || 'fresh', temperature:input.valueAsNumber});
});
sample();
