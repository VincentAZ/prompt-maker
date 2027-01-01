// Streets, landscapes and shorelines. The near, middle and distant objects are all part of the scene
// so moving the camera changes the view through the trees, across a road or along the water.
import { at, on, person, seat, table, ground, block, row, setting } from './studio3d-layout.js';

const morning = [-58, 26, 2.4], clear = [32, 46, 2.2], noon = [-23, 69, 2.37], sunset = [61, 19, 2.18];
const grass = '#89a464', lawn = '#61926c', sand = '#e8c48d', stone = '#c5bdae', clay = '#bd8359';
const paving = '#9da4a9', asphalt = '#585e68', lake = '#48899a', sea = '#419da7', wood = '#a87552';
const places = group => (name, shot, light, surface, items) => setting(name, 'Exterior', group, shot, light, [
  items, ground(surface === lake || surface === sea ? 'Water' : 'Ground', surface),
]);
const town = places('Around town'), travel = places('Travel and transport'), water = places('Coast and water');
const wild = places('Woods and trails'), garden = places('Gardens and landmarks');
const path = (x, z, w, d, turn = 0, colour = stone) => ground('Path', colour, x, z, w, d, turn, .009);
const road = (z, depth = 5.4) => [
  ground('Road', asphalt, 0, z, 52, depth, 0, .009),
  row(10, -15, 3, x => ground('Lane marking', '#ecddac', x, z, 1.65, .105, 0, .016)),
];
const fence = (x, z, count) => row(count, x, 2, u => at('fence', u, z));
const lamp = (x, z) => at('street-lamp', x, z);
const hedge = (x, z, count) => row(count, x, 1.34, (u, i) => at('bush', u, z, 3 * i, i % 2 ? 1.06 : .94));
const ridge = (x, size = 1, colour) => at('mountains', x, -18, 0, [1.62, size, 1], colour);
const trees = (id, x, z, count, gap = 2.9) => row(count, x, gap, (u, i) =>
  at(id, u, z - (i * 5 % 7) * .39, i * 53 % 180, [.94, 1.21, .82, 1.12, .98][i % 5]));
const townhouses = (z = -11) => row(4, -11.4, 7.6, (x, i) => at('house', x, z, 0, .91, ['#e8ce98', '#d1bca6', '#b0c9c3', '#cf9171'][i]));
const palms = (x, z, n) => trees('palm-tree', x, z, n, 3.64);
const pines = (x, z, n) => trees('pine-tree', x, z, n, 2.21);
const flowers = (x, z, count) => row(count, x, 1.18, u => at('planter', u, z));
const awning = (x, z, colour) => on('awning', x, z, 2.01, 0, 1, colour);
const stalls = (x, z, colour, goods) => [
  table('counter', x, z, 0, ...goods), awning(x, z, colour),
  [-.95, .95].map(dx => block('Canopy post', wood, x + dx, z - .44, .065, .065, 2.57)),
];

// Deck boards, mooring posts and sailboats are individual props, all measured from the waterline.
function pier(x, z, width, depth) {
  return [path(x, z, width, depth, 0, wood),
    row(11, z - depth / 2, depth / 10, v => ground('Board seam', '#744f39', x, v, width, .032, 0, .015)),
    [-1, 1].map(sign => row(4, z - depth / 2, depth / 3, v => block('Mooring post', '#804931', x + sign * width / 2, v, .18, .18, .68)))];
}
const beach = (shore = -2.4) => path(0, shore + 12, 53, 24, 0, sand);
const boat = (x, z, turn, size = 1) => at('sailboat', x, z, turn, size);
const rocks = (x, z, n) => row(n, x, 1.09, (u, i) => at('rock', u, z + Math.cos(i) * .3, 39 * i, [1, .71, 1.12, .82][i % 4]));

