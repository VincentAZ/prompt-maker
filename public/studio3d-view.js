import * as T from './vendor/three/three.module.min.js';
import { TransformControls } from './vendor/three/TransformControls.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { buildItem, buildPerson, place, release } from './studio3d-models.js';
import { cameraFrom, dots, moveDot, paintPoses } from './studio3d-people.js';
import { boundsOf, PROPS } from './studio3d-props.js';
import { newScene } from './studio3d-data.js';
import { FRAMES } from './pose-figure.js';

const hanging = new Set(PROPS.filter(p => p.up).map(p => p.id));
const Y = new T.Vector3(0, 1, 0);
const clearance = .055; // how close a zoom can come to the first surface
const { clamp, degToRad } = T.MathUtils;
const bounded = v => v.toArray().map(n => clamp(n, -1000, 1000));
const turnStep = 15;

// Models use YXZ, so changing Y alone always turns around the room's upright
// axis, even on a tilted object. Keep long drags inside the saved angle limits.
export function facingAfter(start, degrees, snap = false) {
  const delta = snap ? Math.round(degrees / turnStep) * turnStep : degrees;
  if (!delta) return start;
  const next = start + delta;
  return Math.abs(next) > 360 ? next % 360 : next;
}

// Keep Three's axis alignment and dragging, but pick only the arcs we show.
// The stock free-turn sphere fills the centre, right where people grab an item.
export class SceneHandles extends TransformControls {
  constructor(camera, canvas) {
    super(camera, canvas);
    const gizmo = this.getHelper().getObjectByProperty('isTransformControlsGizmo', true);
    this.rings = gizmo.picker.rotate;
    for (const group of [gizmo.gizmo.rotate, this.rings]) {
      for (const ring of [...group.children]) {
        const axis = ring.name;
        ring.geometry.dispose();
        if (axis === 'E' || axis === 'XYZE') {
          group.remove(ring);
          continue;
        }
        const upright = axis === 'Y';
        const thickness = group === this.rings ? (upright ? .15 : .12) : (upright ? .03 : .02);
        const arc = new T.TorusGeometry(upright ? .6 : .5, thickness, 8, 48, Math.PI);
        // Face the same half of each circle as Three's camera-aligned handles.
        if (axis === 'X') arc.rotateY(Math.PI / 2).rotateX(Math.PI / 2);
        if (axis === 'Y') arc.rotateX(Math.PI / 2);
        if (axis === 'Z') arc.rotateZ(-Math.PI / 2);
        ring.geometry = arc;
      }
    }
  }
  pointerHover(pointer) {
    if (this.mode !== 'rotate') return super.pointerHover(pointer);
    if (!this.object || this.dragging) return;
    const ray = this.getRaycaster();
    ray.setFromCamera(pointer, this.camera);
    const hits = ray.intersectObject(this.rings).filter(hit => hit.object.visible);
    this.axis = hits.some(hit => hit.object.name === 'Y') ? 'Y' : hits[0]?.object.name ?? null;
  }
}

// Face a wall-mounted object out of the wall, with its centre at the drop.
// For floor objects leave enough room for the back and sides to clear the face.
export function besideFace(prop, point, normal) {
  const out = normal.clone().setY(0).normalize();
  const { min, max } = prop ? boundsOf(prop) : { min: [-.32, 0, -.2], max: [.32, 1.8, .2] };
  const p = point.clone();
  let turn = 0;
  if (prop?.up) {
    turn = T.MathUtils.radToDeg(Math.atan2(out.x, out.z));
    p.y = Math.max(0, point.y - (max[1] + min[1]) / 2);
    p.addScaledVector(out, .005 - min[2]);
  } else {
    const back = Math.min(out.x * min[0], out.x * max[0]) + Math.min(out.z * min[2], out.z * max[2]);
    p.setY(0).addScaledVector(out, .02 - back);
  }
  return { position: bounded(p), turn };
}

