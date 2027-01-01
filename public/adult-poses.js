// Loaded only when an adult opens the optional collection. Full-size adult mannequins, in metres.
// Store just the figure data with the user's work. The titles belong to this picker alone.
import { buildBody, camera, fitted, limbsOf, limbsSeen, putter, reach, RIG } from './pose-figure.js';

const both = angles => [angles, angles];
const kneel = both([0, 6, 105]), sit = both([100, 8, 24]), stand = both([0, 5, 0]);
const low = [7, 12, 13], high = [155, 21, 21], rest = [0, 16, 9];
const tidy = n => Math.round(n * 1000) / 1000 + 0;

// Arms and legs are [forward, out, bend]. Wrist targets are relative to the pelvis in the person's
// own facing direction. Settle the lowest contact on the floor unless a partner supports the weight.
function figure({ arms, legs = stand, pitch = 0, roll = 0, twist = 0, chest, head, wrists = [], lift = 0 } = {}) {
  let body = buildBody(0, { arms, legs, chest, head });
  body.turn.hips = [pitch, 0, roll];
  body.turn.lHip[1] = twist;
  body.turn.rHip[1] = -twist;
  wrists.forEach((spot, i) => { if (spot) body = reach(body, i ? 'rWrist' : 'lWrist', spot); });
  for (const [name, turn] of Object.entries(body.turn)) body.turn[name] = turn.map(tidy);
  const bottom = Math.min(...limbsOf(body).map(({ a, b, r }) => Math.min(a[1], b[1]) - r));
  body.at[1] = tidy(lift - bottom);
  body.seat = false;
  return body;
}
const at = (body, x = 0, z = 0, turn = 0) => ({ body, place: { at: [x, 0, z], turn, size: 1 } });
const facing = (gap, a, b, offset = 0) => [at(a, 0, -gap / 2), at(b, offset, gap / 2, 180)];
const behind = (gap, a, b, offset = 0) => [at(a, 0, -gap / 2), at(b, offset, gap / 2)];
const seated = options => figure({ legs: sit, arms: both([28, 14, 53]), ...options });
const knees = options => figure({ legs: kneel, ...options });
const back = options => figure({ pitch: -90, legs: both([0, 5, 0]), arms: both(rest), ...options });
const side = options => figure({ roll: 90, legs: [[35, 1, 49], [13, 0, 22]], arms: [[24, 12, 36], [156, 0, 14]], ...options });
const front = options => figure({ pitch: 90, head: [-25, -64, 0], arms: both([128, -27, 38]), ...options });

// Fit leaves space for the stick figure. Allow a little more for the rounded toes of kneeling figures.
function framed(page, size) {
  const made = fitted(page, size);
  made.view[2] = tidy(made.view[2] * .92);
  return made;
}
function collection(kind) {
  return (name, people, around, raised = 10, frame = 'portrait') => ({
    id: name.toLowerCase().replace(/[^a-z]+/g, '-'), name, kind,
    page: framed({ adult: true, rig: RIG, frame, view: [around, raised, 1, 0, 0], floor: true, people }),
  });
}
const intimate = collection('Intimate'), erotic = collection('Erotic'), sex = collection('Sex');
const highHug = [[.18, .59, .41], [-.18, .58, .41]];
const waist = [[.227, .13, .32], [-.221, .13, .32]];
const neck = [[.165, .607, .345], [-.165, .607, .345]];
const hips = [[.216, .07, 0], [-.216, .07, 0]];
const hair = [[.115, .68, -.06], [-.115, .68, -.06]];
const aroundBack = [[.159, .27, .417], [-.159, .27, .417]];
const armsUp = both([136, 55, 37]);
const braced = [[.31, -.204, .49], [-.31, -.204, .49]];
const lap = both([55, 32, 159]);
const allFours = { pitch: 47, chest: [35, 0, 0], head: [-33, 0, 0], arms: both([81, 8, 6]), legs: both([47, 3, 105]) };

