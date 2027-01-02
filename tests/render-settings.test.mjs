import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt } from '../lib/workflows.js';
import { renderFacts } from '../public/render-settings.js';

function facts(entry, render, index = 0) {
  const result = renderFacts({ entry, index, render }, {
    lookName: id => ({ '': 'Brain picks', none: 'No look', cozy: 'Cozy' })[id],
    brain: 'Writer', model: 'Painter',
  });
  return Object.fromEntries(result.sections.flatMap(s => s.rows));
}

test('render details keep the saved Look and writing choices, including zero, per prompt version', () => {
  const entry = {
    look: 'u-lamp', lookName: 'Lamp', lookText: 'Soft light', temperature: 0.9, length: 'short',
    variations: [{ versions: [{}, { writing: { customLook: { name: 'Window', text: 'Daylight' }, temperature: 0, top_p: 0, seed: 0, sets: ['Portraits'], checkTheme: false } }] }],
  };
  const original = facts(entry, { versionIndex: 0 });
  assert.equal(original.Look, 'Lamp');
  assert.equal(original['Camera and light'], 'Soft light');
  const next = facts(entry, { versionIndex: 1, seed: 0, count: 2 });
  assert.equal(next.Look, 'Window');
  assert.equal(next['Camera and light'], 'Daylight');
  assert.equal(next['Writing creativity'], 0);
  assert.equal(next['Top P'], 0);
  assert.equal(next['Brain seed'], 0);
  assert.equal(next['Check idea'], 'Off');
  assert.equal(next['Prompt sets'], 'Portraits');
  assert.equal(next.Seed, 0);
  assert.equal(next['Renders per take'], 2);
  assert.equal(next['Prompt length'], 'Short');
  assert.equal(next.Version, 2);
  assert.equal(facts({}, {}).Look, 'Brain picks');
  assert.equal(facts({ look: 'cozy' }, {}).Look, 'Cozy');
  assert.equal(facts({ look: 'none' }, {}).Look, 'No look');
  assert.equal(facts({ manual: true, look: 'cozy' }, {}).Look, 'Not used');
});

test('the render keeps workflow defaults, changes and each pass as sent, without keeping the graph or file paths', () => {
  const sampler = { steps: 10, cfg: 2, seed: 10, sampler_name: 'euler', scheduler: 'normal', denoise: 0.7 };
  const workflow = {
    prompt: {
      1: { class_type: 'CLIPTextEncode', inputs: { text: '' } },
      2: { class_type: 'CLIPTextEncode', inputs: { text: 'test negative' } },
      3: { class_type: 'KSampler', inputs: { ...sampler, positive: ['1', 0], negative: ['2', 0] } },
      4: { class_type: 'KSampler', inputs: { ...sampler, scheduler: 'simple' } },
      5: { class_type: 'LoadImage', inputs: { image: '' } },
      6: { class_type: 'SaveImage', inputs: { filename_prefix: 'private-path' } },
      7: { class_type: 'UNETLoader', inputs: { unet_name: 'private-folder/painter.safetensors' } },
      8: { class_type: 'CLIPLoader', inputs: { clip_name: 'reader.safetensors' } },
    },
    mapping: { prompt: [{ node: '1', input: 'text' }], seed: [], image: { node: '5', input: 'image' } },
    options: {}, overrides: { '4|cfg': 0, '4|steps': 21, '3|denoise': 0 },
  };
  const { applied } = buildPrompt(workflow, { seed: 0, text: 'test positive', imageName: 'private-image.png' });
  const saved = structuredClone(applied);
  workflow.prompt[3].inputs.scheduler = 'changed';
  const result = facts({}, saved);
  assert.equal(result['Scheduler · #3'], 'normal');
  assert.equal(result['Scheduler · #4'], 'simple');
  assert.equal(result['Steps · #4'], 21);
  assert.equal(result['CFG · #4'], 0);
  assert.equal(result['Denoise · #3'], 0.7);
  assert.equal(result['Negative prompt'], 'test negative');
  assert.equal(result['The model'], 'painter.safetensors');
  assert.equal(result['Text encoder (reads the prompt)'], 'reader.safetensors');
  assert.doesNotMatch(JSON.stringify(saved.settings), /private-|test positive|class_type/);
});