export function createView(canvas, { pick, begin, finish, beginCamera, finishCamera, update, choosePart, guides, preview }) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false });
  if (!context || context.isContextLost()) throw new Error('3D is unavailable. Check that graphics acceleration is on in your browser.');
  const renderer = new T.WebGLRenderer({ canvas, context });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(30, 1, .01, 10000);
  const models = new Map(), ray = new T.Raycaster();
  const floor = new T.Mesh(new T.PlaneGeometry(10000, 10000), new T.MeshStandardMaterial({ color: 0xd7cec0 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const sun = new T.DirectionalLight(0xfff0d6), sky = new T.HemisphereLight(0xfffaff, 0xc6b9aa, 1.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -.0002;
  sun.shadow.normalBias = .007;
  scene.background = new T.Color(0xdce7f0);
  scene.add(floor, sky, sun, sun.target);
  let page, orbit, slide, tool, restoring = false, frame = 0;

  const cam = () => cameraFrom(camera, canvas.width, canvas.height);
  let posing, part = 'rWrist';
  function posePicture(exporting = false) {
    const people = paintPoses(preview, page.items, models, cam());
    if (exporting && !people.some(p => p.seen)) throw new Error('No one is in the picture. Pick a person and choose Frame it.');
    return preview;
  }
  function overlays() {
    guides.hidden = !posing;
    if (!posing) return;
    guides.width = canvas.width;
    guides.height = canvas.height;
    const ctx = guides.getContext('2d'), radius = 5.5 * canvas.width / Math.max(canvas.getBoundingClientRect().width, 1);
    for (const dot of dots(posing, models.get(posing.id), cam())) {
      const active = dot.part === part;
      ctx.beginPath();
      ctx.arc(dot.spot[0], dot.spot[1], radius * (active ? 1.45 : 1), 0, Math.PI * 2);
      ctx.fillStyle = active ? '#ffb138' : '#1674c3';
      ctx.fill();
      ctx.lineWidth = radius * .28;
      ctx.strokeStyle = 'white';
      ctx.stroke();
    }
  }
  function poseAt(e) {
    const r = canvas.getBoundingClientRect();
    const model = models.get(posing.id);
    const x = (e.clientX - r.left) * canvas.width / r.width, y = (e.clientY - r.top) * canvas.height / r.height;
    const distance = d => Math.hypot(d.spot[0] - x, d.spot[1] - y);
    const dot = dots(posing, model, cam()).reverse().sort((a, b) => distance(a) - distance(b))[0];
    if (!dot || distance(dot) > 13 * canvas.width / r.width) return false;
    part = dot.part;
    choosePart(part);
    begin();
    slide = { pointer: e.pointerId, item: posing, body: posing.body, part, spot: dot.spot, x: e.clientX, y: e.clientY };
    orbit.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
    redraw();
    return true;
  }
  function nudge(dx, dy) {
    const model = models.get(posing.id);
    const dot = dots(posing, model, cam()).find(d => d.part === part);
    if (!dot) return;
    const [x, y, depth] = dot.spot;
    posing.body = moveDot(posing.body, model, cam(), part, [x + dx, y + dy, depth]);
  }

  // One frame per change, none while idle. An export gets a fresh frame in the same turn as readback.
  function draw() {
    frame = 0;
    // The opaque pose canvas covers the scene. Skip its shadow pass and editing aids until Scene is visible.
    if (!preview.hidden) {
      guides.hidden = true;
      posePicture();
      return;
    }
    renderer.render(scene, camera);
    overlays();
  }
  function redraw() { frame ||= requestAnimationFrame(draw); }
  function sync(item) {
    let model = models.get(item.id);
    const key = JSON.stringify([item.prop, item.colour, item.body]);
    if (model?.userData.key !== key) {
      if (model?.userData.person && item.body) {
        place(buildPerson(item.body, item.colour, model), item);
      } else {
        if (model) release(model);
        model = buildItem(item);
        scene.add(model);
        models.set(item.id, model);
      }
      model.userData.key = key;
    } else place(model, item);
    redraw();
  }
  function aboveFloor() {
    const from = camera.position;
    if (from.y >= .03) return;
    // Keep the orbit radius and centre when turning. For a low pan, lift
    // the target too if it is already out of reach from above the floor.
    const radius = orbit.getDistance();
    const offset = from.clone().sub(orbit.target);
    const height = Math.min(.03 - orbit.target.y, radius * .9999);
    orbit.target.y = .03 - height;
    offset.setY(0).setLength(Math.sqrt(radius ** 2 - height ** 2));
    from.copy(orbit.target).add(offset).setY(.03);
    camera.lookAt(orbit.target);
    page.camera.from = from.toArray();
    page.camera.target = orbit.target.toArray();
  }
  function show(next) {
    page = next;
    const [w, h] = FRAMES[page.frame];
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    canvas.parentElement.style.setProperty('--ratio', w / h);
    camera.aspect = w / h;
    camera.fov = page.camera.fov;
    showZoom();
    showCamera();
    for (const [id, model] of models) if (!page.items.some(i => i.id === id)) {
      release(model);
      models.delete(id);
    }
    page.items.forEach(sync);
  }
  function showZoom() {
    camera.zoom = page.camera.zoom ?? 1;
    camera.updateProjectionMatrix();
    orbit.panSpeed = 1 / camera.zoom;
    redraw();
  }
  const slope = () => 1 / camera.projectionMatrix.elements[5];
  function showCamera() {
    restoring = true;
    camera.position.fromArray(page.camera.from);
    orbit.target.fromArray(page.camera.target);
    orbit.update();
    aboveFloor();
    camera.updateMatrixWorld();
    restoring = false;
    lighting();
    redraw();
  }
  function lighting() {
    const { azimuth, elevation, intensity } = page.light;
    const night = intensity < .7, low = elevation < 30;
    const colour = night ? 0x414e73 : low ? (azimuth < 0 ? 0xefd6c1 : 0xf3c6aa) : 0xdce7f0;
    scene.background.setHex(colour);
    scene.fog ||= new T.Fog(colour);
    scene.fog.color.copy(scene.background);
    // Keep the back of Street’s house (24.84 m deep) clear, including its roof in the shadow map.
    scene.fog.near = Math.max(26, orbit.getDistance() * 2);
    scene.fog.far = scene.fog.near * 6;
    sun.color.setHex(night ? 0xbcd7ff : low ? 0xffcb8a : 0xfff5eb);
    sky.color.setHex(night ? 0x8595db : 0xfffaff);
    sky.intensity = night ? .65 : low ? 1.35 : 1.7;
    sun.intensity = intensity;
    const centre = orbit.target.clone();
    centre.y = Math.max(0, centre.y);
    sun.target.position.copy(centre);
    sun.position.setFromSphericalCoords(35, degToRad(90 - elevation), degToRad(azimuth)).add(centre);
    const reach = clamp(orbit.getDistance() * 1.5, 2, 20);
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, far: 75 });
    sun.shadow.camera.updateProjectionMatrix();
  }

  // OrbitControls measures zoom travel from the turning point. Move that
  // point along the sightline without changing the picture. At minimum
  // radius the camera will be one clearance short of the hit on the ray.
  function aimZoom(pointer) {
    if (pointer) aim(pointer);
    else ray.setFromCamera({ x: 0, y: 0 }, camera);
    const hit = ray.intersectObjects([...models.values()], true)[0];
    if (!hit) return;
    const radius = clamp(hit.distance - clearance + orbit.minDistance, orbit.minDistance, orbit.maxDistance);
    const forward = camera.getWorldDirection(new T.Vector3());
    orbit.target.copy(camera.position).addScaledVector(forward, radius);
    page.camera.target = orbit.target.toArray();
  }
  function wheel(e) {
    // Run before OrbitControls, and only on wheel events it will handle.
    if (e.deltaY >= 0 || !orbit.enabled || orbit.state !== -1) return;
    beginCamera();
    aimZoom(e);
  }

  // OrbitControls moves along the cursor ray. Shorten that same step, keeping
  // the pointer on its subject even if one fast scroll would pass through it.
  function stopAtSurface(from, target) {
    const start = new T.Vector3(...page.camera.from);
    const previous = start.distanceTo(new T.Vector3(...page.camera.target));
    const distance = from.distanceTo(target);
    if (distance >= previous - 1e-8) return;
    const travel = from.clone().sub(start);
    const length = travel.length();
    const path = new T.Raycaster(start, travel.normalize(), 0, length + clearance);
    const hit = path.intersectObjects([...models.values()], true)[0];
    if (!hit) return;
    const allowed = Math.max(0, hit.distance - clearance);
    const forward = target.clone().sub(from).normalize();
    from.copy(start).addScaledVector(travel, allowed);
    target.copy(from).addScaledVector(forward, previous - allowed);
  }

  function shiftView(target, offset, x, y) {
    const next = new T.Vector3(x, y, 0).applyQuaternion(camera.quaternion).add(target).clampLength(0, orbit.maxTargetRadius);
    next.y = Math.max(next.y, .03 - offset.y);
    page.camera.target = next.toArray();
    page.camera.from = next.add(offset).toArray();
  }
  function navigate(key, pan = false) {
    if (key === '+' || key === '=') aimZoom();
    const delta = camera.position.clone().sub(orbit.target);
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (directions[key]) {
      const [x, y] = directions[key];
      if (pan) {
        const step = delta.length() * slope() * .1;
        return shiftView(orbit.target, delta, x * step, -y * step);
      }
      const angles = new T.Spherical().setFromVector3(delta);
      angles.theta += x * .1;
      angles.phi = clamp(angles.phi + y * .1, .01, orbit.maxPolarAngle);
      delta.setFromSpherical(angles);
    } else {
      delta.setLength(clamp(delta.length() * (key === '-' ? 1.12 : 1 / 1.12), orbit.minDistance, orbit.maxDistance));
    }
    const from = delta.add(orbit.target), target = orbit.target.clone();
    stopAtSurface(from, target);
    page.camera.from = from.toArray();
    page.camera.target = target.toArray();
  }

  function aim(e) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera({ x: 2 * (e.clientX - r.left) / r.width - 1, y: 1 - 2 * (e.clientY - r.top) / r.height }, camera);
    return ray.ray;
  }
  function hits(e) {
    aim(e);
    return ray.intersectObjects([...models.values()], true);
  }
  function ground(e, height) {
    return aim(e).intersectPlane(new T.Plane(Y, -height), new T.Vector3());
  }
  function faceNormal(hit) {
    return hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(hit.object.matrixWorld));
  }
  function supportHeight([x, , z], height) {
    if (height <= 0) return 0;
    // A side hit can be a cup on a table. Look down from the adjacent
    // spot for a surface to stand on, stopping at the floor.
    const down = new T.Raycaster(new T.Vector3(x, height, z), new T.Vector3(0, -1, 0), 0, height);
    const top = down.intersectObjects([...models.values()], true)
      .find(hit => !hit.object.parent.userData.person && faceNormal(hit).y > .85);
    return top?.point.y ?? 0;
  }
  function drop(e, prop) {
    const hit = hits(e)[0], floorPoint = ground(e, 0);
    let p = floorPoint;
    if (hit && (!p || hit.distance <= camera.position.distanceTo(p))) {
      const normal = faceNormal(hit);
      if (normal.dot(ray.ray.direction) > 0) normal.negate();
      const person = hit.object.parent.userData.person;
      if (!person && normal.y > .85) p = hit.point;
      else {
        if (person || Math.abs(normal.y) > .85) normal.copy(camera.position).sub(hit.point);
        const spot = besideFace(prop, hit.point, normal);
        if (!prop?.up) spot.position[1] = Math.min(1000, supportHeight(spot.position, hit.point.y));
        return spot;
      }
    }
    if (!p || p.distanceTo(orbit.target) >= 100) return null;
    p.y += prop?.up || 0;
    return { position: bounded(p), turn: 0 };
  }

  // A click adds near the middle of the current view, even after a pan or orbit. Try free spots
  // on alternating sides, then a row behind. A drop always wins over automatic placement.
  function vacantPlace() {
    const right = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const back = new T.Vector3().crossVectors(Y, right);
    const centre = orbit.target.clone().setY(0);
    const halfWidth = orbit.getDistance() * slope() * camera.aspect;
    const spacing = clamp(halfWidth * .6, .3, .65);
    const columns = Math.max(1, Math.floor((halfWidth - .15) / spacing));
    for (let row = 0; row < 10; row++) for (let i = 0; i <= 2 * columns; i++) {
      const x = Math.ceil(i / 2) * (i % 2 ? 1 : -1);
      const spot = centre.clone().addScaledVector(right, x * spacing).addScaledVector(back, row * .65);
      if (page.items.every(item => Math.hypot(item.position[0] - spot.x, item.position[2] - spot.z) > spacing * .8)) return bounded(spot);
    }
    return bounded(centre);
  }

  const handles = new SceneHandles(camera, canvas);
  const helper = handles.getHelper();
  scene.add(helper);
  handles.enabled = false;
  handles.addEventListener('change', redraw);
  handles.addEventListener('mouseDown', () => {
    orbit.enabled = false;
    begin();
  });
  handles.addEventListener('objectChange', () => {
    const model = handles.object, item = page.items.find(i => i.id === model.userData.id);
    if (handles.mode === 'scale') {
      const sizes = model.scale.toArray().map(n => Number.isFinite(n) ? clamp(n, .01, 20) : 1);
      if (item.kind === 'person') sizes.fill(sizes['XYZ'.indexOf(handles.axis[0])]);
      item.scale = sizes;
    } else if (handles.mode === 'rotate') {
      item.rotation = model.rotation.toArray().slice(0, 3).map(T.MathUtils.radToDeg);
    } else item.position = bounded(model.position);
    place(model, item);
    update();
  });
  handles.addEventListener('mouseUp', () => {
    orbit.enabled = true;
    finish();
  });
  function select(id, mode, chosenPart) {
    tool = mode;
    canvas.dataset.tool = mode;
    posing = mode === 'pose' && page.items.find(i => i.id === id && i.body);
    part = chosenPart;
    if (posing || mode === 'view' || mode === 'slide') mode = '';
    handles.enabled = Boolean(mode && models.has(id));
    if (handles.enabled) {
      handles.setSize(mode === 'rotate' ? 1.1 : .85);
      handles.setMode(mode);
      handles.attach(models.get(id));
    } else handles.detach();
    redraw();
  }

  function frameItem(id) {
    const bounds = new T.Box3();
    if (id) bounds.setFromObject(models.get(id), true);
    else {
      for (const model of models.values()) bounds.expandByObject(model, true);
      if (bounds.isEmpty()) {
        page.camera = newScene().camera;
        return;
      }
      delete page.camera.zoom;
    }
    const target = bounds.getCenter(new T.Vector3());
    const offset = camera.position.clone().sub(orbit.target).normalize();
    // From below, backing away can put the camera under the floor.
    if (offset.y < 0) offset.setY(.12).normalize();
    target.y = Math.max(.03, target.y);
    // Fit all eight corners in the current lens, including the nearer corners of a deep object.
    const inverse = new T.Matrix4().lookAt(offset, new T.Vector3(), Y).transpose();
    const halfHeight = id ? slope() : Math.tan(degToRad(camera.fov / 2));
    let distance = .15;
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const v = new T.Vector3(x, y, z).sub(target).applyMatrix4(inverse);
        distance = Math.max(distance, v.z + 1.14 * Math.max(Math.abs(v.x) / camera.aspect, Math.abs(v.y)) / halfHeight);
      }
    }
    page.camera.target = target.toArray();
    page.camera.from = target.addScaledVector(offset, Math.min(distance, orbit.maxDistance)).toArray();
  }

  // Use this renderer for library tiles too. Copy a small viewport before restoring the scene.
  function thumbnail(item, tile) {
    const model = buildItem(item);
    const sample = new T.Scene();
    sample.background = new T.Color(0xf1efe9);
    const light = new T.DirectionalLight(0xfff0dc, 2.5);
    light.position.set(3, 6, 4);
    sample.add(model, new T.HemisphereLight(0xfffaff, 0xc6b9aa, 1.7), light);
    const lens = new T.PerspectiveCamera(26, tile.width / tile.height, .001, 1000);
    const box = new T.Box3().setFromObject(model), centre = box.getCenter(new T.Vector3());
    const distance = box.getSize(new T.Vector3()).length() * 2.25;
    lens.position.set(.55, .4, 1).setLength(distance).add(centre);
    lens.lookAt(centre);
    renderer.setViewport(0, 0, tile.width, tile.height);
    renderer.setScissor(0, 0, tile.width, tile.height);
    renderer.setScissorTest(true);
    renderer.render(sample, lens);
    tile.getContext('2d').drawImage(canvas, 0, canvas.height - tile.height, tile.width, tile.height, 0, 0, tile.width, tile.height);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, canvas.width, canvas.height);
    release(model);
  }

  // The point we grab can be much closer than the centre of the orbit.
  // Move parallel to the picture at that depth, including over the floor.
  function startPan(e) {
    aim(e);
    const hit = ray.intersectObjects([...models.values(), floor], true)[0];
    const depth = hit ? -hit.point.applyMatrix4(camera.matrixWorldInverse).z : orbit.getDistance();
    const r = canvas.getBoundingClientRect();
    beginCamera();
    slide = { pointer: e.pointerId, pan: orbit.target.clone(), x: e.clientX, y: e.clientY,
      step: 2 * depth * slope() / r.height, offset: camera.position.clone().sub(orbit.target) };
    orbit.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
  }

  // Handles get first pick. Leave the entire picture to OrbitControls in Turn view.
  function down(e) {
    if (handles.dragging || !e.isPrimary || slide || (e.button !== 0 && tool !== 'slide')) return;
    if (tool === 'slide' || (e.shiftKey && tool !== 'rotate')) return startPan(e);
    if (tool === 'view') return;
    if (posing) return poseAt(e);
    const hit = hits(e)[0];
    if (!hit) return;
    const item = page.items.find(i => i.id === hit.object.parent.userData.id);
    pick(item.id);
    begin();
    orbit.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
    if (tool === 'rotate') {
      slide = { pointer: e.pointerId, item, facing: item.rotation[1], x: e.clientX };
      return;
    }
    // Slide from the base, preserving the initial grab offset. Seen almost
    // edge-on, a floor allows sideways movement only. A wall still allows height.
    const base = new T.Vector3(...item.position);
    const facing = camera.position.clone().sub(base).normalize();
    const hung = hanging.has(item.prop), shallow = Math.sin(degToRad(10));
    const r = canvas.getBoundingClientRect();
    if (!hung && Math.abs(facing.y) < shallow) {
      const depth = -hit.point.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const step = 2 * depth * slope() / r.height;
      const right = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
      slide = { pointer: e.pointerId, item, base, x: e.clientX, sideways: right.multiplyScalar(step) };
    } else {
      let normal = hung ? new T.Vector3(0, 0, 1).applyAxisAngle(Y, degToRad(item.rotation[1])) : Y;
      if (hung && Math.abs(facing.dot(normal)) < shallow) normal = facing;
      const plane = new T.Plane().setFromNormalAndCoplanarPoint(normal, base);
      const anchor = base.project(camera);
      slide = { pointer: e.pointerId, item, plane,
        dx: r.left + (anchor.x + 1) * r.width / 2 - e.clientX, dy: r.top + (1 - anchor.y) * r.height / 2 - e.clientY };
    }
  }
  function move(e) {
    if (handles.dragging && tool === 'rotate') handles.setRotationSnap(e.shiftKey ? degToRad(turnStep) : null);
    if (slide?.pointer !== e.pointerId) return;
    const { item } = slide;
    if (slide.pan) {
      shiftView(slide.pan, slide.offset, (slide.x - e.clientX) * slide.step, (e.clientY - slide.y) * slide.step);
      showCamera();
      return;
    }
    if (slide.facing !== undefined) {
      item.rotation[1] = facingAfter(slide.facing, e.clientX - slide.x, e.shiftKey);
      sync(item);
      update();
      return;
    }
    if (slide.part) {
      const [x, y, depth] = slide.spot, ratio = canvas.width / canvas.getBoundingClientRect().width;
      item.body = moveDot(slide.body, models.get(item.id), cam(), slide.part,
        [x + (e.clientX - slide.x) * ratio, y + (e.clientY - slide.y) * ratio, depth]);
      sync(item);
      return;
    }
    const p = slide.sideways
      ? slide.base.clone().addScaledVector(slide.sideways, e.clientX - slide.x)
      : aim({ clientX: e.clientX + slide.dx, clientY: e.clientY + slide.dy }).intersectPlane(slide.plane, new T.Vector3());
    if (!p || p.distanceTo(orbit.target) > 100) return;
    item.position = bounded(p);
    sync(item);
    update();
  }
  function end(e) {
    if (handles.dragging) handles.pointerUp(null);
    if (slide?.pointer !== e.pointerId) return;
    const pan = slide.pan;
    slide = null;
    orbit.enabled = true;
    if (pan) finishCamera();
    else finish();
  }
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('lostpointercapture', end);
  canvas.addEventListener('wheel', wheel, { passive: true });
  orbit = new OrbitControls(camera, canvas);
  orbit.mouseButtons.RIGHT = T.MOUSE.ROTATE;
  orbit.zoomToCursor = true;
  orbit.minDistance = .12;
  orbit.maxDistance = 2000;
  orbit.maxTargetRadius = 2500;
  orbit.maxPolarAngle = degToRad(150);
  orbit.addEventListener('start', beginCamera);
  orbit.addEventListener('change', () => {
    if (restoring || !page) return;
    stopAtSurface(camera.position, orbit.target);
    // Sliding down stops at the floor without tipping the view down.
    if (camera.position.y < .03 && orbit.target.y < page.camera.target[1] - 1e-8) {
      orbit.target.y += .03 - camera.position.y;
      camera.position.y = .03;
    }
    aboveFloor();
    lighting();
    page.camera.from = camera.position.toArray();
    page.camera.target = orbit.target.toArray();
    camera.updateMatrixWorld();
    redraw();
  });
  orbit.addEventListener('end', finishCamera);

  return {
    show, showCamera, showZoom, drop, vacantPlace, sync, select, frameItem, nudge, redraw, navigate,
    thumbnails(entries) {
      for (const [item, tile] of entries) thumbnail(item, tile);
      if (preview.hidden) renderer.render(scene, camera);
    },
    bottom(id) { return new T.Box3().setFromObject(models.get(id), true).min.y; },
    picture(kind) {
      if (kind === 'pose') return posePicture(true).toDataURL();
      if (context.isContextLost()) throw new Error('Reopen the picture, then try again.');
      const visible = helper.visible;
      helper.visible = false;
      try {
        renderer.render(scene, camera);
        return canvas.toDataURL();
      } finally {
        helper.visible = visible;
        redraw();
      }
    },
    dispose() {
      handles.enabled = false;
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('lostpointercapture', end);
      canvas.removeEventListener('wheel', wheel);
      handles.dispose();
      orbit.dispose();
      models.forEach(release);
      release(floor);
      sun.dispose();
      renderer.dispose();
      cancelAnimationFrame(frame);
    },
  };
}
