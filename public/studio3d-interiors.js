// Three bays across the back of each set, with side walls returning towards the camera. Keep the fourth
// wall open for the camera. Each plan lists its own furniture, table settings and people.
import { at, on, person, seat, table, ground, block, row, setting } from './studio3d-layout.js';

const wood = '#ac805e', walnut = '#755543', tile = '#c4bdae', slate = '#657078', oak = '#d8ad7c';
const morning = [-29, 28, 2.3], day = [25, 37, 2.1], soft = [-22, 39, 1.75], evening = [26, 23, 2.1];
const bay = { wall: 'wall', window: 'wall-with-window', door: 'wall-with-door', arch: 'arch' };
function rooms(group) {
  return (name, back, colour, shot, items, { light = day, floor = wood, span = 2.4, side = 'wall', view = 'tree' } = {}) => {
    const walls = back.split(' ').map((kind, i) => at(bay[kind], (i - 1) * span, -2.4, 0,
      kind === 'arch' ? [span / 2.8, 1.1, 1] : [span / 3, 1.25, 1], colour));
    const ends = [-1, 1].map(sign => [
      at(bay[side], sign * span * 1.5, -.9, -90 * sign, [1, 1.25, 1], colour),
      at('wall', sign * span * 1.5, 2.1, -90 * sign, [1, 1.25, 1], colour),
    ]);
    const outside = back === 'wall wall wall' || back === 'wall door wall' ? [] : [
      at(view, -2.8, -7, 20, .95), at(view, 2.7, -9, -32, 1.2), back.includes('arch') ? ground('Courtyard', tile, 0, -7.1, 16, 7) : at('bush', .2, -4.8, 12, 1.5),
    ];
    return setting(name, 'Interior', group, shot, light, [
      items, walls, ends, block('Ceiling', '#eee4d3', 0, -1.3, span * 3 + .1, 2.4, .12, 3.25), ground('Floor', floor, 0, .4, span * 3, 8), outside,
    ]);
  };
}
const home = rooms('At home'), food = rooms('Food and drink'), arts = rooms('Art and music');
const work = rooms('Work and study'), publicRoom = rooms('Public places');
const rug = (x, z, colour, size = 1, angle = 0) => at('rug', x, z, angle, [size, 1, size], colour);
const art = (x, y = 1.4, size = 1) => on('picture-frame', x, -2.324, y, 0, size);
const clock = x => on('wall-clock', x, -2.315, 1.86, 0, 1.18);
const drapes = (x, colour) => on('curtains', x, -2.15, .04, 0, [.83, 1.15, 1], colour);
const pendant = (x, z, y = 1.85, colour) => on('ceiling-lamp', x, z, y, 0, [1, (3.25 - y) / .9, 1], colour);
const shelves = (x, count) => row(count, x, .96, u => at('bookshelf', u, -2.11));
const plant = (x, z, size = 1) => at('house-plant', x, z, 20, size);
const bar = (x, z, count) => row(count, x, .72, u => at('bar-stool', u, z, 180));
const stage = (colour, x, z, w, d) => block('Stage', colour, x, z, w, d, .18);

