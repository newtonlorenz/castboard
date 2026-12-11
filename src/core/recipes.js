// Recipes are data. Only the operator can select a file or a network adapter.
export function mapMetrics(recipe, payload) {
  const {version, contract, fields} = recipe;
  if (contract !== 'metrics@1' || !/^1\.\d+\.\d+$/.test(version) ||
      !Array.isArray(fields) || !fields.length || fields.length > 12 ||
      Object.keys(recipe).some(key=>!['version','contract','fields'].includes(key))) {
    throw new Error('Expected metrics@1 recipe version 1.x.x with 1–12 fields');
  }
  const metrics = fields.map(field => {
    if (!field || Object.keys(field).some(k=>!['path','label','unit'].includes(k))) throw new Error('Unsupported mapping property');
    const {path,label,unit=''}=field;
    if (typeof path !== 'string' || path.length > 160 || !/^[\w-]+(?:\.[\w-]+)*$/.test(path) ||
        [label,unit].some(s=>typeof s==='string' && s.includes('${')) || typeof label !== 'string' || !label.trim() || label.length>100 || typeof unit !== 'string' || unit.length>30) {
      throw new Error('Invalid metric path, label or unit');
    }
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
