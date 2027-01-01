// Which LoRAs belong to which model: a model's own name decides, and close relatives are kept apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
process.env.PROMPT_MAKER_DATA = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-loras-'));
const { planFor, familyOf } = await import('../lib/loras.js');
test.after(() => fs.rm(process.env.PROMPT_MAKER_DATA, { recursive: true, force: true }));

test('Z-Image and Z-Image Turbo each get their own LoRAs', () => {
  const plan = (id, name) => { const { bases, folder } = planFor({ id, name, kind: 'image' }); return [bases.join(), folder]; };
  assert.deepEqual(plan('z-image-turbo', 'Z-Image Turbo'), ['ZImageTurbo', 'z_image']);
  assert.deepEqual(plan('z-image', 'Z-Image'), ['ZImageBase', 'z_image_base']);
  assert.notEqual(familyOf({ id: 'z-image', name: 'Z-Image' }), familyOf({ id: 'z-image-turbo', name: 'Z-Image Turbo' }));
});
