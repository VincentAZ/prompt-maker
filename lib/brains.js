// What Prompt Maker knows about each LLM ("Brain"): its record in your History, and the pieces of the Quick check.
import zlib from 'node:zlib';

// A Brain's record per job, from History: per kind (image / video) and per target model, plus when it last wrote.
// takes: takes it wrote · rendered: takes you rendered · refined: takes you refined · fav: ⭐ entries.
export function brainRecords(history) {
  const records = {};
  const blank = () => ({ takes: 0, rendered: 0, refined: 0, fav: 0 });
  for (const e of history) {
    if (!e.llmModel) continue;
    const r = (records[e.llmModel] ||= { image: blank(), video: blank(), byModel: {}, last: '' });
    if (e.createdAt > r.last) r.last = e.createdAt;
    const kind = e.modelKind === 'video' ? 'video' : 'image';
    const m = (r.byModel[e.modelId] ||= { ...blank(), name: e.modelName });
    for (const tally of [r[kind], m]) {
      tally.takes += e.variations.length;
      tally.rendered += e.variations.filter(v => v.renders?.length).length;
      tally.refined += e.variations.filter(v => v.versions.length > 1).length;
      if (e.favorite) tally.fav += 1;
    }
  }
  return records;
}

// An answer that turns the job down instead of writing the prompt.
export const looksRefused = text => /^(?:I(?:'|’)?m sorry|sorry,|I (?:can(?:'|’)?t|cannot|won(?:'|’)?t|am unable to|'m unable to)\b|as an ai\b)/i.test(String(text).trim());

// Brains that take their thinking level as a line in the system message ("Reasoning strength: N"), Meta's Muse
// Glimmer family: LM Studio has no switch for them, and left alone they think at their most (512). There is no 0;
// at 1 they think a few words and answer about as fast as a Brain that doesn't think. They aren't <think> models:
// handed an empty <think> block (the workaround for those), they write their thinking into the answer instead.
export const thinksByLine = llm => /^muse-glimmer/i.test(llm?.architecture || '');
const STRENGTH = { off: 1, low: 8, medium: 32, high: 256 };

// The messages with that line for a Thinking level, in the first system message (the only place it is read).
// "Model's default" adds nothing, and neither does a level already written there (a Brain's own instructions).
export function withThinkingLine(messages, thinking) {
  const strength = STRENGTH[thinking];
  if (!strength) return messages;
  const line = `Reasoning strength: ${strength}.`;
  const [first, ...rest] = messages;
  if (first?.role !== 'system') return [{ role: 'system', content: line }, ...messages];
  const text = typeof first.content === 'string' ? first.content : (first.content || []).map(p => p.text || '').join('\n');
  if (/reasoning (?:strength|effort):/i.test(text)) return messages;
  const content = typeof first.content === 'string' ? `${first.content}\n\n${line}` : [...(first.content || []), { type: 'text', text: line }];
  return [{ ...first, content }, ...rest];
}

export const countWords = text => (String(text).match(/\S+/g) || []).length;

// "≈80–130 words" → [80, 130]
export function wordRange(guide) {
  const m = /(\d+)\s*[–—-]\s*(\d+)/.exec(guide || '');
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// Wait for the first word past the limit so an unfinished last word can still receive
// punctuation. Prefer a complete sentence inside the requested range.
export function limitPrompt(text, [low, high]) {
  if (low < 1 || high < low) return null;
  let count = 0, end = 0;
  for (const word of text.matchAll(/\S+/g)) {
    if (++count > high) return text.slice(0, end || word.index).trimEnd();
    if (count >= low && /[.!?。！？]["'”’)]*$/.test(word[0])) end = word.index + word[0].length;
  }
  return null;
}

export const CHECK_THEMES = {
  image: 'an old fisherman mending a net on a wooden pier at dawn',
  video: 'a dancer spinning in the rain under a streetlight at night',
};

// The vision test: an image whose left half is red and right half is blue, as a PNG data URL.
export function testImageDataUrl(w = 64, h = 64) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      if (x < w / 2) raw[o] = 220; else raw[o + 2] = 220;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function crc32(buf) {
  let crc = ~0;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}
