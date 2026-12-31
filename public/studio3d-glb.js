// Used on both sides of the upload. Only a self-contained binary glTF 2
// model is allowed. Neither paths nor URLs are model dependencies.
export const MAX_GLB = 60 * 1024 * 1024;
export const modelId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
export const modelIds = pages => new Set(pages.flatMap(p => p.items.filter(i => i.kind === 'model').map(i => i.model)));

export function checkGLB(bytes) {
  const bad = () => { throw new Error('Choose a complete GLB model, version 2.'); };
  if (bytes.byteLength > MAX_GLB) throw new Error('Choose a GLB file up to 60 MB.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = at => view.getUint32(at, true);
  if (bytes.length < 20 || word(0) !== 0x46546c67 || word(4) !== 2 || word(8) !== bytes.length || word(16) !== 0x4e4f534a) bad();
  const end = 20 + word(12);
  if (end % 4 || end + 8 > bytes.length || word(end + 4) !== 0x004e4942 || word(end) % 4 || end + 8 + word(end) !== bytes.length) bad();
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, end))); }
  catch { bad(); }
  if (data?.asset?.version !== '2.0') bad();
  // Inspect extension fields too. Embedded raster images may use a data URL.
  const queue = [data];
  while (queue.length) {
    const object = queue.pop();
    for (const key of Object.keys(object)) {
      const value = object[key];
      if (key === '__proto__') bad();
      if (key === 'uri' && !(typeof value === 'string' && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value))) {
        throw new Error('This model links to other files. Export a GLB with everything included.');
      }
      if (value && typeof value === 'object') queue.push(value);
    }
  }
  const [buffer] = data.buffers || [];
  if (!buffer || data.buffers.length !== 1 || buffer.uri !== undefined || !Number.isInteger(buffer.byteLength) ||
      buffer.byteLength < 1 || buffer.byteLength > word(end) || word(end) - buffer.byteLength > 3) bad();
  if (!Array.isArray(data.meshes) || !data.meshes.length || !Array.isArray(data.nodes) || !data.nodes.length) bad();
  for (const image of data.images || []) {
    if (!image.uri && (!Number.isInteger(image.bufferView) || !['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType))) bad();
  }
  for (const part of data.bufferViews || []) {
    const offset = part.byteOffset ?? 0;
    if (part.buffer !== 0 || !Number.isInteger(offset) || offset < 0 || !Number.isInteger(part.byteLength) ||
        part.byteLength < 1 || offset + part.byteLength > buffer.byteLength) bad();
  }
  // Sparse or absent views can otherwise expand a tiny input into huge arrays.
  let elements = 0;
  for (const a of data.accessors || []) {
    if (!Number.isInteger(a.count) || a.count < 1 || (elements += a.count) > 32000000) bad();
  }
  const visited = new Set(), children = new Set();
  for (const node of data.nodes) for (const child of node.children || []) {
    if (!Number.isInteger(child) || !data.nodes[child] || children.has(child)) bad();
    children.add(child);
  }
  function walk(id, depth) {
    if (depth > 256 || visited.has(id)) bad();
    visited.add(id);
    for (const child of data.nodes[id].children || []) walk(child, depth + 1);
  }
  data.nodes.forEach((_, i) => { if (!children.has(i)) walk(i, 0); });
  if (visited.size !== data.nodes.length) bad();
}
