// Recipes are data. Only the operator can select a file or a network adapter.
export function validateMetricsRecipe(recipe) {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe) ||
      Object.keys(recipe).some(key => !['version', 'contract', 'fields'].includes(key))) {
    throw new Error('JSON mapping recipe must be an object with only version, contract and fields.');
  }
  const {version, contract, fields} = recipe;
  if (contract !== 'metrics@1' || typeof version !== 'string' || !/^1\.\d+\.\d+$/.test(version)) {
    throw new Error('JSON mapping recipe requires contract metrics@1 and a version string in the form 1.x.x.');
  }
  if (!Array.isArray(fields) || !fields.length || fields.length > 12) {
    throw new Error('JSON mapping recipe requires 1–12 fields.');
  }
  for (const [index, field] of fields.entries()) {
    const name = 'JSON mapping recipe field ' + (index + 1);
    if (!field || typeof field !== 'object' || Array.isArray(field) ||
        Object.keys(field).some(key => !['path', 'label', 'unit'].includes(key))) {
      throw new Error(name + ' must contain only path, label and optional unit.');
    }
    const {path, label, unit = ''} = field;
    if (typeof path !== 'string' || path.length > 160 || !/^[\w-]+(?:\.[\w-]+)*$/.test(path)) {
      throw new Error(name + ' needs a path up to 160 characters, such as room.temperature.');
    }
    if (typeof label !== 'string' || !label.trim() || label.length > 100 || label.includes('${')) {
      throw new Error(name + ' needs a nonempty plain text label up to 100 characters.');
    }
    if (typeof unit !== 'string' || unit.length > 30 || unit.includes('${')) {
      throw new Error(name + ' needs a plain text unit up to 30 characters or no unit.');
    }
  }
}

export function mapMetrics(recipe, payload) {
  validateMetricsRecipe(recipe);
  const metrics = recipe.fields.map(({path, label, unit = ''}) => {
    let value = payload;
    for (const key of path.split('.')) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value,key)) throw new Error('Missing input for '+label);
      value = value[key];
    }
    if (value !== null && !Number.isFinite(value)) throw new Error('Expected number or null for '+label);
    return {label,value,unit};
  });
  return {metrics};
}