export const INTERIORS = [
  // Homes
  home('Fireside reading room', 'window wall door', '#48665c', [1.6, 1.64, 6.3, -.2, 1, -.3], [
    seat('armchair', -1.15, -.62, 30, 'crossed'), at('floor-lamp', -1.98, -1.05),
    table('fireplace', 0, -2.08, 0, ['candle', -.61], ['vase', .52]), art(0, 1.46, 1.32),
    rug(0, .14, '#914332', 1.44), table('coffee-table', -.1, .43, -8, ['books', -.25, 0, 14], ['mug', .24]),
    at('sofa', 1.72, -.05, -64, 1, '#764738'), plant(1.31, -1.83, 1.2), drapes(-2.4, '#d5a052'),
  ], { light: morning, floor: walnut }),
  home('Coastal bedroom', 'wall wall window', '#bcdbd7', [-1.8, 1.72, 6.4, .15, .95, -.45], [
    person(1.37, -.58, 118, 'reaching'), at('bed', -.22, -1.1), rug(-.2, .98, '#498998', 1.3),
    art(-.2, 1.52, 1.6), table('stool', -1.48, -1.65, 0, ['table-lamp']), at('wardrobe', -2.65, -1.73),
    at('mirror', 2.42, -.55, -40), at('suitcase', 1.48, .75, -33), at('handbag', 1.04, 1, 20),
    drapes(2.4, '#fff3d3'), plant(-2.28, -.3), pendant(-.24, -.3, 2.28),
  ], { floor: oak, view: 'palm-tree' }),
  home('Breakfast kitchen', 'wall window door', '#e7d5aa', [1.15, 1.84, 5.65, -.16, 1.05, -.65, 35], [
    person(-.83, -1.08, -140), at('fridge', -2.32, -1.91), at('cooker', -1.32, -1.98),
    on('frying-pan', -1.47, -1.845, .917, -5), at('kitchen-counter', -.065, -1.98), on('kettle', -.6, -1.9, .9),
    table('dining-table', .32, .35, -6, ['plate', -.5, 0, -75], ['fruit-bowl', .06, .08], ['mug', .57, -.09]),
    seat('dining-chair', 1.55, .43, -90), at('dining-chair', -.94, .4, 81), clock(1.35), pendant(.27, -.24),
    plant(2.88, -.56), at('rug', -.44, -.94, 0, [.7, .8, .45], '#42827d'),
  ], { floor: tile, light: morning }),
  home('Loft staircase', 'window door wall', '#bfc5c1', [-2, 1.79, 7.15, .3, 1.05, -.28], [
    person(-.65, .08, 65, 'walking'), at('stairs', 1.43, -1.05, 0, [1.24, 1, 1]),
    block('Landing', walnut, 1.45, -2.21, 1.48, .25, .16, 1.28), art(2.7, 1.64), at('bicycle', -2.28, -1.58, 74),
    at('stool', -1.84, -.43, 18), at('backpack', -1.64, -.02, 13), rug(.03, .98, '#246b78', 1.06),
    at('floor-lamp', 2.6, -.23), plant(-2.83, -1.84, 1.33), pendant(-.3, -.3, 2.36),
  ], { floor: slate, light: soft }),
  home('Dress rehearsal at the vanity', 'door wall window', '#c79691', [.9, 1.39, 5.28, .04, 1, -.8], [
    person(-.27, -.45, 154, 'hips'), at('mirror', .34, -1.71, -23), drapes(2.4, '#763f57'),
    table('desk', 1.96, -1.49, -10, ['table-lamp', .49], ['handbag', .01, .05], ['vase', -.47, -.04, 0, .73]),
    at('stool', 1.79, -.75), at('wardrobe', -.9, -1.92), at('suitcase', -1.82, -.85, 21),
    rug(.05, .5, '#863b57', 1.2), pendant(.32, -.26, 2.17),
  ], { light: soft, floor: oak }),
  home('Game night', 'door wall wall', '#748aa1', [-1.6, 1.89, 5.8, 0, .92, -.25], [
    seat('sofa', 0, -1.22, 0, 'sitting', -.39), seat('armchair', 1.55, -.26, -56, 'crossed'),
    table('coffee-table', .05, -.04, 0, ['toy-blocks', .08], ['mug', -.4, -.11], ['mug', .38, .1]),
    rug(0, .05, '#a34a30', 1.38), at('tv', -1.82, -.22, 63), at('floor-lamp', 1.38, -1.78), art(0, 1.22, 1.5),
    shelves(2.32, 1), plant(-1.32, -1.77), at('cushion', -.42, .92, 32),
  ], { light: evening, floor: walnut }),
  home('Sunroom conservatory', 'window window window', '#d3dfc7', [1.85, 1.55, 6.95, -.1, 1, -.32], [
    seat('park-bench', -.82, -.66, 12, 'crossed'), at('armchair', 1.3, .11, -47, 1, '#bf9448'),
    table('cafe-table', .24, .25, 0, ['cup-and-saucer', .1], ['books', -.12, -.05]),
    row(3, -2.38, 2.38, x => at('planter', x, -1.97)), plant(-2.34, -.66, 1.65), plant(1.22, -1.71, 1.43),
    plant(2.42, .08, .86), at('basket', -1.57, .11), rug(.1, .77, '#788e68', 1.09, 8),
  ], { side: 'window', light: morning, floor: tile, view: 'palm-tree' }),
  home('Moving day', 'wall window door', '#d5c6b1', [-.8, 1.5, 6.18, .14, 1, -.2], [
    person(.85, -.42, -44, 'hips'), person(-1.08, .47, 65, 'walking'), at('sofa', -.45, -1.51, 3),
    at('ladder', -2, -1.14, 20), at('cardboard-box', -.68, -.54, 8), at('cardboard-box', 1.94, .26, -23),
    on('cardboard-box', 1.94, .26, .49, -33, .9), at('cardboard-box', 1.73, -.74, 5), at('books', -.47, .43),
    at('guitar', 1.03, -1.83, -15), plant(-2.49, .19), at('rug', .26, 1.55, 12, [.98, 1, .47]),
  ], { floor: oak }),
  home('Cabin dining room', 'window wall window', '#96755a', [2.39, 1.79, 5.64, 0, .97, -.12, 33], [
    seat('dining-chair', -1.25, -.08, 78), seat('dining-chair', 1.25, -.08, -78),
    table('dining-table', 0, 0, 0, ['plate', -.5, 0, 90], ['plate', .5, 0, -90], ['bottle', .17, -.27], ['candle'], ['wine-glass', -.33, -.23], ['wine-glass', .35, .24]),
    table('fireplace', 0, -2.08, 0, ['books', -.33], ['candle', .48]), clock(.05),
    at('basket', -2.72, -1.82, 0, .9), at('floor-lamp', 1.62, -1.67), pendant(0, -.24, 1.84), rug(.02, .08, '#753828', 1.65),
  ], { floor: walnut, light: evening, view: 'pine-tree' }),
  home('Yoga by the window', 'door window wall', '#d9cdb7', [-1.8, 1.28, 5.47, 0, .85, -.18], [
    person(-.3, -.09, 24, 'kneeling'), rug(-.28, -.08, '#42786e', .88, 67), at('mirror', 1.74, -1.39, -28),
    table('coffee-table', -.12, -1.73, 0, ['candle', -.22], ['vase', .23], ['candle', -.43, 0, 0, .73]),
    plant(-1.41, -1.66, 1.54), plant(2.43, -.58), at('dumbbell', 1.09, .61, 15), at('dumbbell', 1.16, .34, 18),
    drapes(0, '#bb8a64'), at('cushion', -1.61, .48, 27),
  ], { floor: oak, light: morning }),

  // Kitchens, cafés and places to meet
  food('Cake shop', 'wall door window', '#e6bdad', [-1.47, 1.66, 5.61, -.06, 1.09, -.03, 33], [
    person(-.32, -.81, 27), person(1.19, .49, -117), table('counter', -.19, 0, 0, ['cake', -.61], ['cake', .02, .08, 0, .78], ['vase', .72, -.07]),
    at('fridge', -2.15, -1.83, 0, 1, '#8db1ab'), at('kitchen-counter', 1.92, -1.98), on('fruit-bowl', 1.48, -1.98, .9),
    pendant(-.84, -.16, 1.97), pendant(.58, -.16, 1.97), at('balloons', -1.82, .09), clock(-1.27),
    at('gift-box', 1.71, .15), at('planter', 2.42, .81),
  ], { floor: tile, light: soft }),
  food('Jazz café', 'window wall wall', '#3e485a', [1.26, 1.72, 6.68, 0, 1.04, -.41], [
    person(-.17, -1.29, -14), at('microphone', -.12, -.92), at('piano', 1.59, -1.84, -9), at('stool', 1.63, -1.1),
    at('speaker', -.93, -1.43), at('guitar', .59, -1.31, -23), drapes(-2.4, '#a44039'), art(-.25, 1.4, 1.32),
    table('cafe-table', -1.22, .21, 0, ['wine-glass', -.18], ['candle', .13, -.12]), seat('dining-chair', -1.94, .31, 107),
    table('cafe-table', 1.56, .7, 0, ['bottle', -.12, -.1], ['wine-glass', .11]), at('dining-chair', 2.29, .59, -101),
    rug(-.04, -1.24, '#912a36'), pendant(-1.27, -.23, 1.87, '#dba24e'),
  ], { floor: walnut, light: evening }),
  food('Hotel breakfast buffet', 'window wall window', '#c6b386', [-2.4, 1.84, 6.22, .12, .99, -.39, 34], [
    person(.03, -.62, 117), table('counter', -1, -1.71, 0, ['plate', -.58], ['fruit-bowl'], ['cake', .66]),
    table('counter', 1, -1.71, 0, ['kettle', -.63], ['cup-and-saucer', -.22], ['cup-and-saucer', .1], ['vase', .62]),
    at('column', -2.82, -1.15), at('column', 2.82, -1.15), clock(0),
    table('dining-table', -1.49, .82, 12, ['vase', 0, 0, 0, .58], ['plate', -.5], ['plate', .5]),
    at('dining-chair', -2.59, .24, 66), seat('dining-chair', 2.31, .69, -72),
    table('cafe-table', 1.53, .76, 0, ['cup-and-saucer']), plant(2.74, -.43),
  ], { floor: tile, span: 2.7, view: 'palm-tree' }),
  food('Diner booth', 'window window wall', '#7ba6a2', [1.27, 1.58, 4.67, -.18, .93, -.51, 34], [
    seat('park-bench', -1, -.6, 90), seat('park-bench', 1, -.6, -90),
    table('dining-table', 0, -.63, 90, ['plate', -.31, -.18, -90, .82], ['cup-and-saucer', .12, .11], ['kettle', .51]),
    at('sofa', 2.72, -.77, -90), on('picture-frame', 1.86, -2.324, 1.28), clock(1.03), pendant(0, -.55, 1.67, '#b43529'),
    ground('Aisle', '#608584', 0, 1.27, 7.2, 1.55, 0, .008), at('planter', -2.38, -1.58), at('handbag', -.99, .54),
  ], { floor: '#ead5ac', light: morning }),
  food('Wine tasting cellar', 'arch wall arch', '#876751', [-.42, 1.59, 6.38, .09, 1, -.14], [
    seat('dining-chair', -1.24, .17, 81, 'crossed'), person(1.2, -.33, -69),
    table('dining-table', 0, .05, -6, ['bottle', -.17, -.14], ['wine-glass', -.49, -.05], ['wine-glass', .52], ['fruit-bowl', .04, .15]),
    row(3, .98, .5, y => [block('Wine shelf', walnut, 0, -2.11, 1.95, .36, .05, y - .05),
      row(7, -.78, .26, x => on('bottle', x, -2.07, y, 0, 1.14, x < 0 ? '#682e32' : '#335842'))]),
    at('column', -1.47, -1.79), at('column', 1.47, -1.79), at('floor-lamp', 2.23, -.27),
    block('Cellar wall', '#604633', 0, -5.13, 14, .3, 3.6), row(5, -4, 2, x => at('column', x, -4.51)), at('basket', -1.91, -.84),
  ], { span: 2.8, floor: '#957a6a', view: 'wall', light: evening }),
  food('Supper club', 'wall arch wall', '#844240', [2.3, 2.03, 6.78, 0, .91, -.52], [
    person(-.28, -.92, 19, 'walking'), at('column', -1.71, -1.79), at('column', 1.71, -1.79),
    table('cafe-table', -1.25, .02, 0, ['bottle', .11], ['wine-glass', -.2], ['candle', 0, -.18]),
    seat('dining-chair', -1.98, -.08, 66), at('dining-chair', -.92, .77, -149),
    table('cafe-table', 1.59, .1, 0, ['vase', -.13, -.11, 0, .68], ['wine-glass', .12]), at('dining-chair', 1.22, -.5, 22), at('dining-chair', 2.24, .49, -127),
    pendant(-1.31, -.26, 1.71), pendant(1.42, -.26, 1.71), art(-2.54), art(2.54), rug(0, -.47, '#692d40', .84, 90),
  ], { span: 2.7, floor: walnut, light: evening }),
  food('Brass rail bar', 'wall wall door', '#255354', [-2.08, 1.47, 5.21, 0, 1.16, -.44, 33], [
    person(.09, -1.03, 8), person(1.88, .46, -113, 'hips'), table('counter', -.76, -.34, 0, ['bottle', -.38], ['wine-glass', .12], ['wine-glass', .36]),
    table('counter', 1.24, -.34, 0, ['candle', -.55], ['fruit-bowl', .41]), bar(-1.25, .39, 4),
    row(2, 1.17, .55, y => [block('Oak shelf', wood, -.63, -2.13, 2.87, .4, .06, y - .06),
      row(9, -1.87, .31, (x, i) => on('bottle', x, -2.05, y, 0, i % 2 ? 1 : 1.26, ['#723c23', '#27564a', '#762538'][i % 3]))]),
    block('Foot rail', '#bb9657', .24, .13, 3.92, .05, .06, .19), pendant(-1.25, -.45, 1.78, '#b5a355'), pendant(1.2, -.45, 1.78, '#b5a355'),
    plant(-2.61, -.63, 1.4),
  ], { floor: walnut, light: soft }),
  food('Tea room', 'wall window wall', '#bdd0ba', [-1.21, 1.37, 5.67, -.12, .81, -.39], [
    person(-1.14, -.1, 90, 'kneeling'), person(1.14, -.1, -90, 'kneeling'),
    table('coffee-table', 0, -.1, 0, ['cup-and-saucer', -.38], ['kettle', -.06, -.04], ['cup-and-saucer', .36]),
    rug(0, -.09, '#746754', 1.7), at('cushion', -1.96, .49, 71), at('cushion', 2.08, -.6, -56),
    block('Window bench', walnut, 0, -2.06, 3.72, .49, .46), on('vase', -.81, -2, .46, 0, 1.46), on('candle', .69, -2, .46),
    art(1.86, 1.16, 1.27), plant(-2.18, -1.62, 1.45), drapes(0, '#92644a'),
  ], { light: morning, floor: oak, side: 'window' }),
  food('Cooking class', 'door wall window', '#abbea8', [1.71, 2.2, 5.75, -.04, .97, -.35, 34], [
    person(.25, -.6, 15), at('fridge', -1.28, -1.9), at('cooker', -.41, -1.98), on('cooking-pot', -.27, -1.84, .917),
    at('kitchen-counter', .89, -1.98), on('kettle', .54, -1.91, .9), clock(-.24),
    table('counter', 0, .21, 0, ['fruit-bowl', -.65], ['plate', .04], ['frying-pan', .52, .07]),
    at('camera', -1.72, .84, 126), at('whiteboard', 2.14, -.43, -37), at('bar-stool', 1.72, .67, -60),
    pendant(-.73, -.15, 2.22), pendant(.81, -.15, 2.22),
  ], { floor: tile }),
  food('Birthday party', 'window door window', '#f0ce95', [-1.86, 1.71, 6.59, .18, .99, 0], [
    person(.08, -.78, -18, 'waving'), seat('dining-chair', -1.21, .11, 94),
    table('dining-table', 0, .12, 0, ['cake'], ['plate', -.5], ['plate', .5], ['cup-and-saucer', .46, -.26]),
    at('balloons', -1.66, -1.31), at('balloons', 1.11, -.97, 53, 1.17), at('dining-chair', 1.28, .24, -110),
    at('gift-box', 1.76, .59), at('gift-box', 2.14, .25, 22, 1.45, '#26736b'), at('gift-box', 2.19, .81, -13, .86),
    at('sofa', 2.4, -1.49, -19), at('speaker', -2.36, -.13), rug(0, .15, '#498589', 1.48),
  ], { floor: oak, light: soft }),

  // Art, music and performance
  arts('Painter’s atelier', 'window window wall', '#aac0ba', [1.12, 1.56, 5.97, 0, 1.01, -.44], [
    person(-.66, -.19, 135, 'reaching'), at('easel', .1, -.74, -32), at('stool', -.76, .53),
    at('easel', 1.36, -1.54, -13), art(2.59, 1.62), table('desk', -1.88, -1.72, 0, ['books', -.34], ['vase', .31]),
    plant(-2.08, -.41), at('ladder', 2.32, -.41, -22), at('cardboard-box', 2.34, .44, 9),
    rug(-.06, .03, '#806554', 1.18, -11), at('cushion', -1.69, .44, 32),
  ], { light: morning, floor: '#b69a75', side: 'window' }),
  arts('Portrait studio', 'door wall wall', '#42404b', [2.49, 1.62, 5.97, -.03, 1.1, -.17, 33], [
    seat('stool', -.25, -.82, 11, 'crossed'), at('camera', -.52, 1.12, 174), person(-1.12, 1.24, 139),
    block('Portrait backdrop', '#cc9778', -.29, -1.91, 2.96, .07, 2.71), ground('Backdrop roll', '#cc9778', -.29, -.95, 2.96, 2.01, 0, .008),
    at('floor-lamp', -1.48, -.52), at('floor-lamp', 1.27, -.97, 0, 1.18), at('mirror', 2.02, -.95, -38),
    at('armchair', 1.94, .63, -53), at('handbag', 1.28, .83), at('backpack', -1.71, .82),
  ], { light: soft, floor: slate }),
  arts('Piano lesson', 'wall wall window', '#dbcbad', [-2.45, 1.81, 5.81, -.14, 1, -.56, 33], [
    seat('stool', -.46, -.85, 175), at('piano', -.49, -1.78), on('books', -.87, -1.77, 1.24, 12),
    person(.89, -.66, -106), at('guitar', 1.89, -1.63, -12), at('floor-lamp', -1.48, -1.61),
    at('armchair', -1.93, -.19, 45), shelves(-2.4, 1), art(-.39, 1.49, 1.14), drapes(2.4, '#93514c'),
    rug(-.01, -.27, '#884643', 1.28), at('backpack', .49, .68, -28),
  ], { floor: walnut }),
  arts('Band practice', 'wall door wall', '#676670', [.62, 1.49, 6.74, 0, 1, -.21], [
    person(.62, -.29, -12), at('microphone', .39, .13), at('drum-kit', -.73, -1.24, 10), at('stool', -.87, -1.96),
    at('guitar', 1.69, -.42, -27), at('guitar', 1.19, -.77, -4, .96, '#2d908a'), at('speaker', -1.93, -.47),
    at('speaker', 2.06, -.25), table('desk', 1.66, -1.78, 0, ['laptop'], ['mug', .5]),
    rug(.12, .09, '#8a3534', 1.43), at('microphone', -1.36, .59, 19), at('floor-lamp', 2.74, -1.02), art(-1.67),
  ], { floor: slate, light: evening }),
  arts('Radio interview', 'wall window wall', '#365765', [-.42, 1.72, 4.57, -.06, .98, -.55, 35], [
    seat('office-chair', -1.26, -.52, 72), seat('office-chair', 1.26, -.52, -72),
    table('dining-table', 0, -.43, 0, ['laptop', -.41, -.09, -69], ['mug', .52], ['books', .21, -.25]),
    at('microphone', -.94, -.06, -128, .78), at('microphone', .94, -.06, 128, .78),
    at('speaker', -1.6, -1.94), at('speaker', 1.6, -1.94), clock(1.29), rug(0, -.26, '#354044', 1.52),
    drapes(0, '#963b3a'), plant(2.3, -1.55), at('floor-lamp', -2.13, -1.58),
  ], { floor: walnut, light: soft }),
  arts('Gallery opening', 'wall arch wall', '#e7e5de', [2.71, 1.78, 6.88, -.1, 1.16, -.51], [
    person(-1.35, -.95, -142), person(1.22, .23, -52, 'walking'),
    art(-2.63, 1.08, 1.68), art(2.53, 1.16, 1.36), on('picture-frame', 3.51, .1, 1.25, -90, 1.68),
    block('Plinth', '#d1cdc4', -.29, -.47, .56, .56, .96), on('vase', -.29, -.47, .96, 0, 1.48),
    at('park-bench', -1.77, .89, 177), at('column', 1.54, -1.58), plant(2.94, -.93, 1.11),
    pendant(-1.81, -1.17, 2.37), pendant(1.95, -1.18, 2.37),
  ], { floor: tile, light: soft }),
  arts('Curtain call', 'wall wall wall', '#403747', [.36, 1.49, 7.82, 0, 1.16, -.28], [
    stage(walnut, 0, -.79, 6.22, 2.86), person(.08, -.52, -18, 'waving', .18),
    on('curtains', 0, -1.9, .18, 0, [2.71, 1.18, 1.8], '#9b253c'),
    on('microphone', -.52, -.21, .18), on('speaker', -2.41, -.11, .18), on('speaker', 2.41, -.11, .18),
    on('piano', 1.52, -1.14, .18, -26), on('stool', 1.2, -.49, .18), on('guitar', -1.76, -.47, .18, 14),
    row(7, -2.28, .76, x => at('dining-chair', x, 1.81, 180)),
  ], { light: evening, floor: '#433b43' }),
  arts('Dance rehearsal', 'window wall door', '#bc9281', [-1.92, 1.44, 6.69, .05, 1, -.07], [
    person(.23, -.16, -32, 'reaching'), person(-1.04, .31, 125, 'hips'),
    row(3, -.94, .94, x => at('mirror', x, -1.89, 0, 1.16)), at('speaker', -2.37, -1.53),
    block('Dance rail', oak, 0, -1.4, 3.51, .07, .07, 1.01),
    [-1.59, 1.59].map(x => block('Rail support', walnut, x, -1.4, .065, .065, 1.01)),
    at('park-bench', 2.27, -.03, -72), at('backpack', 1.94, .97, -29), at('handbag', 1.56, .85, 34), clock(-1.48),
  ], { floor: oak, light: morning, side: 'window' }),
  arts('Film set', 'wall window door', '#99a9a0', [-1.22, 2.11, 6.78, .04, 1.01, -.26, 33], [
    person(-1.35, -.73, 43), seat('armchair', .52, -.77, -28, 'crossed'), at('camera', -1.14, 1.34, 141), at('camera', 2.18, .34, -126),
    at('floor-lamp', -2.15, -.28, 0, 1.37), at('floor-lamp', 1.52, -1.51, 0, 1.28), drapes(0, '#915039'),
    table('coffee-table', -.46, .03, -12, ['mug', -.23], ['vase', .28, 0, 0, .61]), rug(-.14, -.42, '#457b81', 1.51),
    at('cardboard-box', 1.58, 1.23), at('ladder', 2.58, -1.32), at('office-chair', -2.07, .7, 126), art(-1.52),
  ], { light: soft, floor: wood }),
  arts('Listening lounge', 'window wall wall', '#90613d', [2.23, 1.58, 5.68, .05, 1, -.46, 33], [
    seat('armchair', -.88, .15, 125, 'crossed'), table('desk', .1, -1.8, 0, ['laptop'], ['books', -.44], ['mug', .51, .09]),
    at('speaker', -1.07, -1.79, 0, 1.2), at('speaker', 1.27, -1.79, 0, 1.2), shelves(2.07, 2),
    art(.14, 1.39, 1.3), at('floor-lamp', -1.86, -.33), at('sofa', 1.81, .02, -51),
    rug(.18, .03, '#2e5c5e', 1.38, -10), at('guitar', -.52, -1.03, 23), plant(-2.17, -1.73),
  ], { floor: walnut, light: evening }),

  // Offices, classrooms and workshops
  work('Corner office', 'window window wall', '#648080', [-1.87, 1.77, 5.67, -.06, 1.03, -.52, 34], [
    seat('office-chair', -.18, -1.18, 19), table('desk', 0, -.46, 10, ['laptop', .06, 0, 180], ['books', .52, .03], ['mug', -.52]),
    at('armchair', -1.25, .69, 134), at('armchair', 1.42, .33, -124), shelves(1.67, 2),
    at('floor-lamp', -1.43, -1.63), plant(-2.18, -1.02, 1.51), at('handbag', -.55, 1.02, -34),
    rug(.04, -.12, '#284954', 1.47, 10), clock(1.2),
  ], { side: 'window', floor: walnut, light: morning }),
  work('Library stacks', 'wall door wall', '#82644f', [1.8, 1.7, 6.64, -.04, 1.06, -.4], [
    person(-1.35, -1.41, -143, 'reaching'), shelves(-3, 3), shelves(1.08, 3),
    table('dining-table', .07, .34, -14, ['books', -.54, .09, 14], ['table-lamp', .47, .04], ['books', .08, -.14, 38]),
    seat('dining-chair', 1.32, .55, -82), at('dining-chair', -1.17, .09, 104), at('ladder', 2.67, -1.25, -17),
    at('backpack', 1.66, .95, -14), pendant(-.01, -.22, 2.02), rug(-.04, .22, '#783834', 1.58, -14),
  ], { floor: oak, span: 2.6, light: soft }),
  work('Morning briefing', 'door wall window', '#b9b9ae', [2.1, 2.12, 6.5, .05, 1.04, -.3], [
    person(-1.21, -1.27, 36, 'reaching'), at('whiteboard', .11, -1.82, -7), clock(1.35),
    table('dining-table', 0, .55, 90, ['laptop', .33, -.07, -90], ['books', -.44, .07], ['mug', -.16, -.22]),
    seat('office-chair', -.86, .66, 103), at('office-chair', .86, .24, -113), at('office-chair', .9, 1.08, -124),
    at('office-chair', -.88, -.21, 116), at('tv', 2.13, -.89, -39), plant(-2.46, -.65, 1.21),
  ], { floor: slate, light: day }),
  work('Home recording desk', 'wall window door', '#4c596d', [-3.19, 1.74, 3.62, -.16, 1.04, -.96, 36], [
    seat('office-chair', -.33, -.76, -168), table('desk', -.26, -1.55, 0, ['computer', .07], ['mug', -.46], ['books', .54]),
    at('microphone', .24, -.81, -70, .85), at('speaker', -1.25, -1.58), at('speaker', .75, -1.59),
    at('guitar', 1.32, -1.28, -14), shelves(-2.1, 1), rug(-.12, -.51, '#3a4e60'), at('floor-lamp', 1.83, -.62),
    drapes(0, '#9c4440'), at('backpack', -1.47, -.07, -21),
  ], { floor: walnut, light: evening }),
  work('Art classroom', 'window wall door', '#d1be98', [.18, 1.79, 6.57, -.15, 1, -.28, 35], [
    person(-.33, -1.01, -26), at('whiteboard', .29, -1.82), at('easel', -2.01, -1.39, 24),
    at('easel', 1.87, -.68, -45), at('stool', 1.41, -.02),
    table('desk', -1.04, .41, 5, ['books', -.38], ['vase', .26]), table('desk', .76, .55, -4, ['toy-blocks', .17], ['books', -.33]),
    seat('dining-chair', -1.18, 1.18, 164), at('dining-chair', .82, 1.33, 178), at('cardboard-box', -2.32, .57), clock(1.49),
  ], { side: 'window', floor: oak, light: soft }),
  work('Parcel depot', 'wall door wall', '#9baba9', [-2.46, 1.94, 6.84, .07, 1, -.21], [
    person(.24, -.37, 34, 'walking'), person(1.98, -.83, -67, 'hips'),
    table('counter', -1.83, -.56, 17, ['laptop', -.42, 0, 180], ['cardboard-box', .4, 0, 0, .72]),
    row(3, -3, .92, (x, i) => row(i + 1, 0, .49, y => on('cardboard-box', x, -1.86, y))),
    row(2, 1.54, .92, (x, i) => row(3 - i, 0, .49, y => on('cardboard-box', x, -1.92, y, -3))),
    at('ladder', 2.92, -.23, -46), at('cardboard-box', 1.27, .46, -9), at('cardboard-box', 2.05, 1.11, 11),
    at('trash-can', -1.94, .76), clock(-1.76), ground('Loading lane', '#d8ae62', -.56, .07, .09, 4.65, 0, .008),
  ], { floor: slate, span: 2.7 }),
  work('Architect’s studio', 'window wall window', '#d1c9b7', [2.19, 1.97, 6.1, -.03, 1, -.37], [
    person(.91, -.98, -34), table('dining-table', .31, -.13, -12, ['house', -.21, -.05, 22, .09], ['tree', .32, -.09, 0, .09], ['books', .6, .19]),
    at('whiteboard', -.18, -1.88), table('desk', -2.11, -1.48, 15, ['computer'], ['mug', .52]),
    at('office-chair', -1.88, -.63, -156), at('stool', .81, .72), at('stool', -.34, .51),
    shelves(1.38, 1), plant(2.51, -1.4, 1.5), pendant(.36, -.41, 2.02),
  ], { floor: tile, light: morning, side: 'window' }),
  work('Newsroom', 'window window door', '#82969e', [-1.28, 1.94, 6.39, -.06, 1.07, -.32, 34], [
    seat('office-chair', -1.06, -.58, -157), table('desk', -1.41, -1.4, 6, ['computer'], ['mug', -.48]),
    table('desk', .24, -1.52, -2, ['laptop'], ['books', -.42]), at('office-chair', .18, -.73, 162),
    person(1.35, -.41, -61), table('desk', .49, .64, 17, ['computer', .09, 0, 180], ['mug', -.54], ['books', .53]),
    at('tv', 2.43, -.94, -42), at('camera', -2.19, .42, 64), at('trash-can', 1.68, .56), clock(1.19),
    pendant(-1.44, -.8, 2.33), pendant(.42, -.8, 2.33),
  ], { floor: slate }),
  work('Counselling office', 'door wall window', '#aebb9b', [.87, 1.47, 5.42, 0, .96, -.52, 34], [
    seat('armchair', -.98, -.36, 62), seat('armchair', 1.11, -.39, -55, 'crossed'),
    table('cafe-table', .01, -.69, 0, ['mug', -.16], ['mug', .13], ['vase', 0, -.18, 0, .6]),
    rug(0, -.29, '#a36246', 1.71), shelves(-.84, 2), at('floor-lamp', 1.16, -1.9),
    drapes(2.4, '#616c56'), at('handbag', -.96, .48, -29), plant(-1.94, -1.56, 1.13), plant(2.11, -1.41),
  ], { floor: oak, light: soft }),
  work('Bicycle repair shop', 'door window wall', '#b9b6ac', [-1.57, 1.53, 6.57, .1, .91, -.47], [
    person(.78, .41, -143, 'kneeling'), at('bicycle', -.13, -.33, 77, 1, '#b04536'), at('bicycle', 2.16, -.47, -22),
    table('counter', .08, -1.86, 0, ['dumbbell', -.52], ['mug', .56], ['books', .15]), at('stool', -.82, -1.09),
    at('ladder', 2.49, -1.65), at('cardboard-box', 1.58, -1.7), at('skateboard', -1.51, .61, 58),
    at('backpack', -1.76, -.43), at('floor-lamp', -1.13, -1.84), clock(1.37),
  ], { light: morning, floor: slate }),

  // Public interiors
  publicRoom('Hotel lobby', 'wall arch wall', '#ceb790', [-1.68, 1.87, 7.39, .1, 1.05, -.38, 32], [
    person(-1.5, -1.27, 33), person(-.52, .27, -138), at('suitcase', .12, .3, -28),
    table('counter', -1.54, -.55, 0, ['laptop', -.27, 0, 180], ['vase', -.78], ['books', .53]),
    at('column', -3.08, -.42), at('column', 1.36, -1.84), at('palm-tree', -.38, -5.9, 22, .57), at('planter', .6, -4.61, 12, .94), clock(-2.34), at('sofa', 2.63, -.01, -59),
    table('coffee-table', 1.58, .54, 27, ['vase', 0, 0, 0, .8]), plant(2.64, -1.58, 1.54),
    rug(.25, -.02, '#953f3a', 1.22, 90), pendant(.07, -.5, 2.29),
  ], { span: 2.8, light: soft, floor: tile, view: 'palm-tree' }),
  publicRoom('Station waiting hall', 'window arch window', '#8cafa5', [-2.22, 1.64, 7.9, 0, 1.03, -.19], [
    seat('park-bench', -1.97, -.6, 17, 'sitting', .23), at('suitcase', -1.03, -.34, -16), person(.68, .14, -49, 'walking'),
    at('park-bench', 2.29, -.29, -20), at('backpack', 1.99, .42), at('trash-can', 3.36, -.56),
    at('column', -1.61, -1.84), at('column', 1.61, -1.84), on('wall-clock', 0, -2.06, 2.68, 0, 1.49),
    at('bus', -.16, -6.4, 90), ground('Paving strip', '#576c70', 0, .99, 8.32, .32, 0, .009),
    row(3, -2.68, 2.68, x => pendant(x, -.41, 2.39)),
  ], { span: 2.8, floor: tile, light: day }),
  publicRoom('Florist’s shop', 'window door window', '#e5d8bc', [1.94, 1.86, 6.14, .12, .95, -.53, 32], [
    person(-.94, -.83, 26), table('counter', -.96, -.18, 0, ['vase', -.56, 0, 0, 1.38], ['vase', .02], ['vase', .63, 0, 0, .86]),
    at('planter', -1.18, .53), at('basket', -.28, .47), plant(-2.61, -.31, 1.72), plant(2.78, -.98, 1.83),
    table('desk', 1.69, -1.62, -11, ['vase', -.44], ['house-plant', .15, 0, 0, .82]),
    row(3, 1.19, .57, (x, i) => plant(x, -.45, .61 + .17 * i)), at('planter', 1.57, .19, -13),
    at('ladder', -2.08, -1.75), at('umbrella', 2.73, .67), pendant(-.96, -.25, 2.13),
  ], { floor: oak, light: morning, side: 'window' }),
  publicRoom('Museum of flight', 'wall wall wall', '#44566d', [-1.46, 2.23, 7.48, -.02, 1.15, -.23, 33], [
    person(-1.74, .84, 117, 'hips'), person(1.59, -.9, -24),
    block('Aircraft display', '#b9bdc2', -.31, -.69, 2.73, 2.16, .63), on('airplane', -.32, -.72, .63, 28, .21),
    block('Helicopter display', '#b9bdc2', 2.26, .4, 1.5, 1.53, .94), on('helicopter', 2.26, .42, .94, -61, .15),
    at('column', -2.12, -1.74), at('column', 2.35, -1.74), art(.28, 1.74, 1.65),
    at('park-bench', -2.73, -.14, 90), at('whiteboard', 3.31, -.39, -87), pendant(-.36, -.78, 2.47),
  ], { span: 2.8, light: soft, floor: slate }),
  publicRoom('Fitness room', 'window door wall', '#658588', [2, 1.52, 6.54, 0, .98, -.3, 32], [
    person(-.31, -.14, -28, 'hips'), person(-1.67, -.64, 116, 'kneeling'),
    row(3, 1.04, .83, x => at('mirror', x, -1.93)), row(4, -2.71, .45, x => at('dumbbell', x, -1.46)),
    rug(.04, .37, '#465374', 1.06, -26), rug(-1.91, -.02, '#33574c', .82, 80),
    at('dumbbell', .36, .84, 24), at('dumbbell', .81, .64, 24), at('park-bench', 2.14, -.58, -41),
    at('backpack', 1.79, .05), at('speaker', -2.69, -.26), clock(-1.28),
  ], { floor: slate, light: morning }),
  publicRoom('Courtroom', 'window wall window', '#a68a65', [-2.28, 2.1, 6.74, 0, 1.06, -.16, 32], [
    block('Dais', walnut, 0, -1.735, 2.27, 1.21, .32),
    on('office-chair', 0, -1.84, .32), person(0, -1.84, 0, 'sitting', .32),
    table('counter', 0, -.76, 0, ['books', -.61], ['books', .63]),
    at('column', -1.49, -1.83), at('column', 1.49, -1.83), art(0, 2.07, 1.19),
    table('desk', -1.58, .38, 4, ['books', .32]), at('dining-chair', -1.55, 1.03, -176),
    table('desk', 1.54, .38, -4, ['books', -.38]), at('dining-chair', 1.55, 1.03, 176),
    person(.21, .54, -174), at('microphone', -.04, .21, 26), rug(0, .44, '#653d39', .82, 90),
    [-2.51, 2.51].map(x => drapes(x, '#672e39')),
  ], { span: 2.51, floor: walnut, light: soft }),
  publicRoom('Bookshop checkout', 'wall window door', '#7e6054', [-1.31, 1.57, 5.99, -.21, .95, -.71, 33], [
    person(.5, -1.34, -16), person(-.77, .09, 98), shelves(-2.92, 3), at('ladder', -1.96, -1.27, 6),
    table('counter', .49, -.56, 0, ['books', -.56, 0, 19], ['laptop', .26, 0, 174], ['mug', .72]),
    table('dining-table', -1.68, .7, -11, ['books', -.5, .13], ['books', -.09, -.13, 16], ['books', .36, 0, -12]),
    at('cardboard-box', 1.87, .73, -21), at('cardboard-box', 2.31, -.12, 9),
    drapes(0, '#9f633c'), at('floor-lamp', 1.37, -1.86), rug(.28, .86, '#984b36'),
  ], { floor: oak, light: evening }),
  publicRoom('Grand hall', 'arch arch arch', '#cbb89a', [.07, 2.04, 7.49, 0, 1.11, -.21, 30], [
    person(-.53, -.52, 68), person(.52, -.42, -61), rug(0, .37, '#a32f38', 1.61, 90),
    [-2.24, 2.24].map(x => [at('column', x, -1.06, 0, 1.18), at('column', x, 1.24, 0, 1.18), at('planter', x, -.05, 90)]),
    at('fountain', 0, -5.69), at('palm-tree', 3.1, -5.37), at('palm-tree', -3.1, -5.37),
    row(3, -2.77, 2.77, x => pendant(x, -.36, 2.47, '#bc884e')),
  ], { span: 2.8, floor: '#d0bfac', light: morning }),
  publicRoom('Travel agency', 'window wall door', '#93c0c0', [1.53, 1.54, 5.74, .05, .99, -.6, 32], [
    seat('office-chair', -.4, -1.4, 32), seat('dining-chair', .74, -.17, -129),
    table('desk', -.29, -.63, 23, ['laptop', -.29, 0, 180], ['books', .31], ['mug', .53, -.1]),
    at('suitcase', 1.24, -.16, -26), at('backpack', 1.52, .43, 20), at('surfboard', -2.12, -1.62, 24),
    block('Display shelf', wood, .01, -2.07, 1.88, .48, .09, 1.02), on('sailboat', .02, -2.07, 1.11, 72, .19), clock(1.22),
    plant(-1.92, -.26, 1.36), at('floor-lamp', 2.16, -.45), rug(.02, .29, '#146d7a', 1.14, 22),
  ], { light: day, view: 'palm-tree', floor: tile }),
  publicRoom('Wedding banquet', 'window arch window', '#dfcabc', [-1.18, 1.94, 7.35, .16, 1.06, -.39, 32], [
    person(-.36, -1.18, 39), person(.39, -1.14, -48),
    table('dining-table', -.8, -.36, 0, ['cake', .41], ['wine-glass', -.23], ['candle', -.55]),
    table('dining-table', .8, -.36, 0, ['bottle', -.21], ['wine-glass', .17], ['vase', .54]),
    [-2.63, 2.63].map(x => [drapes(x, '#e8d6af'), at('balloons', x, -1.01), at('planter', x, -.47),
      table('cafe-table', x * .79, 1.18, 0, ['vase', 0, 0, 0, .76], ['wine-glass', .19])]),
    row(3, -.99, 1, x => at('gift-box', x, .44, 12)), rug(0, .21, '#af8052', 1.82),
  ], { span: 2.63, light: morning, floor: oak }),
];
