// Local coordinates are metres, y up, front facing +z. Nothing here needs a WebGL context.
import * as T from './vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from './vendor/three/RoundedBoxGeometry.js';
import { PROPS, partsOf } from './studio3d-props.js';
import { limbsOf, handPoints, solve } from './pose-figure.js';

const { degToRad } = T.MathUtils;
const vec = a => new T.Vector3(...a);
const turn = (object, angles) => object.rotation.set(...angles.map(degToRad), 'YXZ');
const up = new T.Vector3(0, 1, 0);
const catalogue = new Map(PROPS.map(p => [p.id, p]));

// TubeGeometry and cut spheres end in an open ring. Reuse the exact rim positions
// but give the closing triangles their own normals so the edge stays sharp.
function closeRings(shape, segments, ends) {
  const { position, normal, uv } = shape.attributes;
  const xyz = [...position.array], normals = [...normal.array], coords = [...uv.array], indices = [...shape.index.array];
  for (const [start, centre, outward] of ends) {
    const base = xyz.length / 3;
    xyz.push(...centre.toArray());
    normals.push(...outward.toArray());
    coords.push(.5, .5);
    const rim = i => new T.Vector3().fromBufferAttribute(position, start + i);
    const reverse = rim(0).sub(centre).cross(rim(1).sub(centre)).dot(outward) < 0;
    for (let i = 0; i < segments; i++) {
      const angle = i * Math.PI * 2 / segments;
      xyz.push(...rim(i).toArray());
      normals.push(...outward.toArray());
      coords.push(.5 + .5 * Math.cos(angle), .5 + .5 * Math.sin(angle));
      const a = base + 1 + i, b = base + 1 + (i + 1) % segments;
      indices.push(base, reverse ? b : a, reverse ? a : b);
    }
  }
  shape.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  shape.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  shape.setAttribute('uv', new T.Float32BufferAttribute(coords, 2));
  shape.setIndex(indices);
  return shape;
}

