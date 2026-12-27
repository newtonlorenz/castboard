import {mapMetrics, MappingError, validateMetricsRecipe} from './recipes.js';

// Discovery is a convenience. Explicit mappings can address paths outside
// this shortlist, including array indexes. Never guess a key containing ".".
function candidates(payload, recipe) {
  const paths = new Set(recipe?.fields.map(field => field.path));
  const result = [];
  function visit(parent, prefix) {
    if (!parent || typeof parent !== 'object') return;
    for (const [key, value] of Object.entries(parent)) {
      if (result.length >= 25) return;
      if (!/^[\w-]+$/.test(key)) continue;
      const path = prefix ? prefix + '.' + key : key;
      if (path.length > 160) continue;
      if (value !== null && !Number.isFinite(value)) {
        visit(value, path);
      } else if (!paths.has(path)) {
        result.push({path, value});
      }
    }
  }
  visit(payload, '');
  return result;
}

function parse(text, name) {
  try { return JSON.parse(text); }
  catch { throw new Error(name + ' must be valid JSON. Check commas, quotes and brackets.'); }
}

function suggestedLabel(path) {
  const text = path.replace(/[._-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return text ? text[0].toUpperCase() + text.slice(1, 100) : 'Reading';
}

function row(list, name, value) {
  const item = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = name;
  const reading = document.createElement('strong');
  reading.textContent = value;
  item.append(label, reading);
  list.append(item);
  return item;
}

export function mountRecipePreview(input, provider) {
  const box = document.createElement('details');
  box.className = 'recipe-preview';
  // This unnamed field is deliberately outside the saved settings and drafts.
  box.innerHTML = `
    <summary>Build and preview with sample JSON</summary>
    <p id="sample-help">Use synthetic data without secrets. The sample stays in this tab. Adding a field copies its path and label into your draft.</p>
    <label class="field"><span>Sample JSON</span>
      <textarea rows="7" autocomplete="off" spellcheck="false" aria-describedby="sample-help"
        placeholder='{"room":{"temperature":21.5}}'></textarea>
    </label>
    <div class="sample-actions">
      <button type="button" class="button primary" data-preview>Preview sample</button>
      <button type="button" class="button" data-example>Use example</button>
      <button type="button" class="button" data-clear>Clear sample</button>
    </div>
    <p role="status"></p>
    <ul class="sample-readings" aria-label="Mapped readings"></ul>
    <button type="button" class="button" data-download hidden>Download recipe.json</button>
    <div class="sample-options" hidden>
      <h5>Available fields</h5>
      <ul aria-label="Available fields"></ul>
    </div>`;
  const sample = box.querySelector('textarea');
  const example = box.querySelector('[data-example]');
  const check = box.querySelector('[data-preview]');
  const download = box.querySelector('[data-download]');
  const status = box.querySelector('[role=status]');
  const readings = box.querySelector('.sample-readings');
  const options = box.querySelector('.sample-options');
  const choices = options.querySelector('ul');

  function reset() {
    status.textContent = '';
    status.classList.remove('bad');
    download.hidden = true;
    readings.replaceChildren();
    choices.replaceChildren();
    options.hidden = true;
    example.hidden = Boolean(sample.value.trim());
  }

  let writing = false;
  function edit(recipe) {
    writing = true;
    try {
      input.value = recipe.fields.length ? JSON.stringify(recipe, null, 2) : '';
      input.dispatchEvent(new Event('input', {bubbles:true}));
    } finally { writing = false; }
  }

  function removeButton(item, recipe, index) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.textContent = 'Remove';
    button.setAttribute('aria-label', 'Remove ' + recipe.fields[index].path);
    button.onclick = () => {
      recipe.fields.splice(index, 1);
      edit(recipe);
      preview();
      check.focus();
    };
    item.append(button);
  }

  function mappedRow(recipe, index, value) {
    const field = recipe.fields[index];
    const reading = value === null ? 'Unknown' : String(value);
    const item = row(readings, field.path, reading);
    removeButton(item, recipe, index);
    const edits = document.createElement('div');
    edits.className = 'sample-labels';
    for (const [key, title, size] of [['label','Label',100], ['unit','Unit',30]]) {
      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = title;
      const text = document.createElement('input');
      text.type = 'text';
      text.autocomplete = 'off';
      text.setAttribute('aria-label', title + ' for ' + field.path);
      text.maxLength = size;
      text.value = field[key] || '';
      text.onkeydown = event => {
        if (event.key === 'Enter') event.preventDefault();
      };
      text.oninput = () => {
        field[key] = text.value;
        edit(recipe);
        updateStatus(recipe);
      };
      label.append(text);
      edits.append(label);
    }
    item.append(edits);
  }

  function updateStatus(recipe) {
    download.hidden = true;
    try {
      validateMetricsRecipe(recipe);
      download.hidden = false;
      const n = recipe.fields.length;
      status.classList.remove('bad');
      status.textContent = n === 1 ? 'One reading matched.' : n + ' readings matched.';
      if (n === 12) status.textContent += ' This mapping has reached the 12-field limit.';
    } catch (error) {
      status.classList.add('bad');
      status.textContent = error.message;
    }
  }

  function preview() {
    reset();
    try {
      if (!sample.value.trim()) throw new Error('Paste a sample or choose Use example.');
      if (new TextEncoder().encode(sample.value).length > 65536) throw new Error('Use a smaller sample, up to 64 KiB.');
      const payload = parse(sample.value, 'Sample');
      const recipe = input.value.trim() ? parse(input.value, 'Mapping') : undefined;
      if (recipe !== undefined) {
        try {
          const {metrics} = mapMetrics(recipe, payload);
          metrics.forEach(({value}, index) => mappedRow(recipe, index, value));
        } catch (error) {
          if (error instanceof MappingError) {
            const index = error.field - 1;
            const item = row(readings, recipe.fields[index].path, 'Unmatched');
            removeButton(item, recipe, index);
          }
          throw error;
        }
        updateStatus(recipe);
        if (recipe.fields.length === 12) return;
      }
      const fields = candidates(payload, recipe);
      if (!recipe) {
        status.textContent = fields.length ? 'Add a field to start a mapping. You can then change its label and unit.' :
          'No numeric or null fields found. Use numbers without quotes and simple keys with letters, digits, underscores or hyphens.';
      }
      if (fields.length > 24) status.textContent += ' Showing the first 24 available fields.';
      options.hidden = !fields.length;
      for (const {path, value} of fields.slice(0, 24)) {
        const item = row(choices, path, value ?? 'Unknown');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button';
        button.textContent = 'Add';
        button.setAttribute('aria-label', 'Add ' + path);
        button.onclick = () => {
          const next = recipe || {version:'1.0.0', contract:'metrics@1', fields:[]};
          next.fields.push({path, label:suggestedLabel(path)});
          try { validateMetricsRecipe(next); }
          catch (error) {
            next.fields.pop();
            status.textContent = error.message;
            status.classList.add('bad');
            return;
          }
          edit(next);
          preview();
          (choices.querySelector('button') || check).focus();
        };
        item.append(button);
      }
    } catch (error) {
      status.classList.add('bad');
      status.textContent = error.message;
    }
  }

  function clear() {
    sample.value = '';
    reset();
  }
  download.onclick = () => {
    // Export only the reviewed mapping, never the source settings or sample.
    const recipe = JSON.parse(input.value);
    validateMetricsRecipe(recipe);
    const blob = new Blob([JSON.stringify(recipe, null, 2) + '\n'], {type:'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'recipe.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  check.onclick = preview;
  example.onclick = () => {
    sample.value = JSON.stringify({room:{temperature:21.5, humidity:0, battery:null}}, null, 2);
    preview();
  };
  box.querySelector('[data-clear]').onclick = () => { clear(); sample.focus(); };
  sample.oninput = reset;
  input.addEventListener('input', () => { if (!writing) reset(); });
  provider.addEventListener('change', clear);
  input.closest('[data-setting]').after(box);
}