export const EXTERIORS = [
  // Places in town
  town('Corner flower market', [1.27, 1.85, 7.92, .07, 1.32, -.54, 32], clear, stone, [
    person(-.37, -.59, 21), person(.62, .67, -145), stalls(-.64, .08, '#b74535', [['vase', -.66], ['vase', -.18, 0, 0, 1.22], ['vase', .53]]),
    flowers(-1.83, .86, 2), flowers(2.08, .23, 2), at('basket', 1.28, .51), at('bicycle', 2.08, -.73, 68),
    at('shop', 1.3, -4.62, 0, 1, '#f2bd70'), at('shop', -4.02, -4.63, 0, 1, '#d7977b'),
    lamp(-2.67, -.84), at('tree', 4.43, -1.61), road(3.93, 4.6), townhouses(-12.5),
  ]),
  town('School crossing', [-2.51, 1.74, 9.11, .15, 1.21, -.08, 32], morning, stone, [
    person(.39, .25, 12, 'walking'), person(-1.46, -1.32, 46, 'waving'), road(1.03, 4.16),
    row(7, -.77, .58, z => ground('Crosswalk', '#f4eee1', .19, z, 1.89, .31, 0, .021)),
    at('traffic-light', 1.87, -1.28), at('street-sign', -2.52, -1.39), at('fire-hydrant', 2.68, -1.24),
    at('car', -3.47, 1.96, 87, .91, '#c2583f'), at('park-bench', -1.8, -2.75, 8),
    fence(-6.1, -3.39, 4), fence(2.37, -3.39, 3), at('house', 1.23, -7.38, 0, .95), at('tree', -3.45, -3.8), hedge(2, -2.77, 3),
  ]),
  town('Sidewalk book fair', [.26, 2.11, 7.32, .12, 1.14, -.52, 35], noon, paving, [
    person(-1.21, -.92, 17), person(-.41, .67, -147), at('pergola', -.38, -.48, 0, 1, '#755341'),
    table('dining-table', -.96, -.12, 0, ['books', -.56], ['books', -.16, .1, 10], ['books', .31, -.07], ['books', .6, .16]),
    at('bookshelf', .73, -1.34), at('bookshelf', -.21, -1.36), at('cardboard-box', .68, .29), at('stool', -2.02, -.48),
    at('shop', -1.72, -5.12), at('tree', 2.57, -2.36), lamp(2.02, -.29), at('bicycle', 2.55, .84, 69), flowers(-3.15, .96, 2),
    townhouses(-12),
  ]),
  town('Plaza fountain', [2.16, 1.71, 9.21, .14, 1.39, -.36, 33], sunset, '#d0a68b', [
    person(-1.47, .84, 51, 'walking'), seat('park-bench', 2.26, -.18, -45, 'crossed'), at('fountain', 0, -1.21, 0, 1.08),
    row(5, -5.6, 2.8, x => at('arch', x, -5.44)), townhouses(-11.68), lamp(1.84, -2.87), lamp(-1.84, -2.87),
    at('palm-tree', -3.28, -2.19), at('palm-tree', 3.4, -2), flowers(-3.18, -.21, 2), at('trash-can', 3.29, .21),
    path(0, 1.76, 26, .48),
  ]),
  town('Suburban driveway', [-2.22, 1.72, 8.87, -.08, 1.32, -.27, 33], clear, grass, [
    person(-.82, .63, 36, 'waving'), person(1.97, .42, -49, 'walking'),
    at('house', -.63, -5.96, 0, .96, '#8cbdba'), at('car', .72, -.39, -18, .94, '#af4335'),
    path(.14, .61, 3.36, 7.32, 0, paving), fence(-4.86, .38, 2), fence(3.14, .38, 3),
    at('mailbox', -1.94, .89, 11), at('bicycle', -2.11, -.73, -21), hedge(2.42, -.22, 3), at('tree', -3.74, -1.08),
    at('tree', 3.73, -2.42), at('house', 8.81, -7.24), road(5.28, 3.3),
  ]),
  town('Skate plaza', [-1.74, 1.15, 7.86, .11, .9, -.27, 34], morning, paving, [
    person(-.43, .38, 68, 'walking'), at('skateboard', .44, .69, 77), seat('park-bench', 1.93, -.91, -27),
    at('skateboard', 1.69, .15, 104), at('backpack', 2.79, -.88), at('stairs', -1.96, -2.23, 24),
    block('Grind ledge', stone, -.28, -.98, 2.44, .5, .41, 0, -9), block('Raised walk', stone, -2.86, -4.54, 5, 2.7, 1.44),
    at('trash-can', -2.79, .46), lamp(2.69, -2.58), at('tree', .96, -3.36), hedge(1.04, -2.74, 3), townhouses(-10.23),
  ]),
  town('Courtyard coffee break', [1.33, 1.56, 6.81, .04, 1.1, -.31], clear, '#d5b794', [
    seat('dining-chair', -.91, -.12, 71), seat('dining-chair', .72, -.11, -75, 'crossed'),
    table('cafe-table', -.1, .1, 0, ['cup-and-saucer', -.17], ['cup-and-saucer', .17], ['vase', 0, -.19, 0, .52]),
    at('pergola', 0, -.51, 0, 1, '#678c77'), flowers(-1.11, -1.53, 3), at('bicycle', -2.26, -.6, -12),
    at('shop', .21, -5.21), at('shop', 5.53, -5.21, 0, 1, '#b98959'), at('tree', -3.21, -2.91), lamp(2.51, -.62),
    at('cafe-table', 2.11, .61), at('dining-chair', 2.73, .34, -68),
  ]),
  town('Outdoor concert', [.27, 1.85, 8.04, .05, 1.31, -.26, 33], sunset, lawn, [
    person(-.42, -.58, 18, 'waving', .25), person(1.44, 1.16, -124, 'reaching'), block('Bandstand', wood, 0, -.91, 4.64, 3.02, .25),
    on('pergola', 0, -.91, .25, 0, 1.07), on('microphone', -.24, -.19, .25), on('drum-kit', .71, -1.47, .25),
    on('guitar', -1.19, -.96, .25, 25), [-1.69, 1.69].map(x => on('speaker', x, -.13, .25)),
    at('park-bench', -1.44, 1.92, 169), at('basket', -.3, 1.81), hedge(-5.14, -2.94, 8), trees('tree', -7, -5.52, 6), ridge(-1),
  ]),
  town('Basketball court', [-2.39, 1.81, 9.64, .14, 1.52, -.62, 33], noon, grass, [
    person(.42, .25, 133, 'reaching'), person(-.71, -.91, -17, 'hips'), at('basketball-hoop', 1.24, -2.5, -7),
    ground('Court', '#b5684e', 0, .77, 9.1, 8.2, 0, .008), ground('Key', '#487a89', 1.18, -1.29, 3.08, 3.63, 0, .014),
    [-.42, 2.78].map(x => ground('Key line', '#fbefca', x, -1.32, .1, 3.8, 0, .02)),
    ground('Free throw line', '#fbefca', 1.18, .61, 3.3, .1, 0, .02), ground('Baseline', '#fbefca', 0, -3.15, 9, .1, 0, .02),
    at('park-bench', -2.92, -1.81, 39), at('backpack', -2.61, -.82), at('trash-can', -3.84, -.28),
    fence(-6, -3.51, 7), trees('tree', -7.6, -5.48, 6), townhouses(-13),
  ]),
  town('Evening busker', [1.24, 1.44, 6.4, -.02, 1.1, -.49], sunset, stone, [
    person(-.42, -.43, 27), at('microphone', -.36, -.03), at('guitar', .27, -.09, -34),
    at('speaker', -1.17, -.5), at('backpack', -.99, -.04), seat('park-bench', 1.66, -.66, -39, 'crossed'),
    at('shop', -.33, -4.49, 0, .96, '#bd7759'), at('tree', -2.36, -.77), lamp(1.17, -1.78), at('trash-can', 2.66, -.27),
    flowers(-1.95, -1.54, 2), at('bicycle', 2.92, -1.13, 16), road(4.21, 5.4), townhouses(-12.11),
  ]),

  // Travel
  travel('Bus stop with luggage', [-1.81, 1.52, 8.77, .11, 1.19, -.41], morning, paving, [
    seat('park-bench', -.94, .07, 14, 'sitting', -.33), person(.89, .34, -26), at('bus', -.14, -3.47, 88),
    at('suitcase', .53, .47, -6), at('umbrella', 1.77, .64), at('backpack', -.31, .29),
    at('street-sign', 2.12, -.36), lamp(-2.48, -.47), at('trash-can', 2.74, .18), road(-3.52, 4.53),
    trees('tree', -6, -7.17, 6), townhouses(-13.36), flowers(-3.49, .26, 1),
  ]),
  travel('Taxi rank', [2.51, 1.92, 9.99, -.09, 1.22, -.31, 31], clear, stone, [
    person(.79, 1.46, -142, 'waving'), person(-1.42, 1.56, 83), at('suitcase', 1.28, 1.51), at('suitcase', -1.77, 1.53, 33, .8),
    road(-1.69, 5.33), at('car', -.24, -.44, -84, 1, '#fbb933'), at('car', 5.01, -.67, -90, 1, '#f1ac25'),
    at('traffic-light', -2.86, 1.33, -58), lamp(2.57, 1.44), at('fire-hydrant', 3.24, 1.48),
    row(3, -5.4, 5.4, (x, i) => at('shop', x, -7.06, 0, 1, ['#c78560', '#8a9c96', '#cbb8aa'][i])),
    at('traffic-cone', -3.11, .29), at('street-sign', -1.44, -4.9),
  ]),
  travel('Airfield departure', [-3.77, 2.36, 13.89, -.13, 1.87, -.69, 33], clear, paving, [
    person(-1.68, 2.8, 49, 'walking'), person(1.71, 2.19, -34, 'waving'), at('airplane', .64, -2.82, -49),
    at('suitcase', -2.16, 2.78, -14), at('suitcase', 1.23, 2.31, 11, .81), at('backpack', 2.19, 2.39),
    row(5, -5.4, 2.46, x => at('traffic-cone', x, 1.16, 0, .79)),
    ground('Taxi line', '#f3c357', .34, 1.86, 26, .12, 0, .011), at('truck', -6.11, -6.08, 74, .83),
    block('Hangar', '#7a95ad', 6, -12, 12, 6, 4), block('Hangar door', '#495c70', 6, -8.94, 9, .1, 3.73),
    ridge(-6, .85), lamp(-5.99, .31),
  ]),
  travel('Helicopter landing pad', [3.22, 3.39, 11.08, .08, 1.11, -.61, 34], noon, '#676c72', [
    person(-1.38, 1.48, 112, 'waving'), at('helicopter', -.15, -1.6, 43, .94),
    [-1, 1].map(x => ground('Landing H', '#ede8cf', x, .13, .31, 4.23, 0, .011)),
    ground('Landing H', '#ede8cf', 0, .13, 2, .39, 0, .011),
    [-3.5, 3.5].map(x => [at('traffic-cone', x, 2.06), at('traffic-cone', x, -3.45), lamp(x * 1.43, -1.12)]),
    at('suitcase', -2.1, 1.33, -24), at('cardboard-box', 2.59, 1.41), fence(-8, -6, 9), ridge(0, 1.11), pines(-9, -10, 9),
  ]),
  travel('Roadside breakdown', [-2.73, 1.67, 8.63, .05, 1.01, -.51], sunset, '#ab955c', [
    person(1.13, .47, -131, 'kneeling'), person(-1.46, .21, 72, 'hips'), at('car', -.31, -1.48, 52, 1, '#3d6874'),
    at('traffic-cone', 2.32, .37), at('traffic-cone', -2.63, -.38), at('street-sign', 3.01, -2.71), road(-1.59, 4.84),
    at('rock', -2.66, 1.23, 20, .84), at('bush', 2.86, 1.72), fence(-8.32, -4.68, 9), at('truck', -7.78, -2.72, 90),
    ridge(-2.69, 1.31, '#8d725f'), pines(-6, -7.2, 7),
  ]),
  travel('Delivery bay', [-2.28, 2.09, 10.83, -.28, 1.33, -.67, 34], clear, paving, [
    person(.28, .79, 41, 'walking'), person(2.57, -.36, -79), at('truck', -1.22, -1.23, -64),
    row(2, 1.66, .87, (x, i) => row(2 - i, 0, .49, y => on('cardboard-box', x, .57, y))),
    at('traffic-cone', -.64, 1.16), at('traffic-cone', -2.83, 1.66), at('ladder', 4.03, -1.84, -31), at('tree', 6.62, -4.67), townhouses(-12),
    row(4, -4.5, 3, (x, i) => at(i === 2 ? 'wall-with-door' : 'wall', x, -5.14, 0, [1, 1.93, 1], '#8a7771')),
    block('Warehouse doors', '#586771', -2.46, -5, 4.37, .1, 3.97), lamp(2.86, -3.17),
    [-2.88, 1.33].map(x => ground('Bay line', '#edbe56', x, -.64, .1, 7.66, 0, .013)),
  ]),
  travel('Mountain road overlook', [2.62, 1.79, 9.71, -.12, 1.27, -.82], morning, grass, [
    person(-.56, -.91, 148), at('car', 1.72, -.01, -34, 1, '#cc6742'), at('bicycle', -1.92, -.79, 54),
    at('street-sign', -2.97, -1.18, 24), road(.39, 4.97), fence(-8, -2.36, 9),
    ridge(-2.73, 1.22), ridge(14.26, .87), at('pine-tree', -4.26, -3.44, 32, 1.26), at('pine-tree', 3.78, -3.86),
    at('rock', -2.63, 1.89), at('bush', -2.11, -2.99), at('bush', 1.66, -3.32),
  ]),
  travel('Cycle path', [1.15, 1.39, 7.6, .18, 1.06, -.62, 32], clear, lawn, [
    person(-.27, -.52, 42, 'hips'), at('bicycle', -.36, .01, 59, 1, '#df5f36'), at('bicycle', 1.86, -.42, -18),
    path(.21, 0, 2.38, 38, 23, '#bda688'), at('street-sign', 1.25, -1.26), at('park-bench', -2.09, .23, 81),
    at('backpack', -1.63, .79), at('tree', -2.84, -.92), trees('tree', .71, -3.88, 4), at('tree', 3.07, .33),
    hedge(-5.6, -1.96, 3), hedge(1.31, -2.51, 3), lamp(-2.89, -3.07), ridge(.26, .93),
  ]),
  travel('Ferry queue', [-1.18, 1.76, 8.41, .07, 1.31, -.52, 33], clear, sea, [
    person(-.95, -.14, 18, 'walking'), person(.83, .58, -65), at('suitcase', .43, .71, 23), at('backpack', -1.62, .19),
    path(0, .91, 18, 6.09, 0, paving), at('sailboat', -.72, -8.14, 81), at('rowing-boat', 3.4, -5.15, 21),
    fence(-5.38, -1.84, 3), fence(2.57, -1.84, 3), at('park-bench', -2.43, -.56, 37), lamp(2, -.56),
    at('street-sign', -1.81, -1.43), at('trash-can', 2.6, -.42), ridge(-7.92, .62),
  ]),
  travel('Motor court motel', [2.79, 1.67, 9.54, .06, 1.33, -.47, 34], sunset, asphalt, [
    person(-1.58, .38, 46, 'walking'), at('suitcase', -1.93, .12, -13), at('car', 1.22, -.24, -27, 1, '#6d9f9c'),
    row(6, -7.5, 3, (x, i) => at(i % 2 ? 'wall-with-door' : 'wall-with-window', x, -3.43, 0, [1, 1.11, 1], '#d39b7b')),
    block('Motel canopy', '#477c80', 0, -2.89, 18.2, 1.51, .26, 2.86),
    row(4, -6, 4, x => block('Porch post', '#e6d5be', x, -2.26, .13, .13, 2.86)),
    path(0, -2.77, 19, 1.72), flowers(-1.94, -2.64, 2), at('palm-tree', -3.37, -.03), at('palm-tree', 4.17, -1.03),
    row(4, -3.01, 2.82, x => ground('Parking line', '#fff2d7', x, .44, .074, 4.36, 0, .012)),
    ridge(-3, 1.07),
  ]),

  // Coast and water
  water('Marina boardwalk', [1.89, 1.77, 8.86, .02, 1.44, -.29, 34], clear, sea, [
    person(-.38, .44, 32, 'walking'), person(.64, -1.33, -49, 'waving'), pier(0, 1.04, 2.94, 9),
    boat(-3.53, -4.76, 34, .9), boat(4.19, -7.91, -31), boat(-.47, -14.94, 59, .68), at('rowing-boat', 3.56, -.19, 83),
    lamp(-1.27, -.76), at('basket', .91, 1.21), at('backpack', -1.04, .93), ridge(5, .75),
  ]),
  water('Surf lesson', [-1.31, 1.47, 6.38, .1, 1.09, -.03, 34], noon, sea, [
    beach(-1.69), person(-.69, .13, 48, 'reaching'), person(.61, -.11, -38, 'hips'),
    at('surfboard', -1.31, -.06, 14), at('surfboard', 1.36, -.19, -27, .9, '#ce5238'),
    at('palm-tree', 2.25, -1.18), at('palm-tree', -2.52, -.99, 34, .88), rocks(1.93, -.63, 3),
    at('backpack', -1.81, .55), at('soccer-ball', 1.11, .41), boat(3.34, -11.61, 76, .56),
  ]),
  water('Boathouse dock', [2.63, 1.94, 8.33, -.02, 1.22, -.43, 33], morning, lake, [
    person(.36, -.31, -64, 'kneeling'), pier(1.1, .45, 2.5, 6.8), at('rowing-boat', -1.71, -.41, 81),
    at('house', .32, -6.78, 0, .85, '#982f27'), path(0, -8.72, 28, 11.64, 0, grass), pines(-9, -6.5, 3), pines(4.92, -5, 3),
    at('ladder', 1.73, -2.13, -39), at('basket', 1.67, .53), at('cardboard-box', .97, 1.36, -7), lamp(2.07, -1.12), ridge(.19, 1.29),
  ]),
  water('Cove picnic', [1.51, 1.92, 6.31, .05, .82, -.14, 35], sunset, sea, [
    beach(-2.01), person(-.89, -.07, 69, 'kneeling'), person(.94, .04, -63, 'kneeling'),
    at('rug', 0, .06, 6, [1.43, 1, 1.14], '#af4f36'), on('basket', .15, -.27, .022), on('bottle', -.34, -.11, .022),
    on('fruit-bowl', -.01, .29, .022), on('wine-glass', -.43, .33, .022), on('wine-glass', .47, .23, .022),
    at('umbrella', 1.92, -.71), at('handbag', -1.35, .94), rocks(-3.16, -1.36, 3), rocks(2.31, -1.66, 3),
    at('palm-tree', -2.44, -.11), boat(1.2, -16, -67, .76),
  ]),
  water('Fishing pier', [-2.01, 1.82, 8.41, .04, 1.08, -.46], morning, lake, [
    person(.69, -.6, 147), seat('stool', -.84, -.35, -103), pier(0, 2.38, 2.61, 7.77),
    at('basket', .14, -.47), at('backpack', -.83, .57), at('rowing-boat', 2.94, -1.8, -69),
    path(0, -15, 50, 7, 0, lawn), ridge(-.4, 1.16), pines(-11.82, -12.94, 11), rocks(-6, -11.32, 6), at('rock', -2.63, -2.87, 0, .86),
  ]),
  water('Beach volleyball court', [1.06, 1.49, 8.99, .18, 1.16, -.47, 33], clear, sea, [
    beach(-3.12), person(-1.76, .19, 65, 'hips'), person(1.44, -.47, -46, 'reaching'), at('soccer-ball', -1.07, .47, 0, 1, '#ecb940'),
    [-2.7, 2.7].map(x => block('Net post', '#a54e31', x, -1.36, .09, .09, 2.61)),
    row(6, 1.52, .17, y => block('Net cord', '#f7f2dd', 0, -1.36, 5.36, .034, .022, y)),
    row(26, -2.5, .2, x => block('Net cord', '#f7f2dd', x, -1.36, .03, .03, .85, 1.52)),
    ground('Sideline', '#eee6cd', .03, .94, 5.48, .065, 0, .017), at('surfboard', 3.59, -1.43, -31),
    at('palm-tree', -3.41, -2.08), at('umbrella', -2.64, 1.37), at('backpack', 2.58, .43), boat(-2.16, -12.66, 65, .6),
  ]),
  water('Island dock market', [-1.89, 1.97, 7.76, .17, 1.2, -.28, 33], noon, sea, [
    person(.71, -.92, -19), person(-.56, .67, 132), path(0, .63, 19, 5.48, 0, paving),
    stalls(.43, -.24, '#337d92', [['basket', -.62], ['plate', .01], ['basket', .62]]),
    at('cardboard-box', 2.03, -.36, -16), at('basket', 1.89, .32), at('bicycle', -2.04, -.61, 63),
    lamp(-1.24, -1.68), at('palm-tree', 2.67, -1.34), fence(-3.3, -1.91, 2),
    at('rowing-boat', -1.96, -4.08, -8), boat(-5.72, -9.56, 48, .76), ridge(-7.81, .59),
  ]),
  water('Poolside terrace', [2.77, 2.37, 7.89, .01, .98, -.34, 34], clear, '#e1d1b7', [
    person(.21, .95, -43, 'walking'), seat('armchair', -2.46, .01, 52, 'crossed'),
    ground('Pool border', '#f6f1e6', .39, -1.69, 4.47, 3.93, 0, .009), ground('Swimming pool', '#41b6ce', .39, -1.69, 4.1, 3.57, 0, .016),
    table('cafe-table', -1.53, .85, 0, ['wine-glass'], ['bottle', .16, -.12]), at('armchair', 2.53, 1.19, -74),
    at('pergola', .4, -5.24), at('sofa', .48, -5.23), palms(-4.48, -4.5, 4), hedge(-5.41, -7.47, 9),
    at('planter', 3.11, -.62, 90), at('house', -.32, -12.84, 0, 1.3, '#f0dfbf'),
  ]),
  water('Rocky inlet at sunset', [-1.2, 1.22, 7.09, -.12, 1.04, -.18, 31], sunset, sea, [
    beach(-1.43), person(.18, -.19, 144), at('camera', .76, -.41, 156), at('backpack', -.33, .16),
    rocks(-4.13, -.91, 4), rocks(2.05, -1.49, 4), at('rock', -2.56, -.14, 17, 1.86), at('bush', 2.21, -.35),
    boat(-1.03, -12.2, 71, .91), ridge(13.2, .95), at('rock', 2.64, -6.83, -31, 1.27),
  ]),
  water('Lakeside wedding', [.47, 1.63, 8.18, .04, 1.33, -.32, 34], morning, lake, [
    person(-.31, -.47, 49), person(.38, -.47, -58), path(0, 2.32, 18, 9.77, 0, grass), at('arch', 0, -1.27, 0, 1.06, '#f9e8be'),
    flowers(-1.77, -.51, 1), flowers(1.77, -.51, 1), ground('Aisle', '#f7e6c6', 0, 2.51, 1.55, 6.57, 0, .017),
    [-1, 1].map(sign => [at('tree', sign * 3.05, -1.48), row(3, .88, .87, z => row(2, 1.27, .69, x => at('dining-chair', x * sign, z, -sign * 166)))]),
    ridge(-.07, 1.04), path(0, -15, 40, 7, 0, lawn), pines(-11.59, -12.91, 11), boat(-3.52, -8.19, 63, .62),
  ]),

  // Trails and camps
  wild('Pine forest campsite', [1.61, 1.48, 7.96, .03, 1.03, -.25, 32], sunset, '#9a865a', [
    person(-1.23, .21, 55, 'kneeling'), seat('stool', 1.17, -.46, -51), at('campfire', 0, .49),
    at('tent', -1.63, -2.21, 19), at('backpack', -1.69, .41), at('basket', 1.08, .54), at('guitar', 1.76, -.49, -27),
    at('pine-tree', 2.44, -1.46, 0, 1.27), rocks(-3.54, -1.21, 2), at('bush', 2.33, .12),
    pines(-7.61, -4.42, 8), pines(-8.71, -8.44, 9), ridge(2.1, 1.21),
  ]),
  wild('Trailhead', [-1.77, 1.56, 7.77, .16, 1.34, -.47, 33], morning, lawn, [
    person(.56, -.26, 149, 'walking'), person(-.36, .52, 69), path(.27, 0, 2.75, 28, -16, '#c7a275'),
    at('street-sign', -1.33, -.69), at('backpack', -1.11, .17), at('park-bench', 2.21, .22, -66), at('trash-can', 2.19, -.96),
    at('pine-tree', -2.12, -1.64), at('tree', 2.87, -1.97), fence(-6.18, -1.92, 3), at('rock', .09, -3.74, 18, .81),
    hedge(-3.21, 1.05, 2), pines(-9.4, -6.2, 5), pines(4.7, -5.89, 3), ridge(-1.71, 1.06),
  ]),
  wild('Canyon pass', [.49, 1.43, 7.33, -.06, 1.08, -.8, 36], sunset, clay, [
    person(-.34, .02, 157, 'walking'), person(.42, -1.36, -157, 'walking'),
    path(.11, -.48, 1.81, 28, -7, '#d5a173'), at('rock', -2.65, .29, 13, [2.02, 4.31, 2.22], '#b36646'),
    at('rock', 3.62, -.81, -12, [3.4, 6.38, 2.54], '#9c543c'), at('rock', -3.74, -4.1, 18, [4.05, 6.84, 3.18], '#c17354'),
    at('rock', 4.52, -5.6, -24, [2.32, 4.65, 3.22], '#9d6749'), at('bush', -1.21, -1.83, 3, .67),
    at('street-sign', 1.07, -1.16, -24, .67), rocks(-3.19, 1.11, 3), rocks(1.46, .58, 3), at('bush', 1.31, -2.67, 43, .77), ridge(-2.87, 1.39, '#b75c3d'),
  ]),
  wild('Woodland bridge', [-1.97, 1.95, 9.02, .17, 1.06, -.38], clear, lake, [
    person(-.79, .03, 71, 'walking', .18), person(.85, -.12, -69, 'waving', .18),
    block('Bridge deck', wood, 0, 0, 7.7, 2.04, .18), fence(-3, -.94, 4).map(item => ({ ...item, position: [item.position[0], .18, -.94] })),
    row(5, -3.51, 1.75, x => block('Bridge post', '#785032', x, .92, .13, .14, .93)),
    block('Hand rail', wood, 0, .92, 7.69, .12, .08, .91),
    [-1, 1].map(sign => [path(sign * 7.08, 0, 7.11, 28, 0, grass), at('tree', sign * 4.08, -1.81), at('bush', sign * 3.97, 1.04)]),
    rocks(-1.9, -4.61, 3), path(0, -12.5, 36, 7, 0, grass), pines(-9.2, -10.27, 9), ridge(.85),
  ]),
  wild('Orchard harvest', [2.27, 1.69, 8.46, .14, 1.38, -.39, 34], noon, grass, [
    person(-1.31, -.38, -129, 'reaching'), person(1.11, .06, -73, 'kneeling'), at('ladder', -1.98, -.89, 31),
    [-1, 1].map(sign => row(5, -1.88, -3.45, (z, i) => at('tree', sign * 2.71, z, 34 * i, .92, i % 2 ? '#528053' : '#6c8a3f'))),
    at('basket', .43, .32), at('basket', -.71, .17), at('cardboard-box', 1.83, -.69, -9), at('basket', 2.17, .03),
    path(0, -1, 2.07, 35, 0, '#c1a578'), fence(-6, -13.66, 7), at('house', 1.02, -18.32), ridge(10.64, .74),
  ]),
  wild('Mountain photographer', [-1.67, 1.58, 7.44, -.09, 1.26, -.68, 34], clear, '#ab9f84', [
    person(.23, -.16, 157), at('camera', .82, -.76, -173), at('backpack', -.37, .37),
    at('rock', -1.91, -.29, 15, 1.48), rocks(.35, -2.14, 4), at('bush', -2.42, .66), at('pine-tree', 2.64, -.92, 0, 1.06),
    path(0, -9.63, 42, 11.3, 0, lake), at('pine-tree', -3.59, -3.43), pines(-8.69, -13.86, 9), ridge(.41, 1.34),
  ]),
  wild('Snowbound cabin', [1.74, 1.72, 9.45, -.31, 1.35, -.4, 34], morning, '#e4eff2', [
    person(-.56, .35, 27, 'walking'), at('house', -.49, -6.2, 0, .9, '#8d5740'), at('mailbox', .56, .61, -22),
    at('park-bench', 1.71, -.42, -22), at('pine-tree', -2.48, -1.71), at('pine-tree', 3.48, -1.98, 12, 1.25),
    fence(-5.17, -.07, 2), fence(2.98, -1.53, 2), path(-.37, .06, 1.21, 6.23, -1, '#ccb998'),
    at('rock', -1.91, .36, 0, 1.31, '#e9eef4'), on('rock', 2.82, .31, 0, 91, .86, '#e1e8ed'),
    pines(-7.9, -12.66, 8), ridge(-6.11, 1.21),
  ]),
  wild('Desert base camp', [-2.21, 1.55, 8.62, .13, 1.11, -.18, 33], sunset, sand, [
    person(-.77, .11, 43, 'hips'), at('tent', 1.41, -1.5, -29, 1, '#337879'), at('car', -2.01, -2.16, -47, .92, '#eddbb6'),
    table('cafe-table', .21, .41, 0, ['mug', -.15], ['kettle', .12]), at('stool', .89, .43),
    at('backpack', 1.62, .27), at('cardboard-box', -1.26, .91, 12), at('basket', -1.86, .45),
    rocks(2.14, .11, 3), at('rock', -4.5, -1.42, 0, 1.82), ridge(.4, .81, '#b67e64'),
  ]),
  wild('Forest amphitheatre', [2.73, 2.63, 9.61, .07, 1.06, -.61, 32], clear, lawn, [
    person(.12, -1.44, 20, 'waving', .26), block('Wooden stage', wood, 0, -1.67, 4.15, 2.12, .26),
    on('microphone', -.29, -1.09, .26), on('stool', .88, -1.71, .26), on('guitar', 1.21, -1.23, .26, -28),
    [-1, 1].map(sign => [at('speaker', sign * 2.38, -1.26), row(3, .54, 1.17, z => at('park-bench', sign * 1.46, z, -sign * 164))]),
    hedge(-4.5, -3.16, 8), trees('tree', -6.2, -5.61, 5), pines(-8.71, -8.66, 9), at('tree', 3.87, -.41), at('tree', -3.76, .63),
  ]),
  wild('Riverside lunch stop', [1.78, 1.73, 7.54, -.04, .96, -.51, 32], noon, grass, [
    seat('park-bench', -.46, -.62, 11, 'crossed', -.22), at('bicycle', 1.18, -.04, -45), at('basket', .11, .37),
    at('backpack', -1.32, -.19), at('tree', -1.99, -1.31), at('bush', 1.48, -1.29), at('rock', 2.3, -.56), rocks(-3.46, -1.8, 4),
    path(0, -5.76, 40, 6.38, -6, lake), at('rowing-boat', 1.87, -5.58, -9), pines(-9.16, -10.68, 9), ridge(-3.96, .91),
  ]),

  // Gardens and landmarks
  garden('Rose garden walk', [.12, 1.56, 7.46, -.06, 1.2, -.48], clear, lawn, [
    person(-.32, .21, 21, 'walking'), person(.52, -.29, -21, 'walking'), path(0, 0, 2.06, 25),
    at('pergola', 0, -2.71, 0, 1, '#f1e6c8'), at('fountain', 0, -6.67),
    [-1, 1].map(sign => [row(4, -2.45, 1.19, z => at('planter', sign * 1.35, z, -90 * sign)),
      row(5, -4.53, 1.37, z => at('bush', sign * 2.36, z)), at('tree', sign * 3.08, -2.54)]),
    trees('tree', -7.18, -8.69, 6), fence(-7, -6, 3), fence(3, -6, 3),
  ]),
  garden('Castle gate', [-2.91, 1.67, 11.98, .09, 2.28, -.72, 36], morning, grass, [
    person(.16, .57, -163, 'walking'), person(-.46, -2.02, 35, 'hips'), path(0, -.19, 3.46, 32, 0, '#c4af8a'),
    at('arch', 0, -3.48, 0, 1.52), [-1, 1].map(sign => [at('castle-tower', sign * 3.43, -3.69, 0, .69),
      block('Castle wall', '#9e9588', sign * 6.84, -3.73, 6.38, .85, 3.46), at('rock', sign * 2.31, -1.33, 27, 1.64),
      at('pine-tree', sign * 4.19, -.47), at('bush', sign * 2.54, .04)]),
    at('house', .43, -13.91), ridge(-4.08),
  ]),
  garden('Backyard celebration', [1.4, 1.71, 7.31, .03, 1.15, -.13, 33], noon, grass, [
    person(-.28, -.84, 24, 'waving'), seat('dining-chair', 1.33, .11, -74), table('dining-table', .08, .19, 0, ['cake'], ['plate', -.46], ['fruit-bowl', .52]),
    at('dining-chair', -1.19, .33, 89), at('balloons', -1.57, -.5), at('gift-box', -1.86, .34, 22), at('gift-box', -1.39, .97, -4, 1.21),
    at('pergola', 0, -.39, 0, 1, '#975b43'), at('soccer-ball', 1.96, 1.18), hedge(-4.36, -2.49, 7),
    fence(-6.97, -3.49, 8), at('house', -1.21, -8.24), at('tree', 3.11, -1.18), at('tree', -3.26, -.99),
  ]),
  garden('Stone circle', [1.14, 1.52, 9.24, -.08, 1.28, -.66, 34], sunset, '#a6a167', [
    person(-.52, -.04, 116, 'reaching'), at('rock', .34, -.39, 39, [1.66, 1.34, 1.16]),
    row(9, -99, 24, (angle, i) => {
      const a = angle * Math.PI / 180, height = [3.41, 2.93, 3.24][i % 3];
      return at('rock', 3.12 * Math.sin(a), -3.12 * Math.cos(a), -angle, [.71, height, .76]);
    }),
    at('rock', -1.86, 1.29, 48, .87), at('bush', 2.13, .97, 35, .64), at('bush', -1.62, -1.94), ridge(-6.13, .73), trees('tree', -5.5, -10.77, 5),
  ]),
  garden('Rooftop dinner', [-1.69, 1.62, 6.81, .03, 1.09, -.34, 32], sunset, '#9f8068', [
    seat('dining-chair', -1.21, -.14, 84), seat('dining-chair', 1.21, -.05, -83),
    table('dining-table', 0, -.04, 0, ['candle'], ['bottle', .19, -.24], ['plate', -.47, 0, 89], ['plate', .51, .05, -89], ['wine-glass', -.31, -.23], ['wine-glass', .31, .22]),
    at('pergola', 0, -.61, 0, 1.09, '#734538'), block('Parapet', '#d6b094', 0, -2.56, 18, .3, .95),
    flowers(-1.78, -1.53, 4), at('house-plant', -2.28, .08, 24, 1.4), at('house-plant', 2.32, .29, -24, 1.3),
    row(10, -11, 2.72, (x, i) => {
      const z = -11.19 - i % 2, h = [3.72, 2.05, 3.19, 2.76, 1.31, 3.97][i % 6];
      const width = i % 2 ? 2.25 : 1.78;
      return [
        block('City building', ['#8f8181', '#737887', '#7c7785'][i % 3], x, z, width, 3, h),
        row(Math.floor(h / .64), h - .54, -.64, (y, j) =>
          block('Office windows', (i + j) % 3 ? '#485164' : '#ffda8e', x, z + 1.51, width - .32, .03, .27, y)),
      ];
    }),
    ridge(1, .43),
  ]),
  garden('Village green', [1.53, 1.81, 8.93, .13, 1.23, -.41, 33], clear, grass, [
    person(-.66, .11, 29, 'walking'), seat('park-bench', 1.58, -.18, -49, 'crossed'),
    path(-.86, -.06, 1.69, 20, -14, '#d7b97f'), at('tree', 2.27, -1.83, 13, 1.23), at('tree', -3.08, .12, 0, 1.1),
    at('mailbox', -1.87, -.28, 25), at('bicycle', 2.91, .34, 42), hedge(1.42, -2.99, 4), lamp(.37, -1.96),
    fence(-6.51, -3.71, 3), fence(1.78, -3.71, 4), townhouses(-8.43), at('castle-tower', 0, -14.76, 0, .73),
  ]),
  garden('Temple steps', [-1.73, 1.24, 8.23, 0, 1.55, -.89, 35], clear, stone, [
    person(.69, .62, -151, 'walking'), person(-.72, -2.39, 38, 'standing', 1.44),
    at('stairs', 0, -.88, 0, [3, 1, 1]), block('Temple platform', '#c5baa9', 0, -4.13, 10, 4.35, 1.44),
    row(6, -4.25, 1.7, x => on('column', x, -3.15, 1.44)), block('Lintel', '#dac8b1', 0, -3.21, 10.12, 1.12, .32, 4.2),
    on('arch', 0, -5.11, 1.44), [-1, 1].map(sign => [at('column', sign * 2.28, -.88), at('planter', sign * 2.28, -.23),
      at('tree', sign * 4.2, -.86)]), ridge(3.21, 1.17),
  ]),
  garden('Garden painting class', [1.93, 1.58, 7.02, .16, 1.08, -.25, 31], morning, grass, [
    person(.71, .01, -129, 'reaching'), seat('stool', -.99, .43, 158), at('easel', .1, -.81, 13), at('easel', -1.16, -.57, -14),
    table('cafe-table', 1.69, .48, 0, ['vase'], ['mug', .19]), at('basket', -.36, .89), at('backpack', -1.92, .27),
    at('arch', -.06, -3.63, 0, 1.14), at('fountain', .19, -6.74), at('tree', 2.52, -1.79),
    hedge(-5.3, -2.21, 4), hedge(1.31, -2.32, 4), flowers(-2.82, -1.04, 2), trees('tree', -5.28, -9.03, 5),
  ]),
  garden('Lantern courtyard at night', [.51, 1.6, 7.96, .06, 1.13, -.58, 33], [37, 37, .66], '#878797', [
    person(-.23, .3, 46, 'walking'), seat('park-bench', 1.69, -.61, -53), at('fountain', -.73, -2.31, 0, .86),
    at('campfire', -1.38, .13, 0, .78), [-1, 1].map(sign => at('street-lamp', sign * 2.25, -.39, 0, .84)),
    row(5, -5.6, 2.8, x => at('arch', x, -4.81)), [-1, 1].map(sign => [lamp(sign * 1.76, -3.84),
      at('tree', sign * 3.85, -3.51, 0, .84), at('planter', sign * 2.38, .37)]),
    row(7, -2.89, .96, x => at('candle', x, 1.34)), townhouses(-11.41),
  ]),
  garden('Cliffside lookout', [2.12, 1.85, 8.7, .06, 1.3, -.66, 32], morning, sea, [
    person(-.39, -.87, 163), person(.34, -.84, -147), path(0, 2.12, 14, 7.46, 0, stone),
    fence(-4, -1.47, 5), at('park-bench', 1.88, .54, -108), at('backpack', 1.46, 1.37, -56), lamp(-1.91, -.57),
    at('pine-tree', 3.31, -.04), at('bush', 2.76, -.86), at('rock', -2.56, .19, 0, 1.46), at('bush', -2.41, .84),
    boat(-6.46, -11.56, -42, .83), at('castle-tower', 5.82, -11.13, 0, .69), rocks(3.69, -9.63, 6), ridge(-9.48, .74),
  ]),
];
