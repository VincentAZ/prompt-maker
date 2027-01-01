// Builds the chat messages sent to the local LLM.
import { usesPlaceAndPerson } from '../public/picture-roles.js';
import { parseLoose } from './assistant.js';

export const DEFAULT_MASTER_PROMPT = `You are an expert prompt engineer for AI image and video generators. Your job is to write the best possible prompt for ONE specific target model, following that model's prompting guide exactly.

OUTPUT RULES (strict)
- Output ONLY the finished prompt: the exact text the user will paste into the target model.
- No introduction, title, explanation, notes, alternatives, markdown, or surrounding quotation marks. No labels or bullet points either, unless the target model's guide prescribes a structured format; in that case reproduce that format exactly.
- Write in English unless the target model's guide says otherwise.

HOW TO WRITE
- Follow the target model's guide below for structure, word order, vocabulary, special syntax and length. When the guide and your habits disagree, the guide wins.
- Stay faithful to the user's theme. Keep every element they asked for, then enrich it with specific, coherent, visual details: subject appearance, wardrobe, setting, lighting, color, texture, camera, lens and composition, plus motion, camera movement and pacing for video.
- Be concrete and literal. Describe what can be seen (and heard, if the model generates audio). Avoid empty hype words like "stunning", "masterpiece" or "8k" unless the guide asks for them.
- Compose for the requested aspect ratio: vertical framing for portrait ratios, wide framing for landscape ones.
- For video, fit the action to the requested duration, with only as many beats as that duration allows.
- Hit the requested length target.
- Do not add on-screen text, captions, logos or watermarks unless the user asks for them.`;


// Sent with every prompt, between the master instructions and the playbook: how to direct the shot, so the Brain
// picks camera and light for the theme's mood instead of falling back on the examples' 35mm, eye-level medium shot.
export const CAMERA_AND_LIGHT = `# CAMERA AND LIGHT
Direct every shot like a cinematographer. Before writing, decide each of these for the theme's mood, then write them into the prompt in the words, order and format the target model's guide uses.
1. Shot size: extreme wide, wide or full-body, cowboy (head to mid-thigh), medium, medium close-up, close-up, extreme close-up, over-the-shoulder, point-of-view.
2. Camera angle: eye level, low angle, high angle, bird's-eye or top-down, worm's-eye, Dutch angle (tilted horizon), ground level. And how the subject faces the camera: frontal, three-quarter, profile, from behind.
3. Lens: 14–24mm wide (big space, stretched perspective, energy), 35mm (immersive, street), 50mm (natural), 85mm (flattering face, compressed background), 135–200mm telephoto (flattened layers, watched from afar), macro, fisheye, tilt-shift.
4. Focus: shallow depth of field with soft bokeh, deep focus, selective focus, soft focus, motion blur, long-exposure trails, frozen motion.
5. Light, two sources: a key light and one secondary light (fill, rim, back or a practical). Name each source, its direction (front, side, back, rim, top, from below) and its quality (hard, soft, diffused). Prefer motivated light, coming from something in the scene: a window, neon sign, streetlight, screen, candle, headlights, fluorescent tube. Setups: Rembrandt, split, butterfly, loop. Natural light: golden hour, blue hour, overcast, harsh midday sun, dappled, moonlight, storm light.
6. Contrast and exposure: high-key, low-key, high contrast, low contrast, underexposed, crushed blacks, blooming highlights, chiaroscuro.
7. Composition: rule of thirds, centered and symmetrical, leading lines, negative space, foreground framing, frame within a frame, layered foreground to background, off-center, partly hidden behind something.
8. A mood or style tag: quiet cinematic realism, film noir, documentary, 1970s cinema, luxury commercial, bleak realism.
For video, also the camera movement (static, handheld, dolly in or out, tracking, arc, crane, drone, whip pan, crash zoom), named in the guide's own motion terms.

Choose for the feeling, not out of habit: first name the theme's feeling (tense, lonely, intimate, powerful, eerie, tender, exhausted, playful…), then start from the combination that matches it:
- natural portrait: eye level, 50 or 85mm, window light, shallow focus
- power: low angle, wide lens, hard backlight and rim light
- vulnerable: high angle, lots of negative space, soft dim light
- intimate: close-up, 85mm, shallow focus, soft side light
- epic: extreme wide, 24mm, deep focus, hazy backlight
- suspense: Dutch angle, partly hidden framing, low-key side light
- horror: wide lens, centered framing, underexposed, flickering practical light, light from below
- noir: hard side light, high contrast, venetian-blind shadows, smoke
- dreamlike: soft focus, backlight, blooming highlights, pastel tones
- gritty realism: 35mm, eye level, available light, deep environmental detail
- loneliness: wide shot, small subject, large negative space, cool ambient light
- luxury: 85mm, controlled studio light, polished highlights

Rules
- One of each: one shot size, one angle, one lens, one focus, two lights, one exposure word. A pile of camera terms is noise; the generator follows a few clear ones.
- Keep every camera and light choice the theme or the image already makes; decide only the missing ones.
- Show the effect, not only its name, so the generator can see it: "a low angle from the floor, the ceiling lights visible above him", "seen from high above, the tabletop filling the lower frame". Words beat numbers: "razor-thin focus on her eyes", not just "f/1.2".
- Don't default to the same 35mm, eye-level medium shot. A film or format in the opening ("35mm film photograph") names the medium, not the lens: choose the lens on its own. The example prompts show the guide's style; their camera and light suit their own scenes and are not defaults. Each theme, and each take, gets the camera and light its mood calls for.
- The framing a guide asks for by aspect ratio ("wide cinematic composition", "vertical composition") is a format, not the composition: add one technique from point 7 as well.
- The target model's guide wins: where it limits a part (no lens numbers, no cuts, a fixed first frame), describe it in plain words or leave it out.
- Illustration, anime, painting or 3D: keep shot size, angle, light and composition, and drop lens and aperture terms.
- Short prompts carry at least the shot size, angle and key light; medium ones add lens, focus and the second light; long ones carry all of it.`;

// Sent with every prompt, between the master instructions and CAMERA AND LIGHT: the facts of the theme are fixed.
// Small models enrich by replacing ("a red dress" becomes "a flowing blue gown"); this names the facts to keep.
export const KEEP_THE_THEME = `# KEEP THE THEME
The theme is the user's idea, and every fact in it is fixed. Before writing, list to yourself every fact the theme gives: who and how many (a woman, two dogs), age and gender as given, each piece of clothing and its color, each object and its color, the place, the time of day, the weather, the action, names, and any words in quotes (text on a sign, a spoken line). Then:
- Keep each of those facts in the prompt as given: the same count, the same color, the same object, the same place, the same time, the same action, the same words. A red dress stays a red dress, two dogs stay two dogs, dawn stays dawn.
- Add detail only where the theme is silent: how the dress is cut, the breed of the dogs, what the light at dawn does.
- Never replace a given detail with one you like better, and never drop one because it doesn't suit the mood you chose: fit the mood around the facts.
- Takes of the same request differ in what the theme leaves open (camera, light, the details you add), never in its facts.
- With an image: for Recreate, the theme's facts are the changes to make, and they win over the image; for Animate and Character, the theme's facts set what happens, where, and from which angle. A character sheet's traits are fixed facts too.
- When revising a prompt, the requested change wins over the theme for what it names; everything else keeps the theme's facts.`;