test('prompt choices, requested size, actual size and the motion and voice controls stay distinct', () => {
  const workflow = {
    prompt: {
      1: { class_type: 'CLIPTextEncode', inputs: { text: '' } },
      2: { class_type: 'Video', inputs: { fps: 24, frames: 0, width: 0, height: 0, pose_strength: 1.1, pose_start_percent: 0, pose_end_percent: 0.8, reference_image_strength: 0.9 } },
      3: { class_type: 'LoadImage', inputs: { image: '' } },
      4: { class_type: 'LoadVideo', inputs: { video: '' } },
      5: { class_type: 'LoadAudio', inputs: { audio: '' } },
    },
    mapping: {
      prompt: [{ node: '1', input: 'text' }], seed: [],
      image: { node: '3', input: 'image' }, video: { node: '4', input: 'video' }, audio: { node: '5', input: 'audio' },
      ...Object.fromEntries(['fps', 'frames', 'width', 'height'].map(input => [input, { node: '2', input }])),
    },
    options: { frameRule: '8n+1', snap: 16, fps: 30 },
  };
  const asked = { resolution: '1001×777', duration: '3s', aspectRatio: '1.29:1' };
  const { applied } = buildPrompt(workflow, {
    ...asked, text: '', imageName: 'picture.png', imageLabels: ['Person'], videoName: 'video.webm', audioName: 'speech.wav', videoFrames: 120, videoFps: 24,
  });
  const entry = {
    imageFile: 'picture.png', imageRole: 'character', unseen: true, aspectRatio: '1:1', resolution: '768×768', duration: '4s',
    line: { text: 'Hello', voice: { name: 'Narrator' }, seconds: 2, hold: 0 },
    video: { width: 640, height: 480, seconds: 5, fps: 60 },
    variations: [{ versions: [{ writing: { unseen: false, sawMotion: true } }] }],
  };
  const rows = facts(entry, { ...applied, versionIndex: 0, asked, size: '640×480', fps: 25, playSeconds: 2.35, cut: { from: 3, to: 2.35 } });
  assert.equal(rows.Size, '640×480');
  assert.equal(rows['Prompt size'], '768×768');
  assert.equal(rows['Requested size'], '1001×777');
  assert.equal(rows['Workflow size'], '1008×784');
  assert.equal(rows['Prompt duration'], '4s');
  assert.equal(rows.Duration, '3s');
  assert.equal(rows['Frame count rule'], '8n+1');
  assert.equal(rows['Frame rate'], '25 fps');
  assert.equal(rows['Workflow rate'], '24 fps');
  assert.equal(rows['Pose start'], 0);
  assert.equal(rows['Pose strength'], 1.1);
  assert.equal(rows['Pose end'], 0.8);
  assert.equal(rows['Character strength'], 0.9);
  assert.equal(rows['Motion frames'], 120);
  assert.match(rows['Motion video'], /60 fps/);
  assert.equal(rows['Motion rate sent'], '24 fps');
  assert.equal(rows['Voice used'], 'On');
  assert.equal(rows['Video used'], 'On');
  assert.equal(rows['Brain saw pictures'], 'Yes');
  assert.equal(rows['Brain saw motion'], 'Yes');
  assert.equal(rows['Sent to workflow'], 'Person');
  assert.equal(rows.Voice, 'Narrator');
  assert.equal(rows.Hold, '0s');
  assert.equal(rows.Playback, '2.35s');
  assert.equal(rows['Cut to the line'], '3s to 2.35s');
});

test('older renders show what is recorded, including overrides without a sampler and the size asked for', () => {
  const old = facts({ aspectRatio: '1:1', resolution: '512×512' }, {
    size: '1008×576', asked: { aspectRatio: '16:9', resolution: '1010×570' }, steps: 12, cfg: 0,
    overrides: { '5|scheduler': 'simple', '5|pose_start_percent': 0, '8|replacement_mode': false, '1|unet_name': 'Example', '9|other_setting': 0.125 },
  });
  assert.equal(old.Shape, '16:9');
  assert.equal(old.Size, '1008×576');
  assert.equal(old['Requested size'], '1010×570');
  assert.equal(old.Steps, 12);
  assert.equal(old.CFG, 0);
  assert.equal(old['Scheduler · #5'], 'simple');
  assert.equal(old['Pose start · #5'], 0);
  assert.equal(old.Background, 'From picture');
  assert.equal(old['Image model'], 'Example');
  assert.equal(old['Other setting · #9'], 0.125);
  assert.ok(!('Denoise' in old) && !('Made' in old));
  const beforeRequestsWereSaved = facts({ resolution: '512×512', aspectRatio: '1:1' }, { size: '1280×720' });
  assert.equal(beforeRequestsWereSaved['Prompt size'], '512×512');
  assert.equal(beforeRequestsWereSaved['Prompt shape'], '1:1');
  assert.ok(!('Requested size' in beforeRequestsWereSaved) && !('Shape' in beforeRequestsWereSaved));
});

test('own files and films have media details and no invented prompt, Look or Brain', () => {
  for (const entry of [{ joined: true, brought: true }, { joined: true }]) {
    const rows = facts(entry, { size: '640×360', duration: '2s', fps: 24 });
    assert.equal(rows.Size, '640×360');
    assert.equal(rows['Frame rate'], '24 fps');
    assert.ok(!('Look' in rows) && !('Brain' in rows) && !('Seed' in rows));
  }
  const film = facts({ joined: true }, { joined: [{}, {}], shape: 'tall', captions: { show: true }, dip: false });
  assert.equal(film.Shape, 'Tall');
  assert.equal(film.Clips, 2);
  assert.equal(film.Subtitles, 'On');
  assert.equal(film['Even volume'], 'Off');
  assert.equal(film['Lower music for speech'], 'Off');
  assert.equal(film['Frame rate'], '24 fps');
});