export const ADULT_POSES = [
  intimate('Forehead touch', facing(.463,
    figure({ chest: [7, 0, 0], head: [12, 0, 0], wrists: [[.2, .04, .16], [-.21, .05, .16]] }),
    figure({ chest: [7, 0, 0], head: [13, 0, 0], wrists: [[.27, .08, .19], [-.27, .09, .19]] })
  ), 71, 5),
  intimate('Slow dance', facing(.38,
    figure({ head: [6, 19, 0], chest: [4, 0, -5], wrists: [[.495, .443, .14], [-.24, .15, .41]] }),
    figure({ head: [-6, 5, 8], wrists: [[.23, .59, .41], [-.371, .52, .14]], legs: [[11, 4, 16], [0, 8, 0]] }), .065
  ), 125, 9),
  intimate('Shoulder embrace', facing(.33,
    figure({ arms: both([4, 36, 32]), wrists: highHug, head: [12, -36, 4] }),
    figure({ wrists: waist, head: [8, -37, 5], legs: both([0, 14, 0]) }), .018
  ), 54, 13),
  intimate('Kiss on tiptoe', facing(.322,
    figure({ chest: [3, 0, 0], head: [3, 13, -10], wrists: aroundBack }),
    figure({ chest: [3, 0, 0], head: [-7, 20, -12], wrists: neck, legs: [[0, 17, 0], [-6, 14, 59]] })
  ), 104, 5),
  intimate('Wrapped from behind', behind(.279,
    figure({ head: [11, -32, 15], wrists: [[.145, .17, .425], [-.13, .2, .435]], legs: both([0, 14, 0]) }),
    figure({ head: [-9, -48, -4], arms: armsUp, wrists: [[.128, .47, .134], [-.115, .44, .145]] }), .012
  ), 57, 9),
  intimate('A hand on the cheek', facing(.55,
    figure({ wrists: [[.148, .63, .421], [-.15, .11, .17]], chest: [8, 0, 0] }),
    figure({ head: [-6, -23, 13], wrists: [[.086, .179, .234], [-.224, .39, .151]], chest: [4, 0, 0] })
  ), -69, 4),
  intimate('Walking hand in hand', [
    at(figure({ legs: [[21, 4, 7], [-18, 4, 23]], head: [3, 38, 0], wrists: [[.355, .025, .08]] }), -.38),
    at(figure({ legs: [[-14, 3, 26], [19, 2, 7]], head: [-4, -38, 4], wrists: [null, [-.34, .03, .08]] }), .38, -.08),
  ], -19, 8, 'square'),
  intimate('Back to back', [
    at(seated({ legs: [[121, 12, 72], [93, 12, 8]], head: [8, 24, -4], wrists: [[.27, .2, .47]] }), 0, .135),
    at(seated({ legs: [[96, 11, 12], [117, 6, 65]], head: [-9, -32, 0], wrists: [null, [-.21, .29, .44]] }), 0, -.135, 180),
  ], 71, 17, 'landscape'),
  intimate('Kneeling embrace', facing(.312,
    knees({ arms: both([4, 35, 16]), wrists: neck, head: [-9, 34, 3], chest: [4, 0, -5] }),
    knees({ wrists: waist, head: [7, -17, 1], chest: [1, 0, 3] }), .017
  ), -68, 15, 'square'),
  intimate('Side by side', [
    at(seated({ head: [6, 32, -5], legs: both([107, 3, 38]), wrists: [[.43, .47, -.13], [-.18, .22, .41]] }), -.21, -.054),
    at(seated({ head: [4, -34, 9], chest: [7, 0, 13], legs: both([92, 4, 4]), arms: [low, [36, -9, 74]] }), .24, .05),
  ], 37, 21, 'square'),
  intimate('Head in lap', [
    at(seated({ legs: [[95, 16, 12], [98, 13, 19]], head: [29, 6, 0], chest: [16, 0, 0], wrists: [[.21, .371, .287], [-.21, .21, .38]] }), -.66, -.35),
    at(back({ head: [11, 18, 7], chest: [21, 0, 0], legs: [[32, 4, 66], [0, 7, 0]] }), .133, .015, 90),
  ], 24, 22, 'landscape'),
  intimate('Curled together', behind(.29,
    side({ wrists: [[.17, .16, .42]], head: [6, 11, 0] }),
    side({ head: [5, -22, 6], legs: [[56, 5, 86], [39, 0, 55]], arms: [[51, 9, 48], [138, 0, 24]] }), .16
  ), 13, 48, 'landscape'),

  erotic('Over the shoulder', [at(figure({ legs: [[0, 9, 0], [18, -4, 22]], chest: [-8, 29, -12], head: [6, 56, 4], wrists: [hips[0], hair[1]] }))], 144, 3),
  erotic('Hands in hair', [at(figure({ arms: armsUp, wrists: hair, chest: [-11, 9, 7], head: [-13, -15, 3], legs: [[6, 15, 12], [0, 8, 0]] }))], -24, 6),
  erotic('Hip to one side', [at(figure({ legs: [[14, -9, 23], [0, 4, 0]], chest: [-7, -14, -13], head: [11, 8, 17], wrists: [[.19, .08, .015], [-.06, .51, .16]] }))], 33, 3),
  erotic('Kneeling back arch', [at(knees({ legs: both([12, 19, 116]), chest: [-39, 0, 0], head: [-28, 8, 0], arms: both([-29, 16, 12]) }))], 62, 9),
  erotic('On one knee', [at(knees({ legs: [[92, 29, 83], [0, 3, 105]], chest: [6, 23, -8], head: [-11, -26, -5], arms: [low, high], wrists: [[.39, .1, .41], hair[1]] }))], -38, 11),
  erotic('Reclining on one elbow', [at(side({ chest: [1, 0, -22], head: [9, 24, -27], arms: [[23, 1, 66], [15, 72, 88]], legs: [[54, 16, 76], [5, 0, 4]] }))], -18, 16, 'landscape'),
  erotic('Prone with heels up', [at(front({ legs: [[0, 6, 108], [1, 12, 81]], head: [-33, 55, 0], chest: [-13, 0, 0] }))], 48, 23, 'landscape'),
  erotic('Arms over the pillow', [at(back({ arms: [high, [138, 26, 28]], legs: [[46, 18, 91], [3, 4, 6]], head: [4, 31, 0] }))], 74, 42, 'landscape'),
  erotic('Legs in the air', [at(back({ legs: [[93, 11, 4], [68, -3, 25]], arms: both([19, 22, 76]), wrists: [[.21, .02, .34], [-.15, -.14, .34]] }))], -66, 14, 'square'),
  erotic('Seated lean', [at(seated({ chest: [-31, 8, -6], head: [9, 25, 2], legs: [[131, 23, 92], [94, 12, 9]], wrists: [[.27, -.04, -.43], [-.24, -.04, -.43]] }))], 46, 20, 'square'),
  erotic('One standing, one kneeling', facing(.56,
    figure({ legs: both([0, 16, 0]), head: [24, 0, 0], wrists: [[.151, .224, .364], [-.215, .123, .088]] }),
    knees({ head: [-27, 6, 0], chest: [5, 0, 0], wrists: [[.27, .39, .43], [-.27, .39, .43]] })
  ), 62, 9),
  erotic('Almost a kiss', facing(.51,
    knees({ head: [-27, 0, 4], wrists: [[.244, .42, .447], [-.239, .323, .435]] }),
    figure({ chest: [37, 0, 2], head: [9, -7, 0], wrists: [[.14, .21, .377], [-.144, .21, .377]] })
  ), 112, 14, 'square'),

  sex('Missionary', facing(.122,
    back({ legs: both([51, 37, 99]), wrists: [[.181, .374, -.225], [-.187, .374, -.225]] }),
    figure({ pitch: 73, chest: [12, 0, 0], head: [-17, 9, -9], legs: both([0, 3, 19]), wrists: braced })
  ), 74, 21, 'landscape'),
  sex('Missionary with legs raised', facing(.13,
    back({ legs: both([107, 34, 44]), arms: both([12, 50, 11]), head: [8, 9, 0] }),
    knees({ pitch: 45, legs: both([-8, 3, 51]), chest: [-27, 0, 0], head: [16, 0, 0], wrists: [[.31, .28, .19], [-.32, .29, .19]] })
  ), -65, 15, 'square'),
  sex('Leg over one shoulder', facing(.13,
    back({ legs: [[100, 13, 28], [8, 28, 12]], arms: [high, rest] }),
    knees({ pitch: 47, legs: both([-6, 4, 52]), chest: [-20, 0, 0], head: [12, 10, -4], wrists: [[.22, -.14, .21], [-.299, .408, .289]] })
  ), 118, 14, 'landscape'),
  sex('Cowgirl', facing(.07,
    back({ legs: both([4, 4, 7]), wrists: [[.18, .33, .04], [-.18, .33, .04]] }),
    knees({ legs: lap, twist: -47, chest: [-12, 0, 0], head: [18, -16, 4], wrists: hips })
  ), 68, 14, 'landscape'),
  sex('Reverse cowgirl', behind(.065,
    back({ legs: [[5, 1, 8], [4, 1, 6]], arms: [high, [15, 47, 18]] }),
    knees({ legs: both([50, 35, 154]), twist: -47, head: [6, 57, -6], chest: [-14, 26, -3], wrists: [[.26, -.14, -.27], [-.27, -.12, -.27]] })
  ), -51, 22, 'landscape'),
  sex('Leaning straddle', facing(.03,
    back({ legs: both([12, 3, 23]), arms: both([39, 39, 83]), wrists: [[.16, .45, -.14], [-.16, .45, -.14]] }),
    figure({ pitch: 32, legs: both([87, 32, 159]), twist: -47, chest: [29, 0, 0], head: [7, 0, 0], wrists: braced })
  ), 112, 13, 'landscape'),
  sex('Doggy style', behind(.235,
    knees({ legs: both([0, 22, 105]), head: [18, 0, 0], wrists: [[.215, .125, .28], [-.215, .125, .28]] }),
    figure(allFours)
  ), 68, 16, 'landscape'),
  sex('Lowered doggy style', behind(.247,
    knees({ legs: both([0, 24, 105]), chest: [28, 0, 0], head: [18, 0, 0], wrists: [[.17, -.02, .52], [-.17, -.02, .52]] }),
    figure({ ...allFours, pitch: 71, chest: [42, 0, 0], legs: both([71, 4, 105]), arms: both([149, 21, 46]) })
  ), -67, 14, 'landscape'),
  sex('Prone from behind', behind(.08,
    figure({ pitch: 62, chest: [21, 0, 0], head: [-26, 0, 0], legs: both([103, 32, 144]), twist: -39, wrists: braced }),
    front({ legs: both([0, 3, 0]), arms: both([166, 10, 12]) })
  ), 106, 21, 'landscape'),
  sex('Spooning', behind(.251,
    side({ legs: [[15, 3, 46], [7, 0, 27]], wrists: [[-.124, .21, .364]], head: [4, 15, 0] }),
    side({ legs: [[77, 12, 88], [44, 0, 56]], arms: [[108, 6, 45], [64, 0, 31]] }), .04
  ), -14, 53, 'landscape'),
  sex('Side by side facing each other', facing(.267,
    side({ legs: [[87, 39, 87], [0, 0, 7]], arms: [[87, 18, 31], [167, 0, 10]], wrists: [[-.489, .32, .317]] }),
    side({ roll: -90, legs: [[0, 0, 22], [17, 3, 42]], arms: [[62, 0, 26], [36, 8, 53]], wrists: [null, [.03, .26, .32]] })
  ), 29, 55, 'landscape'),
  sex('Seated lotus', facing(.254,
    seated({ legs: both([100, 9, 22]), head: [-10, 4, 0], wrists: [[.206, .535, .364], [-.206, .535, .364]] }),
    knees({ legs: both([91, 37, 21]), lift: .082, head: [12, 0, 0], wrists: [[.18, .46, .375], [-.18, .46, .375]] })
  ), 63, 14, 'square'),
  sex('Reverse lap', behind(.225,
    seated({ legs: both([96, 19, 12]), chest: [-5, 0, 0], wrists: [[.152, .48, .391], [-.152, .48, .391]] }),
    seated({ legs: both([136, 5, 100]), lift: .148, chest: [5, 0, 0], head: [-25, -33, 0], arms: [high, low], wrists: [null, [-.25, .05, .33]] })
  ), -48, 18, 'square'),
  sex('Standing from behind', behind(.249,
    figure({ chest: [5, 0, 0], legs: both([0, 14, 0]), wrists: waist }),
    figure({ chest: [18, 0, 0], head: [-13, 49, 0], arms: [high, [24, 0, 42]], wrists: [hair[0], [-.106, .253, .154]] })
  ), 64, 8),
  sex('Standing with one leg up', facing(.242,
    figure({ legs: both([0, 13, 0]), head: [9, -8, 0], wrists: [[.191, .23, .363], [-.319, -.025, .127]] }),
    figure({ legs: [[108, 33, 75], [0, 4, 0]], head: [-6, 11, 5], wrists: highHug }), .046
  ), -68, 8),
  sex('Standing forward bend', behind(.233,
    figure({ legs: both([0, 16, 0]), head: [23, 0, 0], wrists: [[.19, .13, .306], [-.19, .13, .306]] }),
    figure({ pitch: 57, legs: both([60, 5, 7]), chest: [35, 0, 0], head: [-24, 7, 0], arms: both([57, 8, 12]), wrists: [[.15, -.41, .08], [-.15, -.41, .08]] })
  ), 111, 12, 'square'),
];

// Use the editor's camera and the same rounded limbs as Sketch. A separate colour for each person
// makes the two silhouettes easy to follow at thumbnail size.
export function paintPosePreview(tile, page) {
  const size = [336, 224];
  [tile.width, tile.height] = size;
  const ctx = tile.getContext('2d'), cam = camera(page, { size, view: framed(page, size).view });
  const sky = ctx.createLinearGradient(0, 0, 0, tile.height);
  sky.addColorStop(0, '#243449');
  sky.addColorStop(1, '#101a2a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, ...size);
  ctx.lineCap = 'round';
  const shapes = page.people.flatMap(({ body, place }, i) =>
    limbsSeen(body, cam, putter(place)).map(l => ({ ...l, i })));
  for (const { limb: [x, y, x2, y2, width], i } of shapes.sort((a, b) => b.far - a.far)) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2 + .001, y2); // A head is a single point. Even that needs a path to stroke.
    ctx.strokeStyle = '#101a2a80';
    ctx.lineWidth = width + 2;
    ctx.stroke();
    ctx.strokeStyle = i ? '#ffad88' : '#69d4d5';
    ctx.lineWidth = width;
    ctx.stroke();
  }
}