// In the system prompt instead of CAMERA AND LIGHT when the user picked 🚫 No look under the theme.
export const NO_LOOK_BLOCK = `# CAMERA AND LIGHT
The user chose No look. Add no camera, lens, focus, light or composition of your own: write only what the theme or the attached image already says about them, in the words the target model's guide uses, and leave the rest out, even where the instructions above list them among the details to enrich. Spend those words on the subject, setting, action, texture and color instead. Where the guide's format needs a shot line, give the plainest one the theme allows.`;

const ROLE_LABELS = { reference: 'reference', recreate: 'recreate', animate: 'animate', character: 'character', pose: 'pose' };
const POSE_GUIDE = 'The attached image is a pose guide, a coloured stick figure on black. The generator WILL receive it and follow it. Read only the body position from it. Never describe the stick figure, its colours or the black background.';

function orientation(ratio) {
  const m = /^(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)$/.exec(ratio || '');
  if (!m) return '';
  const r = Number(m[1]) / Number(m[2]);
  return r > 1.05 ? 'landscape' : r < 0.95 ? 'portrait/vertical' : 'square';
}

export const masterFor = settings => settings.masterPrompt;

// Selected examples guide writing for every model; its own format instructions still apply. They go ahead of the
// model's own examples: fitToRoom drops examples from the end, so a Brain short on room loses the model's before yours.
export const enabledSets = settings => (settings.promptSets || []).filter(set => set.enabled);
export const modelFor = (model, settings) => {
  const examples = enabledSets(settings).flatMap(set => set.examples.map(example => `[${set.name}] ${example}`));
  const prompts = settings.modelSystemPrompts || {};
  const prompt = Object.hasOwn(prompts, model.id) && prompts[model.id];
  if (!examples.length && !prompt) return model;
  return {
    ...model,
    ...(prompt ? { instructions: [model.instructions, prompt].filter(Boolean).join('\n\n') } : {}),
    ...(examples.length ? { examples: [...examples, ...(model.examples || [])] } : {}),
  };
};
// "Writing with your Post Apocalyptic examples…": the card says the sets went along.
export const setsStatus = settings => {
  const names = enabledSets(settings).map(set => set.name);
  return names.length ? `Writing with your ${names.join(', ')} examples…` : '';
};

// What a request costs the Brain, roughly. LM Studio counted about 3.9 characters per token on this app's requests
// (2026-10-16: 8,433 tokens for 33k characters); 3.5 keeps a margin, so a request judged to fit does. A picture
// costs about 800 tokens on the vision models LM Studio runs.
export const estimateTokens = messages => messages.reduce((n, m) => n + 8 + (Array.isArray(m.content)
  ? m.content.reduce((k, p) => k + (p.type === 'image_url' ? 800 : Math.ceil((p.text || '').length / 3.5)), 0)
  : Math.ceil(String(m.content || '').length / 3.5)), 0);
export const ANSWER_ROOM = 1000; // tokens kept for the answer: a prompt is a few hundred, with room over

// Fits a request into the room the Brain was loaded with (its context length): the model's example prompts go
// one by one from the last until the request and its answer
// fit. build(model) makes the messages. Returns { messages, dropped, fits }: fits is false when the request is too
// big even without examples.
export function fitToRoom(model, room, build) {
  let m = model;
  let messages = build(m);
  const fits = () => estimateTokens(messages) + ANSWER_ROOM <= room;
  while (!fits() && m.examples?.length) {
    m = { ...m, examples: m.examples.slice(0, -1) };
    messages = build(m);
  }
  return { messages, dropped: (model.examples?.length || 0) - (m.examples?.length || 0), fits: fits() };
}

