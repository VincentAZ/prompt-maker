// Real CPU smoke check. Run explicitly against a preview installation.
// It uses only a generated color chart and a read-only Assistant tool schema.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { testImageDataUrl } from '../lib/brains.js';
import { cleanTools } from '../lib/assistant.js';
import { plan } from '../lib/standalone/setup.js';
import { withBrain } from '../lib/standalone/engines.js';

const root = process.env.PM_STANDALONE_HOME;
assert(root, 'Set PM_STANDALONE_HOME to the preview profile to test.');
const { runtime } = await plan(path.resolve(root, 'runtime'), false);
const cwd = await mkdtemp(path.join(os.tmpdir(), 'pm-vision-'));
try {
  console.time('startup');
  await withBrain(runtime, { cwd, signal: AbortSignal.timeout(180000) }, async chat => {
    console.timeEnd('startup');
    const vision = await chat({ temperature: 0, max_tokens: 40,
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: testImageDataUrl(256, 256) } },
        { type: 'text', text: 'Name the color on the left then the color on the right. Two words only.' },
      ] }],
    });
    assert.match(vision.text, /red.*blue/is);
    const tools = cleanTools([{ type: 'function', function: {
      name: 'look_at', description: 'See renders in the Library.',
      parameters: { type: 'object', properties: { what: { type: 'string', enum: ['gallery', 'this_session'] } }, required: ['what'] },
    } }]);
    const assistant = await chat({ tools, temperature: 0, max_tokens: 128,
      messages: [{ role: 'user', content: 'Call look_at with what set to gallery to inspect my Library.' }] });
    assert.equal(assistant.toolCalls.length, 1);
    assert.equal(assistant.toolCalls[0].name, 'look_at');
    assert.deepEqual(JSON.parse(assistant.toolCalls[0].arguments), { what: 'gallery' });
    console.log('Passed vision and streamed Assistant tool call.');
  });
} finally {
  await rm(cwd, { recursive: true, force: true });
}