function geometry({ solid, size, round, r, top, h, half, tube, arc, points, d }) {
  switch (solid) {
    case 'box': return round ? new RoundedBoxGeometry(...size, 2, round) : new T.BoxGeometry(...size);
    case 'cylinder': return new T.CylinderGeometry(top ?? r, r, h, 24);
    case 'sphere': {
      const shape = new T.SphereGeometry(.5, 24, 16, 0, 2 * Math.PI, 0, half ? Math.PI / 2 : Math.PI);
      if (half) closeRings(shape, 24, [[shape.attributes.position.count - 25, new T.Vector3(), new T.Vector3(0, -1, 0)]]);
      return shape.scale(...size);
    }
    case 'capsule': return new T.CapsuleGeometry(r, Math.max(0, h - 2 * r), 6, 16);
    case 'torus': return new T.TorusGeometry(r, tube, 10, 40, degToRad(arc)).rotateX(-Math.PI / 2);
    case 'prism': {
      const outline = new T.Shape(points.map(p => new T.Vector2(...p)));
      return new T.ExtrudeGeometry(outline, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
    }
    case 'lathe': return new T.LatheGeometry(points.map(p => new T.Vector2(...p)), 32);
    case 'tube': {
      const steps = points.length === 2 ? 1 : points.length * 6;
      const shape = new T.TubeGeometry(new T.CatmullRomCurve3(points.map(vec)), steps, r, 10);
      return closeRings(shape, 10, [
        [0, vec(points[0]), shape.tangents[0].clone().negate()],
        [shape.attributes.position.count - 11, vec(points.at(-1)), shape.tangents[steps]],
      ]);
    }
  }
}

function material(color, look) {
  const options = {
    metal: { metalness: .2, roughness: .3 },
    glass: { transparent: true, opacity: .38, depthWrite: false, roughness: .2 },
    glow: { emissive: color, emissiveIntensity: .8 },
  };
  return new T.MeshStandardMaterial({ color, side: T.DoubleSide, ...options[look] });
}

function addMesh(group, shape, surface) {
  const mesh = new T.Mesh(shape, surface);
  mesh.castShadow = !surface.transparent;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

export function buildProp(prop, colour = prop.colours.main) {
  const group = new T.Group(), surfaces = new Map();
  // Replace the key before expansion so an accent of the same colour stays as it was.
  const parts = partsOf({ ...prop, colours: { ...prop.colours, main: colour } });
  for (const part of parts) {
    const key = part.colour + part.look;
    if (!surfaces.has(key)) surfaces.set(key, material(part.colour, part.look));
    const mesh = addMesh(group, geometry(part), surfaces.get(key));
    // A large flat platform is a closed box. Its back casts a clean shadow without striping its own top.
    if (prop.id === 'platform') mesh.material.shadowSide = T.BackSide;
    // Antialiasing can pick a sliver of the end face where walls meet.
    // Push steep faces back in the depth buffer without changing shadows.
    if (['wall', 'wall-with-window', 'wall-with-door'].includes(prop.id)) {
      mesh.material.polygonOffset = true;
      mesh.material.polygonOffsetFactor = 1;
    }
    mesh.position.fromArray(part.at);
    turn(mesh, part.turn);
    // Reflection is in the object's axes, after the part has been turned and moved.
    mesh.applyMatrix4(new T.Matrix4().makeScale(...part.flip));
  }
  return group;
}

// The shared mannequin includes a simple hand for small drawings. In 3D, shorten it to
// the palm and follow the same thumb and four fingers the pose picture will show.
export function mannequin(body) {
  const limbs = limbsOf(body), solved = solve(body);
  for (const [i, wrist] of ['lWrist', 'rWrist'].entries()) {
    const origin = vec(solved.at[wrist]), turn = new T.Matrix3().set(...solved.turn[wrist]);
    const point = p => vec(p).applyMatrix3(turn).add(origin).toArray();
    const palm = limbs.find(l => vec(l.a).distanceToSquared(vec(point([0, -.04, 0]))) < 1e-10);
    if (palm) {
      palm.a = point([0, -.018, 0]);
      palm.b = point([0, -.076, 0]);
      palm.r = .029;
    }
    const joints = handPoints(body.hands[i], i ? -1 : 1).map(point);
    for (let k = 1; k < joints.length; k++) {
      const base = k % 4 === 1;
      limbs.push({ a: base ? joints[0] : joints[k - 1], b: joints[k], r: base ? .014 : .01 });
    }
  }
  return limbs;
}

export function buildPerson(body, colour, group = new T.Group()) {
  // Keep the material (and its shader) alive across every step of a dot drag.
  const surface = group.children[0]?.material || material(colour);
  surface.color.set(colour);
  for (const child of group.children) child.geometry.dispose();
  group.clear();
  for (const { a, b, r } of mannequin(body)) {
    const axis = vec(b).sub(vec(a)), length = axis.length();
    const shape = length < 1e-6 ? new T.SphereGeometry(r, 20, 14) : new T.CapsuleGeometry(r, length, r < .02 ? 3 : 5, r < .02 ? 8 : 16);
    const mesh = addMesh(group, shape, surface);
    mesh.position.copy(vec(a)).lerp(vec(b), .5);
    if (length >= 1e-6) mesh.quaternion.setFromUnitVectors(up, axis.normalize());
  }
  return group;
}

export function place(group, item) {
  group.position.fromArray(item.position);
  turn(group, item.rotation);
  group.scale.fromArray(item.scale);
  group.updateMatrixWorld();
  return group;
}

export function buildItem(item) {
  const group = item.kind === 'person' ? buildPerson(item.body, item.colour) : buildProp(catalogue.get(item.prop), item.colour);
  group.userData.id = item.id;
  group.userData.person = item.kind === 'person';
  return place(group, item);
}

export function release(group) {
  group.removeFromParent();
  if (group.userData.imported) {
    // The import cache owns the shared materials and geometry.
    for (const mesh of group.children) if (mesh.isInstancedMesh) mesh.dispose();
    return;
  }
  const materials = new Set();
  group.traverse(child => {
    child.geometry?.dispose();
    if (child.material) materials.add(child.material);
  });
  for (const m of materials) m.dispose();
}