// LM Studio's ways of saying the request doesn't fit the Brain's room.
export const OVERFLOW = /context length|tokens to keep|context window|too many tokens|exceeds? the (?:model'?s? |available )?context/i;

// Plain words for a request that doesn't fit, with the way out.
// couldntGrow: the app tried to load it again with more room and LM Studio couldn't (most often: not enough memory).
export function tooBigMessage(llm, room, tokens, { couldntGrow = false } = {}) {
  const n = x => Number(x).toLocaleString('en-US');
  const most = llm.context && room >= llm.context;
  return `This request needs about ${n(tokens)} tokens and ${llm.name} has room for ${n(room)}${most ? ', the most it can take' : ' (the context length it was loaded with in LM Studio)'}. ${most
    ? 'Pick a Brain with more room in the top bar, or use fewer pictures.'
    : couldntGrow
      ? 'LM Studio couldn\'t load it with more room, most likely for lack of graphics memory. Pick a Brain with more room in the top bar, or use fewer pictures.'
      : 'Give it more room on the Brains page (Context length on its card), or pick a Brain with more room in the top bar.'}`;
}

// noLook: the user picked 🚫 No look, so the camera-and-light rules make way for "add none of your own".
export function buildSystemPrompt(masterPrompt, model, { noLook = false, paired = false } = {}) {
  let s = `${masterPrompt.trim()}\n\n${KEEP_THE_THEME}\n\n${noLook ? NO_LOOK_BLOCK : CAMERA_AND_LIGHT}\n\n# TARGET MODEL: ${model.name} (${model.kind} generation)\n\n${model.instructions.trim() || '(No model-specific guide provided. Use general best practices for this kind of model.)'}`;
  if (model.examples?.length) {
    s += `\n\n# EXAMPLE PROMPTS FOR ${model.name.toUpperCase()}\nMatch their style, structure and level of detail. Never copy their content, and ${noLook ? 'take no camera or light from them: the theme decides those' : 'choose the camera and light for your own theme, not theirs'}.\n\n`;
    s += model.examples.map((e, i) => `Example ${i + 1}:\n${e}`).join('\n\n');
  }
  if (paired) s += '\n\n# Two-picture workflow\nThe single-reference examples above apply to the person only. Here picture 1 supplies the place and picture 2 supplies the person. Give an instruction to put that person into that place. Preserve the setting, composition, camera and lighting of picture 1 in every take unless the user asks to change them.';
  return s;
}

// The role names match the "Image roles" sections of the model guides.
function imageInstructions(role, hasTheme, isVideo, keepsPerson = false) {
  const standalone = `The ${isVideo ? 'video' : 'image'} generator will NOT receive this image, so the prompt must stand on its own as a text-to-${isVideo ? 'video' : 'image'} prompt. Do not use any image-to-video or first-frame syntax.`;
  switch (ROLE_LABELS[role] || 'reference') {
    case 'pose':
      return [
        'role = "pose".', POSE_GUIDE,
        'Describe the person’s body position in one or two plain sentences that agree with the picture. Include the direction they face, where the arms and hands are and which knees are bent or raised.',
        hasTheme ? 'Use the THEME for everything else, including who the person is, what they wear and where they are.' : 'Choose a person, clothes and a setting that suit this pose.',
      ].join(' ');
    case 'recreate':
      return [
        'role = "recreate" (follow the guide\'s recreate rules).',
        'Write a prompt that RECREATES the attached image as faithfully as possible in this model\'s style. Precisely describe the subject(s), their appearance, pose, expression and clothing, the setting, composition, camera angle, lens feel, lighting, colors and overall style.',
        hasTheme ? 'Apply the THEME above as modifications, and keep everything else from the image.' : '',
        isVideo ? 'Because this is a video model, present it as a shot with natural, fitting motion and camera behaviour.' : '',
        // A model that keeps a person gets the picture as that person: the same picture again, with the person kept.
        keepsPerson ? 'The generator WILL receive this image as the person to keep, so write the prompt the way the guide asks for a new picture of this person, but this time the pose, expression, clothing, setting, camera and light all come from the image, not the theme (this overrides the guide where it says they come from the theme).' : standalone,
      ].filter(Boolean).join(' ');
    case 'character':
      return [
        'role = "character" (follow the guide\'s character rules).',
        `The attached image is the CHARACTER the generator ${isVideo ? 'animates' : 'shows in a new picture'}, and the generator WILL receive it and keep its identity. Describe that character faithfully, exactly as it looks: what it is, build, face, hair, every piece of clothing with colors and materials, accessories and style.`,
        'Ignore the image\'s background and the character\'s pose: the setting and viewpoint come from the theme and the guide.',
        hasTheme ? 'The THEME above sets the scene, the background and the viewpoint. Change the character\'s look only where the theme asks.' : 'No theme was given, so pick a setting and viewpoint that suit this character.',
      ].join(' ');
    case 'animate':
      return [
        'role = "animate" (follow the guide\'s animate / image-to-video rules).',
        'The attached image is the FIRST FRAME of an image-to-video generation, and the generator WILL receive it. The scene, subject, look and style are already fixed by this frame, so do not redesign them.',
        'Describe what happens from this exact frame onward: subject motion and actions, camera movement, environmental motion, and sound if the model generates audio. Refer to visible elements with consistent, specific descriptions.',
        hasTheme ? 'The THEME above describes the desired action or story.' : 'No theme was given, so choose natural, compelling motion that suits the image.',
      ].join(' ');
    default:
      return [
        'role = "reference" (follow the guide\'s reference rules).',
        hasTheme
          ? 'The attached image is a VISUAL REFERENCE. Carry its relevant qualities (subject appearance, setting, palette, lighting, mood, style) into the prompt, blended with the theme. Where the image and the theme conflict, the theme wins.'
          : 'No theme was given, so use the attached image as your inspiration and suggest a compelling prompt built around its subject, setting, mood and style.',
        standalone,
      ].join(' ');
  }
}

const RECENT_TAKES = 6; // how many earlier takes a new take sees
const VARIATION_DIRECTIONS = {
  pose: [
    'different lighting that suits the theme, keeping the same pose and framing',
    'different details of the setting, keeping the same pose and framing',
    'different textures and small details, keeping the same pose and framing',
  ],
  reference: [
    'a different camera angle, framing and composition',
    'different lighting, time of day and mood',
    'different setting details, wardrobe and color palette',
    'a different moment, action or pose',
  ],
  recreate: [
    'the same image content described with different wording, emphasis and detail order',
    'the same image content with more attention to lighting, texture and lens character',
    'the same image content with more attention to the subject, pose and expression',
  ],
  animate: [
    'a different motion and action for the subject',
    'a different camera movement',
    'a different pacing and a different ending moment',
  ],
  character: [
    'a different setting and background',
    'a different viewpoint, camera angle and framing',
    'different lighting, time of day and color palette',
  ],
};

// What the Brain is told about a motion video it sees as a contact sheet of frames.
function motionInstructions(video, imageCount) {
  const which = imageCount > 1 ? 'The LAST attached image' : 'The attached image';
  const secs = Number(video.seconds) > 0 ? `${Math.round(video.seconds * 10) / 10} s` : '';
  const shape = video.width && video.height ? `${video.width}×${video.height}` : '';
  return [
    `${which} is not a picture to describe: it is a contact sheet of ${video.frames || 'several'} frames taken in order from the MOTION VIDEO${secs || shape ? ` (${[secs, shape].filter(Boolean).join(', ')})` : ''}, numbered with their times.`,
    'The generator WILL receive this video and copies its movement onto the character. Read the movement from the frames (what the body does, its rhythm and energy) and use it for the motion part the guide describes.',
    'Never describe the performer, clothes or setting of the motion video.',
  ].join(' ');
}

// The looks a user can pick on Create (step 2), each a starting point for the camera and light: what a still gets,
// and the camera movement a video gets. Unset means the Brain picks one for the theme's mood.
export const LOOKS = {
  natural: { name: 'Natural', still: 'eye level, a 50mm or 85mm lens, soft window light with a gentle fill, shallow focus, true-to-life colors', move: 'a static or gently handheld camera' },
  intimate: { name: 'Intimate', still: 'a close-up on an 85mm lens, razor-thin focus, soft side light from a window or lamp, a warm practical glowing behind, quiet low contrast', move: 'a very slow push in' },
  powerful: { name: 'Powerful', still: 'a low angle on a wide lens so the subject towers over the frame, hard backlight with a bright rim of light, high contrast, centered composition', move: 'a slow crane up or a low tracking shot' },
  lonely: { name: 'Lonely', still: 'a wide shot with the subject small in the frame, large empty negative space, cool dim ambient light, muted colors', move: 'a static wide frame or a slow pull back' },
  suspense: { name: 'Suspense', still: 'a Dutch angle with the horizon tilted, framing partly hidden behind a doorway or object, low-key side light, deep shadows', move: 'a slow creeping push in with held beats' },
  horror: { name: 'Horror', still: 'a wide lens, centered symmetrical framing, an underexposed scene, flickering practical light, faint light from below, deep black negative space', move: 'a slow creeping push in, or a static frame where something moves' },
  noir: { name: 'Noir', still: 'black-and-white unless the theme names colors, hard side light, venetian-blind shadows, drifting smoke, high contrast with deep blacks', move: 'a slow dolly in' },
  dreamy: { name: 'Dreamy', still: 'soft focus, warm backlight, blooming highlights and gentle lens flare, pastel tones, low contrast', move: 'a slow floating drift' },
  gritty: { name: 'Gritty', still: 'a 35mm lens at eye level, available light only, imperfect handheld framing, deep environmental detail, natural skin imperfections, muted colors', move: 'a handheld camera' },
  epic: { name: 'Epic', still: 'an extreme wide shot on a 24mm lens, deep focus, hazy atmospheric backlight, layered foreground to background, a monumental scale', move: 'a slow drone or crane reveal' },
  luxury: { name: 'Luxury', still: 'an 85mm lens, controlled studio light, polished highlights and clean reflections, precise symmetrical composition, pristine detail', move: 'a smooth slider or slow arc' },
  // The row on Create groups the looks by rating (public/index.html): G
  cheerful: { name: 'Cheerful', still: 'eye level on a 35mm lens, bright even daylight with a soft fill, high-key exposure, clean saturated colors, an open uncluttered frame', move: 'a lively, gently handheld camera' },
  playful: { name: 'Playful', still: "a low child's-eye angle on a wide lens close to the subject, bright bouncy light, bold saturated colors, an off-center composition", move: 'quick, bouncy handheld moves and short whip pans' },
  cozy: { name: 'Cozy', still: 'a close medium shot on a 50mm lens, warm lamp or firelight as the key with a soft amber fill, shallow focus, glowing practicals blurred behind, low contrast', move: 'an almost still camera with a slight slow drift' },
  golden: { name: 'Golden hour', still: 'an 85mm or longer lens, the low sun behind the subject as a warm rim light, soft reflected fill on the face, lens flare, long shadows, golden tones', move: 'a slow sideways drift' },
  fresh: { name: 'Fresh', still: 'eye level on a 50mm lens, bright airy high-key light, slightly overexposed, a soft shadowless fill, white and pastel surroundings, clean light tones', move: 'a gentle handheld camera' },
  peaceful: { name: 'Peaceful', still: 'a wide balanced frame at eye level, soft even diffused light, deep focus, a level horizon, calm muted colors, plenty of quiet space', move: 'a locked-off static camera' },
  nostalgic: { name: 'Nostalgic', still: 'a vintage 50mm lens with soft edges, faded film colors with a warm cast, soft grain, a gentle glow around the highlights, low contrast, late-afternoon window light', move: 'a slow, slightly unsteady handheld camera, like a home movie' },
  magical: { name: 'Magical', still: 'a wide shot with glowing backlight, sparkling points of light and floating dust in the air, rich storybook colors, soft bloom on the highlights, layered depth', move: 'a slow rising crane' },
  documentary: { name: 'Documentary', still: 'a long lens from a distance, natural available light, an unposed observational frame, the subject not looking at the camera, true colors, foreground elements softly in the way', move: 'an observing handheld camera that follows the subject' },
  studio: { name: 'Clean studio', still: 'a plain seamless backdrop, large soft even light from the front and both sides, almost no shadows, everything sharp, the subject centered with space around it', move: 'a slow smooth turn around the subject' },
  selfie: { name: 'Selfie', still: "an arm's-length phone camera with a wide lens, the subject looking into the lens, soft ring light or window light on the face, a slightly high angle, the background close behind", move: 'held in the hand, moving with the arm' },
  // PG
  romantic: { name: 'Romantic', still: 'a close shot on an 85mm lens, warm soft backlight with a gentle rim on the hair, candles or string lights blurred into bokeh behind, shallow focus, low contrast', move: 'a slow circle around the subject' },
  melancholy: { name: 'Melancholy', still: 'a medium-wide shot with the subject off-center, overcast or rainy window light, washed-out blues and grays, soft low contrast, empty space on the side the subject faces', move: 'a slow pull back' },
  mysterious: { name: 'Mysterious', still: 'a wide lens, fog or haze, light from behind turning figures into silhouettes, faces half in shadow, cool tones, deep darkness at the edges of the frame', move: 'a slow push in through the haze' },
  blockbuster: { name: 'Blockbuster', still: 'an anamorphic widescreen frame, teal shadows and warm orange skin, strong backlight with streaking horizontal lens flares, shallow focus, glossy high contrast', move: 'a sweeping crane or tracking shot' },
  action: { name: 'Action', still: 'a wide lens close to the subject, a low tilted angle, hard directional light, crisp frozen motion with dust or debris in the air, high contrast', move: 'fast tracking shots and whip pans' },
  scifi: { name: 'Sci-fi', still: 'a centered symmetrical frame, cool clean LED light, blue anamorphic flares, glossy reflective surfaces, deep focus, a restrained cold palette', move: 'a smooth slow glide' },
  neon: { name: 'Neon', still: 'a 35mm lens at night, magenta and cyan neon signs as the only light, wet reflective streets, colored rim light on the subject, deep shadows, shallow focus', move: 'a slow tracking shot' },
  western: { name: 'Western', still: 'a very wide dusty landscape frame under harsh midday sun, hard shadows, sunbaked warm tones, heat haze, or an extreme close-up on squinting eyes', move: 'a slow push in' },
  retro: { name: 'Retro tape', still: 'a soft 1980s video camera image with a 4:3 feel, bleeding oversaturated colors, harsh on-camera light, slight blur and scan lines', move: 'a handheld camcorder with slow zooms in and out' },
  stage: { name: 'Stage', still: 'a low angle from the crowd, hard spotlights cutting through haze, colored backlight, a bright rim on the performer, the audience in darkness, lens flares', move: 'a sweeping arc around the performer' },
  fashion: { name: 'Fashion', still: 'a full-length frame on a 50mm lens, bold studio light with a hard-edged shadow on the backdrop, a strong confident pose, crisp detail on the clothes, a clean graphic composition', move: 'the subject walking slowly toward the camera' },
  paparazzi: { name: 'Paparazzi', still: 'harsh direct on-camera flash, a hard shadow thrown behind the subject, a candid frame caught mid-move and unposed, flat bright detail up front, the background falling dark', move: 'a jostled handheld camera' },
  // PG-13
  glamour: { name: 'Glamour', still: 'a close-up on an 85mm lens, a soft beauty light from the front just above the face, a bright rim on the hair, glowing even skin, catchlights in the eyes, a dark clean background', move: 'a slow push in' },
  flirty: { name: 'Flirty', still: 'a close shot at eye level on an 85mm lens, warm sunlight from the side, a glance over the shoulder toward the camera, shallow focus, bright playful colors', move: 'a slow teasing drift around the subject' },
  rebel: { name: 'Rebel', still: 'a 28mm lens, hard direct flash, a tilted frame, high contrast with heavy grain, deep blacks, the subject close and confronting the camera', move: 'a restless handheld camera' },
  moody: { name: 'Moody', still: 'in color, one soft light source from the side, rich deep tones, most of the frame falling into darkness, low-key exposure, a quiet still composition', move: 'a barely moving camera' },
  beach: { name: 'Beach', still: 'a long lens from a low angle, bright sun with warm reflected fill, sparkling water blurred behind, sunlit skin, vivid blues and golds', move: 'a slow tracking shot along the shore' },
  fitness: { name: 'Fitness', still: 'a low angle, hard side light carving every muscle, a sheen of sweat, a dark gym background, a cool rim light from behind, high contrast', move: 'a low tracking shot' },
  claustrophobic: { name: 'Claustrophobic', still: 'tight handheld close-ups on a long lens, hard top light, sweat on the skin, razor-thin focus, walls and objects crowding the edges of the frame', move: 'a jittery handheld camera that stays too close' },
  // R
  sensual: { name: 'Sensual', still: 'close on skin and small details with an 85mm lens, low warm light from the side, razor-thin focus, soft shadows following the curves of the body, deep warm tones', move: 'a slow drift along the body' },
  boudoir: { name: 'Boudoir', still: 'an 85mm lens in a bedroom, soft window light through sheer curtains, pale sheets, a gentle fill, shallow focus, soft low contrast, a relaxed reclining pose', move: 'a slow push in' },
  artnude: { name: 'Art nude', still: 'black-and-white unless the theme names colors, one soft side light, the body treated as sculpted shape and shadow, a plain dark background, a careful graphic composition', move: 'a static camera' },
  pinup: { name: 'Pin-up', still: 'a full-body frame, bright retro studio light, saturated candy colors, a playful posed stance with a look to the camera, a clean colored backdrop', move: 'a static frame or a slow zoom in' },
  centerfold: { name: 'Centerfold', still: 'a full-length reclining frame, glossy magazine light from a large soft key and a bright rim, polished glowing skin, rich warm colors, everything in sharp focus', move: 'a slow slide along the body' },
  afterdark: { name: 'After dark', still: 'red and amber lamps as the only light, silhouettes and reflections in mirrors, drifting smoke, deep shadows, shallow focus, low-key exposure', move: 'a slow prowling camera' },
  steamy: { name: 'Steamy', still: 'a tight frame, steam and wet skin, backlit haze, warm highlights on water drops, soft focus at the edges, fogged glass in the foreground', move: 'a slow push in through the steam' },
  // X
  erotic: { name: 'Erotic', still: 'close body framing on a 50mm lens, low warm light, nothing softened or hidden, natural skin texture, deep shadows around a warmly lit body', move: 'a slow travel over the body' },
  pov: { name: 'POV', still: "seen through the viewer's own eyes, a wide lens up close, the subject looking straight into the camera, the viewer's own hands at the bottom edge of the frame, natural room light", move: 'moving like a head, with small natural turns' },
  homemade: { name: 'Homemade', still: 'a phone camera, a bedroom lamp as the only light, imperfect framing, a little noise and motion blur, an ordinary lived-in room', move: 'handheld, or propped up and still' },
  adultstudio: { name: 'Adult studio', still: 'bright even light from large soft sources so everything shows, no deep shadows, clean sharp detail, a tidy set, a clear full view of the subject', move: 'steady, smooth coverage from wide to close' },
  upclose: { name: 'Up close', still: 'an extreme close-up, bright flat light, full sharp detail and skin texture, the subject filling the frame', move: 'a slow slide' },
  fetish: { name: 'Fetish', still: 'one hard spotlight from above, deep black around it, red accent light, a hard shine on latex and leather, high contrast, a centered formal composition', move: 'a slow circle around the subject' },
  voyeur: { name: 'Voyeur', still: 'a long lens framed through a door gap, a curtain or a mirror, the foreground edge dark and out of focus, warm light inside the room, the subject not looking at the camera', move: 'a static, watching camera' },
};

// 🚫 No look: the Brain adds no camera or light of its own. ('' or none at all: the Brain picks.)
export const NO_LOOK = 'none';
export const CUSTOM_LOOK_ID = /^u-[a-z0-9]{1,24}$/; // the ids of the looks a user makes (store.js)

// The look a request carries: NO_LOOK, a built-in, one of the user's own (its words were copied onto the request as
// lookName/lookText/lookMove, so a take keeps it after the look is edited or deleted), or null (the Brain picks).
export function lookOf(p) {
  if (!p?.look) return null;
  if (p.look === NO_LOOK) return NO_LOOK;
  if (LOOKS[p.look]) return LOOKS[p.look];
  return p.lookText ? { name: p.lookName || 'Your look', still: p.lookText, move: p.lookMove || '' } : null;
}

// The camera-and-light reminder for this request, close to the end where a small model weighs it most.
function cameraInstructions(role, hasImage, isVideo, picked) {
  const moves = isVideo ? ', and the camera movement' : '';
  if (hasImage && role === 'pose') {
    const frame = 'Keep the pose and framing in every take. When the pose shows the whole body, keep it in frame from head to toe.';
    if (picked === NO_LOOK) return `${frame} No look. Use only camera and lighting details the theme gives.`;
    const look = picked ? ` Use the look "${picked.name}" where it fits this framing. ${picked.still}.` : '';
    return `Choose light and camera details that suit the theme.${look} ${frame}`;
  }
  if (picked === NO_LOOK) {
    if (hasImage && role === 'recreate') return 'No look: name only the camera and light plainly visible in the image, in plain words, and add none of your own.';
    return `No look: keep the camera and light to what the theme${hasImage ? ' and the image' : ''} say, and add none of your own${isVideo ? '; name a camera movement only if the theme asks for one' : ''}.`;
  }
  if (picked) {
    const want = `The user picked the look "${picked.name}": ${picked.still}${isVideo && picked.move ? `; camera movement: ${picked.move}` : ''}.`;
    if (hasImage && role === 'animate') return `${want} The first frame already fixes the framing and light, so let the look set only the camera movement and pacing.`;
    return `${want} Build the camera and light on this look, filling in the other parts from CAMERA AND LIGHT, and show each by what it does to the picture. Camera or light the theme names still win. Every take keeps this look and varies within it.`;
  }
  if (hasImage && role === 'recreate') return `Name the image's own shot size, camera angle, lens feel, focus, light sources with their direction, exposure and composition, in precise terms from CAMERA AND LIGHT${moves}.`;
  if (hasImage && role === 'animate') return 'The first frame already fixes the framing, lens and light: keep them. Decide the camera movement, and for every new shot after a cut, its shot size and angle.';
  if (hasImage && role === 'character') return 'Decide the viewpoint (shot size, angle, which way the character faces) and the light of the setting, as CAMERA AND LIGHT and the guide describe.';
  return `Name this theme's feeling to yourself (not in the prompt), then pick the combination in CAMERA AND LIGHT that fits it, or build your own. The prompt names one shot size, one camera angle, one lens, one focus, a key light and a second light with their sources, one contrast or exposure word, one composition technique${moves}, each shown by what it does to the picture. Keep any the theme${hasImage ? ' or image' : ''} already sets; at a short length, keep at least the shot size, angle and key light.`;
}

export function buildRequestText(model, p, variation) {
  const hasImage = Boolean(p.hasImage);
  const pose = hasImage && p.imageRole === 'pose';
  const editing = hasImage && model.task === 'edit';
  const theme = (p.theme || '').trim();
  const isVideo = model.kind === 'video';
  const lines = [`Write a prompt for ${model.name} (${model.kind} model).`, ''];

  lines.push(theme ? `THEME: ${theme}` : pose ? 'THEME: none given. Invent a scene that fits the pose.' : `THEME: none given; build the prompt from the attached ${hasImage ? 'image' : 'motion video frames'}.`);
  const extras = (p.extraImages || []).map((img, i) => (img ? { n: i + 2, ...(p.imageSlots?.[i + 1] || {}) } : null)).filter(Boolean);
  const paired = hasImage && usesPlaceAndPerson(model, p.imageSlots);
  const imageRole = paired
    ? 'Put the person from picture 2 into the place shown in picture 1. Describe visible landmarks, objects and their positions in picture 1. Keep its layout, colors, framing and light. Use picture 2 for the person’s appearance. Follow the theme for any requested changes. With no theme, choose a natural pose and keep their clothing.'
    : editing
    ? 'The generator WILL receive this picture to edit. Follow the model guide’s edit format. Apply the theme’s changes and preserve everything else, including identity and composition. With no theme, keep the picture as it is.'
    : imageInstructions(p.imageRole, Boolean(theme), isVideo, Boolean(model.characterSheet));
  if (hasImage) lines.push('', `IMAGE${p.video || extras.length ? ' (the first attached image' : ''}${extras.length && p.imageSlots?.[0]?.label ? `, "${p.imageSlots[0].label}"` : ''}${p.video || extras.length ? ')' : ''}: ${imageRole}`);
  if (extras.length) {
    lines.push('', `MORE PICTURES: the pictures are attached in order; the generator receives them all. ${extras.map(x => `Picture ${x.n}${x.label ? ` ("${x.label}")` : ''}: ${x.hint || 'use it as its name says, and describe what it contributes in words the generator can act on'}.`).join(' ')} Say in the prompt which picture is which, the way this model's guide names its inputs.`);
  }
  if (p.unseen) lines.push('', model.task === 'edit'
    ? 'PICTURE: the generator receives a picture to edit that you cannot see. Follow the model guide’s edit format for the changes the theme asks for, and ask it to keep everything else. Never guess or describe what the picture shows.'
    : 'PICTURE: the generator receives a picture that you cannot see. Write what the theme asks for. Never guess or describe what the picture shows, and don’t mention that you can’t see it.');
  if ((hasImage || p.unseen) && p.characterSheet) {
    lines.push(
      '',
      paired ? 'CHARACTER SHEET: keep these physical traits of the person from picture 2 in every take:' : 'CHARACTER SHEET: the fixed physical traits of the person in the image. They are the same in every prompt:',
      `<<<\n${p.characterSheet}\n>>>`,
      `State EVERY trait of the sheet in the prompt, in the sheet's own words${model.sheetSection ? `, in the ${model.sheetSection} section` : ''}. Never change, soften or leave out a trait, even when the theme doesn't mention it. Clothing and pose come from the theme.`,
    );
  }
  if (p.line?.text) {
    lines.push('', `SPOKEN LINE: the soundtrack is already recorded${p.line.voice?.name ? ` in the voice “${p.line.voice.name}”` : ''}; the generator plays it and animates the mouth to it. The person${hasImage ? ' in the image' : ''} says, word for word: "${p.line.text}". Write that they say exactly these words (quote them), lips moving with them, ${p.line.hold ? 'their face in view while they speak, and the picture’s own framing and angle kept' : 'facing the camera, the shot steady on their face while they speak'}. No other dialogue, no narrator, no music over the words.`);
  }
  if (p.video?.sheetDataUrl) lines.push('', `MOTION VIDEO: ${motionInstructions(p.video, (hasImage ? 1 : 0) + extras.length + 1)}`);
  else if (p.video) lines.push('', 'MOTION VIDEO: the generator receives a motion video that you cannot see, and copies its movement. Describe the movement the theme asks for in the motion part the guide describes; if the theme says nothing about it, name the motion simply ("a person dancing").');
  if (hasImage && !pose && p.sourcePrompt) {
    lines.push(
      '',
      paired ? 'PREVIOUS STEP: this is the prompt that made the place photo. Use details visible in picture 1 for the setting. Picture 2 supplies the person.' : 'PREVIOUS STEP: the attached image was rendered from the prompt below. Use it to name the same people, wardrobe, objects and setting with consistent wording. Follow the image role above and this model\'s guide; do not copy the prompt.',
      `<<<\n${p.sourcePrompt}\n>>>`,
    );
  }

  lines.push('', 'OUTPUT SETTINGS');
  if (pose) lines.push('- Use the shape and size of the pose picture.');
  if (!pose && p.aspectRatio) {
    const o = orientation(p.aspectRatio);
    lines.push(`- Aspect ratio: ${p.aspectRatio}${o ? ` (${o})` : ''}`);
  }
  if (!pose && p.resolution) lines.push(`- Resolution: ${p.resolution}`);
  if (isVideo && p.duration) lines.push(`- Clip duration: ${p.duration}; pace the action to fit it`);
  else if (p.video?.seconds) lines.push(`- Clip duration: as long as the motion video (about ${Math.round(p.video.seconds)} s)`);
  const guide = model.lengthGuide?.[p.length];
  lines.push(`- Prompt length: ${p.length}${guide ? ` (${guide})` : ''}`);

  if (variation && variation.index > 0 && variation.previous.length) {
    const kind = hasImage && Object.hasOwn(VARIATION_DIRECTIONS, p.imageRole) ? p.imageRole : 'reference';
    const dirs = VARIATION_DIRECTIONS[kind];
    const direction = paired ? 'different wording or a small change in the person’s pose that fits the theme and the same place' : editing ? 'different wording and detail for the requested edit only; preserve everything outside that edit' : dirs[(variation.index - 1) % dirs.length];
    lines.push(
      '',
      `VARIATION ${variation.index + 1} OF ${variation.count}. These prompts were already written for this same request${variation.previous.length > RECENT_TAKES ? ` (the latest ${RECENT_TAKES})` : ''}:`,
      // A big batch would flood a small context: the latest few are enough to steer away from.
      ...variation.previous.slice(-RECENT_TAKES).map((t, i, list) => `<<< ${variation.previous.length - list.length + i + 1}\n${t}\n>>>`),
      `Write a clearly different take with ${direction}, while staying faithful to the ${hasImage ? 'theme and image' : 'theme'} and the model guide. Do not reuse their sentences.`,
    );
  }

  // Small models weigh the end most: the camera choices, then the length target.
  lines.push('', `CAMERA AND LIGHT: ${paired ? 'Match picture 1’s viewpoint, framing and lighting across all takes unless the theme asks for a change.' : editing ? 'Keep the picture’s framing, camera angle and lighting unless the theme explicitly changes them. Apply a selected look only where it fits the requested edit.' : cameraInstructions(p.imageRole, hasImage, isVideo, lookOf(p))}`);
  if (theme && pose) {
    lines.push('', 'KEEP THE THEME: the pose picture decides the body position and framing. Keep every other fact in the THEME exactly as given.');
  } else if (theme) {
    const roleNote = paired ? '; apply the requested changes within the photographed place' : hasImage && p.imageRole === 'recreate' ? '; they are the changes to make to the image'
      : hasImage && p.imageRole === 'animate' ? '; they say what happens from the first frame'
        : hasImage && p.imageRole === 'character' ? '; they set the scene, the background and the viewpoint' : '';
    lines.push('', `KEEP THE THEME: every fact in the THEME above stays as given (who and how many, wardrobe and colors, objects, place, time, weather, action, names, quoted words)${roleNote}${p.characterSheet ? ', and every trait of the CHARACTER SHEET' : ''}. Add detail only where it is silent; change nothing it says.`);
  }
  lines.push('', `Write the prompt now${guide ? `, staying within ${guide.replace(/^≈\s*/, '')}` : ''}. Output only the prompt.`);
  return lines.join('\n');
}

// images: the input image's data URL, and/or the motion video's contact sheet (params.video.sheetDataUrl), in that order.
function userMessage(text, images) {
  if (!images.length) return { role: 'user', content: text };
  return {
    role: 'user',
    content: [
      ...images.map(url => ({ type: 'image_url', image_url: { url } })),
      { type: 'text', text },
    ],
  };
}

const imagesFor = (params, imageDataUrl) => [imageDataUrl, ...(params.extraImages || []), params.video?.sheetDataUrl].filter(Boolean);

export function buildGenerateMessages(masterPrompt, model, params, imageDataUrl, variation) {
  return [
    { role: 'system', content: buildSystemPrompt(masterPrompt, model, { noLook: params.look === NO_LOOK, paired: usesPlaceAndPerson(model, params.imageSlots) }) },
    userMessage(buildRequestText(model, { ...params, hasImage: Boolean(imageDataUrl) }, variation), imagesFor(params, imageDataUrl)),
  ];
}

export function buildRefineMessages(masterPrompt, model, params, imageDataUrl, currentPrompt, instruction) {
  return [
    { role: 'system', content: buildSystemPrompt(masterPrompt, model, { noLook: params.look === NO_LOOK, paired: usesPlaceAndPerson(model, params.imageSlots) }) },
    userMessage(buildRequestText(model, { ...params, hasImage: Boolean(imageDataUrl) }), imagesFor(params, imageDataUrl)),
    { role: 'assistant', content: currentPrompt },
    {
      role: 'user',
      content: `Revise the prompt above. Requested change: "${instruction}"\n\nApply the change fully, keep everything else that still fits, and keep following the ${model.name} guide. The facts of the THEME the change doesn't name stay as given. Keep the length target (${model.lengthGuide?.[params.length] || params.length}) unless the change is about length. Output ONLY the complete revised prompt.`,
    },
  ];
}

export const GUIDE_TEMPLATE = `## What this model is
- (1–3 lines: what it generates and what it's best at)

## Prompt structure
- (order of elements, prose vs. tags, special syntax)

## Vocabulary that works
- (camera, lens, lighting, texture, motion terms)

## Avoid
- (words or patterns the model misreads)

## Using an attached image
- Reference: ...
- Recreate: ...
- Animate / first frame (video only): ...

## Aspect ratio & length
- ...`;

export function buildDraftGuideMessages(name, kind, docs) {
  return [
    {
      role: 'system',
      content: `You write prompting guides that another AI assistant follows when it writes prompts for an image or video generation model. Turn the documentation you are given into a clear, imperative, well-structured markdown guide of about 400–900 words, using only what the documentation supports. Do not invent syntax or features. Output only the guide, using this outline:\n\n${GUIDE_TEMPLATE}`,
    },
    {
      role: 'user',
      content: `Target model: ${name} (${kind} generation model)\n\nDocumentation and notes:\n"""\n${docs}\n"""\n\nWrite the guide now.`,
    },
  ];
}

// 🎲 Surprise me with a picture in: the Brain looks at it (and the look picked in step 2) and suggests one idea for
// the theme box that fits what's there, instead of a random one from the list. The words already typed are kept.
export function buildSurpriseMessages({ model, role, staging = false, look = null, theme = '', previous = [], imageDataUrl, personDataUrl }) {
  const isVideo = model.kind === 'video';
  const task = personDataUrl
    ? 'Picture 1 shows the Place. Picture 2 shows the Person. Suggest a simple action for that person in that exact place. Use a visible detail from each photo. Keep the person recognizable and keep the setting and light. You may invent the action. Base objects, clothing and conditions on what is visible or what the creator explicitly asked for.'
    : role === 'pose'
    ? `${POSE_GUIDE} Suggest a person, outfit and setting that suit this pose.`
    : staging
    ? 'The picture is the character a motion video will move: suggest where they are and from what angle (the moves come from the video).'
    : role === 'animate'
      ? 'The picture is the first frame of a video: suggest what happens from this frame on, one action or moment for what is in it and how the camera moves. Keep the people, place and style as they are.'
      : role === 'character'
        ? `The picture shows a person the ${isVideo ? 'video' : 'new picture'} keeps: suggest a new scene for them, a place, an action and a moment.`
        : role === 'recreate'
          ? 'The picture is redone in a new take: suggest one change to it, a twist on its moment, setting or mood.'
          : `The picture is the starting point: suggest a ${isVideo ? 'video' : 'picture'} idea that grows out of what it shows.`;
  const picked = look && look !== NO_LOOK ? look : null;
  return [
    {
      role: 'system',
      content: 'You suggest one surprising idea for a creator who makes images and videos. The idea is a little unexpected, but true to their picture. Answer with only the idea: one sentence of 8 to 25 plain words, no quotes, no lists, no preamble.',
    },
    userMessage([
      task,
      picked ? `The look they picked is "${picked.name}": ${role === 'animate' && isVideo && picked.move ? `${picked.move}, ` : ''}${picked.still}. The idea suits its mood.` : '',
      theme ? `They wrote: "${theme}". Keep that and build the idea around it.` : '',
      previous.length ? `Not one of these, already suggested: ${previous.map(p => `"${p}"`).join('; ')}.` : '',
    ].filter(Boolean).join('\n'), personDataUrl ? [imageDataUrl, personDataUrl] : [imageDataUrl]),
  ];
}

// The idea as one plain sentence: wrappers, quotes and any second line dropped.
export function cleanSurprise(text) {
  const line = cleanPrompt(text).split('\n').map(s => s.trim()).find(Boolean) || '';
  return line.replace(/^(?:idea\s*:\s*)/i, '').replace(/^["“'](.*)["”']$/, '$1').trim().slice(0, 300);
}

// Strip the wrappers small models like to add despite instructions.
export function cleanPrompt(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```[\w-]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();
  s = s.replace(/^(?:sure[,!.]?\s*)?(?:here(?:'|’)?s|here is)\b[^\n]*?:\s*\n+/i, '');
  s = s.replace(/^\**\s*(?:final\s+|revised\s+)?prompt\s*\**\s*:\s*\**\s*/i, '');
  const q = s.match(/^(["“])([\s\S]*)(["”])$/);
  if (q && !/["“”]/.test(q[2])) s = q[2].trim();
  return s;
}

// ---------- character sheet ----------
// Models that keep a person from the image (Krea 2 Character, MiniMax H3 Reference) get a character sheet: the
// person's fixed physical traits, written once from the image, then carried into every take.
export const SHEET_FIELDS = ['Age', 'Face', 'Eyes', 'Eyebrows', 'Nose', 'Lips', 'Skin', 'Hair', 'Facial hair', 'Build', 'Height', 'Marks'];
const SHEET_HINTS = {
  Age: 'apparent age range and gender presentation',
  Face: 'face shape, cheekbones, jaw, chin',
  Eyes: 'eye color, shape, spacing, lashes',
  Eyebrows: 'color, thickness, shape',
  Nose: 'size and shape',
  Lips: 'fullness, shape, natural color',
  Skin: 'tone, undertone, texture, freckles',
  Hair: 'color (with highlights or roots), length, texture, style, parting',
  'Facial hair': 'beard or stubble, or "none"',
  Build: 'body type, shoulders, waist, hips, chest or bust, muscle',
  Height: 'how tall and long-limbed the person looks',
  Marks: 'moles, scars, tattoos, piercings, glasses, braces, with their places, or "none"',
};

export function buildSheetMessages(imageDataUrl) {
  return [
    {
      role: 'system',
      content: 'You describe the physical appearance of the main person in an image, for an artist who must draw that exact same person again in other scenes. You are precise and literal, like a casting sheet. You never describe clothing, pose, expression, background or lighting.',
    },
    userMessage([
      'Write the character sheet of the main person in this image: one line per trait, in this order, as "Trait: description". If the image is a reference sheet showing the same person in several views, describe that one person, using every view.',
      ...SHEET_FIELDS.map(f => `${f}: ${SHEET_HINTS[f]}`),
      '',
      'Each description is a short phrase of concrete visual words (for example "Eyes: light green, almond-shaped, slightly upturned"). Name exact colors. Write only what you can see; for a trait you cannot see, write "not visible". Output only the lines.',
    ].join('\n'), [imageDataUrl]),
  ];
}

// The sheet as "Trait: description" lines: unknown traits and chatter dropped, at most one line per trait.
export function cleanSheet(text) {
  const out = new Map();
  for (const raw of String(text || '').split('\n')) {
    const m = /^[\s*•-]*\**\s*([A-Za-z][A-Za-z /&-]{0,30}?)\s*\**\s*:\s*(.+)$/.exec(raw.trim());
    if (!m) continue;
    const label = m[1].trim().replace(/\s+/g, ' ');
    const value = m[2].trim().replace(/\*+/g, '').replace(/\s+/g, ' ').slice(0, 300)
      .split(/,\s*/).filter(part => !/^(not visible|unknown|n\/a|cannot be seen)\b/i.test(part.trim())).join(', '); // "slim, not visible"
    if (!value || /^(not visible|n\/?a|unknown|none visible|-)\.?$/i.test(value)) continue;
    const key = label.toLowerCase();
    if (!out.has(key)) out.set(key, `${label[0].toUpperCase()}${label.slice(1)}: ${value.replace(/\.$/, '')}`);
  }
  return [...out.values()].slice(0, 20).join('\n');
}

const SHEET_SKIP = new Set(['the', 'and', 'with', 'her', 'his', 'their', 'very', 'slightly', 'light', 'dark', 'medium', 'none', 'that', 'into', 'from', 'over', 'which', 'looks', 'look', 'than', 'mid', 'side', 'small', 'large']);
const sheetWords = s => [...new Set(String(s).toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || [])].filter(w => w.length >= 3 && !SHEET_SKIP.has(w));

// The sheet's traits a prompt doesn't carry: one whose words mostly aren't in it. "none" traits need no words.
export function missingTraits(text, sheet) {
  const have = new Set(sheetWords(text).flatMap(w => [w, ...w.split('-')]));
  return cleanSheet(sheet).split('\n').filter(Boolean).filter(line => {
    const value = line.slice(line.indexOf(':') + 1).trim();
    if (/^none\b/i.test(value)) return false;
    const words = sheetWords(value);
    return words.length && words.filter(w => have.has(w)).length / words.length < 0.6;
  });
}

// Every trait of the sheet in the prompt: the ones the Brain left out are added, where the model's guide puts the
// character (the section named by model.sheetSection), else as a last sentence.
export function withSheet(text, sheet, model = {}) {
  const missing = missingTraits(text, sheet);
  if (!missing.length) return text;
  const traits = missing.map(l => { const i = l.indexOf(':'); return `${l.slice(0, i).toLowerCase()}: ${l.slice(i + 1).trim()}`; }).join('; ');
  const sentence = `The person keeps exactly these traits: ${traits}.`;
  const section = model.sheetSection;
  if (section) {
    const lines = text.split('\n');
    const at = lines.findIndex(l => new RegExp(`^\\s*${section}\\s*:`, 'i').test(l));
    if (at >= 0) {
      const inline = lines[at].replace(new RegExp(`^\\s*${section}\\s*:`, 'i'), '').trim();
      const body = inline ? at : lines.findIndex((l, i) => i > at && l.trim());
      if (body >= 0 && !/^\s*[a-z_]+\s*:\s*$/i.test(lines[body])) {
        lines[body] = `${lines[body].trimEnd()} ${sentence}`;
        return lines.join('\n');
      }
    }
  }
  return `${text.trimEnd()}${/\n\n/.test(text) ? '\n\n' : ' '}${sentence}`;
}

// ---------- keep the theme: the cross-check after a take is written ----------

// A second, short, text-only call: which facts of the theme did the prompt change, drop or contradict?
export function buildCheckMessages({ theme, text, role, hasImage, instruction, sheet }) {
  const notes = [
    hasImage && role === 'pose' ? 'The pose picture sets the body position and framing. Allow those to differ from the theme. Check all other facts, including who the person is, their clothes and the setting.' : '',
    hasImage && role === 'recreate' ? 'The theme lists changes to make to a picture the prompt describes; only those changes count as facts.' : '',
    hasImage && role === 'animate' ? 'The theme says what happens from a first frame; the prompt may also describe that frame.' : '',
    hasImage && role === 'character' ? 'The theme sets the scene, background and viewpoint; the person\'s look comes from a character sheet, not the theme.' : '',
    sheet ? 'A character sheet fixes the person\'s traits; wardrobe and pose come from the theme.' : '',
    instruction ? `The user then asked for this change: "${instruction}". What the change asks for is not a lost fact, even where it differs from the theme.` : '',
  ].filter(Boolean);
  return [
    { role: 'system', content: 'You CHECK THE PROMPT written for an image or video generator against the user\'s idea (the THEME). Go through every fact the theme states: who and how many, age and gender as given, wardrobe and its colors, objects and their colors, the place, the time of day, the weather, the action, names, quoted words. A fact is kept when the prompt says the same thing in any wording ("a crimson gown" keeps "a red dress"; "a pair of dogs" keeps "two dogs"). A fact is lost when the prompt changes it (another color, count, object, place, time or action), leaves it out, or contradicts it. Details the prompt adds where the theme says nothing are fine, and so are its camera, light and style choices. Answer with a JSON array only: one {"given": "<the fact, in the theme\'s words>", "written": "<what the prompt says instead, or \\"left out\\">"} per lost fact, and [] when every fact is kept. No other text.' },
    { role: 'user', content: `THEME:\n<<<\n${theme}\n>>>\n\nPROMPT:\n<<<\n${text}\n>>>\n${notes.length ? `\n${notes.join(' ')}\n` : ''}\nList every fact of the THEME the PROMPT changed, dropped or contradicted, as a JSON array of {"given", "written"}. [] if none.` },
  ];
}

// The words of a refine instruction that say what it's about ("both hands pressed against his helmet" → both,
// hands, pressed, helmet), compared by their first letters so "hands" meets "hand" and "pressed" meets "presses".
const CHANGE_SKIP = new Set([...SHEET_SKIP, 'against', 'while', 'more', 'less', 'make', 'change', 'instead', 'please', 'same', 'keep', 'should', 'must', 'now', 'then', 'this', 'that', 'there', 'here', 'about', 'like', 'just', 'only', 'also', 'still', 'some', 'they', 'them', 'him', 'she', 'its']);
const stem = w => w.replace(/-.*$/, '').slice(0, 5);
const changeStems = instruction => new Set(sheetWords(instruction).filter(w => w.length >= 4 && !CHANGE_SKIP.has(w)).map(stem));

// The checker's answer as [{ given, written }]: the JSON array in it (fences, chatter or a bracket wrong are
// forgiven), else "given → written" / "given: written" lines. Only facts whose words are in the theme count, and a
// fact whose every word is in the prompt as well isn't lost (a checker likes to name the subject: "a surfer").
// After a refine, a fact the instruction is about (they share a word: "both hands" and "his right hand") isn't
// lost either, whatever the checker says: the user asked for that change, and putting the theme back would undo it.
export function parseDrift(answer, theme, text = '', instruction = '') {
  const s = String(answer || '').replace(/```[a-z]*\n?/g, '').trim();
  const a = s.indexOf('[');
  const b = s.lastIndexOf(']');
  let list = a >= 0 && b > a ? parseLoose(s.slice(a, b + 1)) : null;
  if (!Array.isArray(list)) {
    list = s.split('\n').map(l => /^[\s\-*•\d.]*"?([^"→:]{2,80}?)"?\s*(?:→|->|:)\s*"?(.{1,80}?)"?\s*$/.exec(l)).filter(Boolean).map(m => ({ given: m[1], written: m[2] }));
  }
  const inTheme = new Set(sheetWords(theme));
  const inText = new Set(sheetWords(text).flatMap(w => [w, ...w.split('-')]));
  const asked = changeStems(instruction);
  const out = [];
  for (const d of list) {
    const given = String(d?.given ?? d?.fact ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const written = String(d?.written ?? d?.prompt ?? 'left out').replace(/\s+/g, ' ').trim().slice(0, 80) || 'left out';
    const words = sheetWords(given);
    if (!given || !words.some(w => inTheme.has(w))) continue; // a fact the theme never gave
    if (text && words.every(w => inText.has(w) || w.split('-').every(x => inText.has(x)))) continue; // it's all there
    if (asked.size && words.some(w => w.length >= 4 && !CHANGE_SKIP.has(w) && asked.has(stem(w)))) continue; // what the refine asked to change
    if (!out.some(x => x.given.toLowerCase() === given.toLowerCase())) out.push({ given, written });
  }
  return out.slice(0, 8);
}

// The refine instruction that puts the lost facts back (sent through buildRefineMessages).
export const putBackInstruction = drift => `Put back these facts of the THEME exactly as given, and change nothing else: ${drift.map(d => `${d.given.replace(/"/g, '')} (you wrote: ${d.written.replace(/"/g, '')})`).join('; ')}`;
