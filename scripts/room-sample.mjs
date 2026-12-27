import path from 'node:path';
import {writeConfigAtomic} from '../src/core/admin-config.js';

// Only for the built-in room fixture. Never point this at a user-supplied path.
export const sampleName = 'room-sample.json';
export const maxAgeMs = 5 * 60 * 1000;

export async function roomSample(directory, temperature, state = 'fresh') {
  const file = path.join(directory, sampleName);
  let current;
  let writing = false;
  async function send(input) {
    if (Object.keys(input).some(key => !['state','temperature'].includes(key)) ||
        !['fresh','stale','unknown','missing'].includes(input.state) ||
        !Number.isFinite(input.temperature) || Math.abs(input.temperature) > 99.9 ||
        !Number.isInteger(input.temperature * 10)) {
      throw Object.assign(new Error('Choose a sample state and a temperature from −99.9 to 99.9 with at most one decimal place.'), {statusCode:422});
    }
    if (writing) throw Object.assign(new Error('A sample is being saved. Try again.'), {statusCode:409});
    writing = true;
    try {
      const room = input.state === 'missing' ? {} : {temperature:input.state === 'unknown' ? null : input.temperature};
      const updatedAt = new Date(Date.now() - (input.state === 'stale' ? 7200000 : 0)).toISOString();
      await writeConfigAtomic(file, {room, updatedAt});
      current = {...input, updatedAt};
    } finally { writing = false; }
  }
  await send({temperature,state});
  return {send, read:() => current};
}
