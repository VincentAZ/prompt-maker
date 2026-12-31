import * as T from './vendor/three/three.module.min.js';
import { checkGLB, MAX_GLB, modelIds } from './studio3d-glb.js';

const headers = { 'X-Scene-Model': '1' };
const route = '/api/scene-models';

// Take a still of the model's initial pose. Keep mesh transforms, materials
// and textures, leaving the file's cameras and lights out of the room.
export async function readModel(blob) {
  if (blob.size > MAX_GLB) throw new Error('Choose a GLB file up to 60 MB.');
  const bytes = await blob.arrayBuffer();
  checkGLB(new Uint8Array(bytes));
  const { GLTFLoader } = await import('./vendor/three/GLTFLoader.js');
  const manager = new T.LoadingManager();
  manager.setURLModifier(url => {
    if (!url.startsWith('blob:') && !/^data:image\/(png|jpeg|webp);base64,/i.test(url)) throw new Error('This model needs another file.');
    return url;
  });
  const loader = new GLTFLoader(manager);
  // Use image elements for embedded textures. The app allows blob images
  // while its network policy restricts fetch to the app itself.
  loader.register(parser => {
    parser.textureLoader = new T.TextureLoader(manager);
    return { name: 'SceneImages' };
  });
  let gltf;
  try { gltf = await loader.parseAsync(bytes, ''); }
  catch { throw new Error('Could not open that model. Try a GLB without compression.'); }
  const root = new T.Group();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverseVisible(node => {
    if (!node.isMesh) return;
    let mesh;
    if (node.isSkinnedMesh || node.morphTargetInfluences) {
      const geometry = node.geometry.clone(), xyz = geometry.attributes.position, v = new T.Vector3();
      for (let i = 0; i < xyz.count; i++) {
        node.getVertexPosition(i, v);
        xyz.setXYZ(i, v.x, v.y, v.z);
      }
      geometry.morphAttributes = {};
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      mesh = new T.Mesh(geometry, node.material);
    } else mesh = node.clone(false);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(node.matrixWorld);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  });
  const bounds = new T.Box3().setFromObject(root, true);
  const size = bounds.getSize(new T.Vector3()), centre = bounds.getCenter(new T.Vector3());
  const span = Math.max(size.x, size.y, size.z);
  if (!(span > 0 && Number.isFinite(span))) {
    disposeModel(root);
    throw new Error('No visible surfaces in that model.');
  }
  const scale = 1.4 / span;
  const normalize = new T.Matrix4().makeScale(scale, scale, scale)
    .multiply(new T.Matrix4().makeTranslation(-centre.x, -bounds.min.y, -centre.z));
  for (const mesh of root.children) mesh.matrix.premultiply(normalize);
  root.updateMatrixWorld(true);
  // File may point at a removable drive. Undo must work even if the
  // original has since moved or changed. Keep the exact bytes we parsed.
  return { root, blob: blob instanceof File ? new Blob([bytes], { type: 'model/gltf-binary' }) : blob };
}

function disposeModel(root) {
  const resources = new Set();
  for (const mesh of root.children) {
    resources.add(mesh.geometry);
    if (mesh.isInstancedMesh) resources.add(mesh);
    for (const m of [].concat(mesh.material)) {
      resources.add(m);
      for (const v of Object.values(m)) if (v?.isTexture) resources.add(v);
    }
  }
  resources.forEach(r => r.dispose());
}

// Copies share one template. An undo step keeps its Blob in this tab, so
// even the last copy can be restored after the server removes the file.
export function sceneModels() {
  const cache = new Map();
  let stored = new Set();
  return {
    opened(book) { stored = modelIds(book.pages); },
    also(book) { for (const id of modelIds(book.pages)) stored.add(id); }, // (another window's scenes: theirs are there)
    async load(page) {
      for (const id of modelIds([page])) {
        if (cache.has(id) && stored.has(id)) continue;
        const response = await fetch(route + '/' + id, { headers, mode: 'same-origin', redirect: 'error' });
        if (!response.ok && cache.has(id)) continue; // brought in just now: it goes with the next save
        if (!response.ok) throw new Error('Could not open a model in this scene.');
        if (cache.has(id)) response.body?.cancel();
        else cache.set(id, await readModel(await response.blob()));
        stored.add(id); // it is there already (a finished picture may be what keeps it): no need to send it again
      }
    },
    // The files of models that were never saved, and those of another time back: [[id, blob]].
    unsaved: pages => [...modelIds(pages)].filter(id => !stored.has(id) && cache.has(id)).map(id => [id, cache.get(id).blob]),
    async take(files) { for (const [id, blob] of files) if (!cache.has(id)) cache.set(id, await readModel(blob)); },
    add(id, blob, root) { cache.set(id, { blob, root }); },
    build(item) {
      const copy = cache.get(item.model).root.clone();
      copy.userData = { id: item.id, imported: true };
      return copy;
    },
    keep(pages) {
      const needed = modelIds(pages);
      for (const [id, model] of cache) if (!needed.has(id)) {
        disposeModel(model.root);
        cache.delete(id);
      }
    },
    async save(book, api) {
      const used = modelIds(book.pages);
      const added = [...used].filter(id => !stored.has(id));
      let saved;
      if (added.length) {
        const form = new FormData();
        form.append('scenes', JSON.stringify(book));
        for (const id of added) if (cache.has(id)) form.append(id, cache.get(id).blob, 'model.glb');
        const response = await fetch(route, { method: 'POST', headers, body: form, mode: 'same-origin', redirect: 'error' });
        const result = await response.json();
        if (!response.ok) throw Object.assign(new Error(result.error || 'Could not save the model.'), { status: response.status });
        saved = result;
      } else saved = await api('/api/scenes', { method: 'PUT', body: book });
      stored = used;
      return saved;
    },
  };
}
