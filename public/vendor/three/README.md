Three.js 0.180.0 (MIT, see LICENSE), from the three npm package.
The two minified ES modules come from build/. OrbitControls, TransformControls, GLTFLoader, BufferGeometryUtils
and RoundedBoxGeometry come from examples/jsm/ with `from 'three'` changed
to `from './three.module.min.js'` (and GLTFLoader's own import to its new place) for direct use in a browser.
