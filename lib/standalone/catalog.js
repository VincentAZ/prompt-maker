// Release assets are executable. Only these builds may be installed, after checking
// the archive against the publisher's SHA-256. Model repositories supply data only.
const llama = 'https://github.com/ggml-org/llama.cpp/releases/download/b13728/';
const sd = 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1339-75c49f8/';
const vision = 'https://huggingface.co/ggml-org/Qwen3-VL-2B-Instruct-GGUF/resolve/ea6a11058182570be6436b9a2e4ee7f7b49f908d/';
const image = 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files/';

const file = (name, url, bytes, sha256) => ({ name, url, bytes, sha256, filename: url.split('/').at(-1) });

export const weights = {
  brain: file('Brain', vision + 'Qwen3-VL-2B-Instruct-Q8_0.gguf', 1834427296, 'b7802e29f71a9e5b5e3f83f613df898a2204342dcea71a231ea501d481813c39'),
  projector: file('Vision', vision + 'mmproj-Qwen3-VL-2B-Instruct-Q8_0.gguf', 445053056, '69066c8f279ec85ff48ab4059f6ebba0d2932ca57667f2bbdac7d9805bca9e7b'),
  decoder: file('Image decoder', image + 'vae/ae.safetensors', 335304388, 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38'),
  encoder: file('Text encoder', image + 'text_encoders/qwen_3_4b.safetensors', 8044982048, '6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a'),
  diffusion: file('Z-Image Turbo', image + 'diffusion_models/z_image_turbo_bf16.safetensors', 12309866400, '2407613050b809ffdff18a4ac99af83ea6b95443ecebdf80e064a79c825574a6'),
};

export function archives(platform, cuda) {
  if (platform === 'linux') return {
    brain: [file('Brain engine', llama + 'llama-b13728-bin-ubuntu-x64.tar.gz', 24831947, 'c3522f56f9283d598c215741ce1e3ef1fc9f1e04ddd056a886d3e3daa7562e47')],
    renderer: [cuda
      ? file('NVIDIA renderer', sd + 'sd-master-75c49f8-bin-Linux-Ubuntu-24.04-x86_64-cuda12.zip', 1179339627, '119b5237cfb4316504661006becb91b546c0dfd6d67205597185b8eb3fb1a665')
      : file('CPU renderer', sd + 'sd-master-75c49f8-bin-Linux-Ubuntu-24.04-x86_64.zip', 35501937, 'cdae08920db83e1ad5ea5cfc3c2ebb83b62640142a4b0344e4bf60ce8cce12c3')],
  };
  if (platform === 'win32') return {
    brain: [file('Brain engine', llama + 'llama-b13728-bin-win-cpu-x64.zip', 27792210, '3e924e1cdf2bbcd260e8e3083f9f16cffe32e405c8a1c4cbbb6e6231cf2df139')],
    renderer: cuda ? [
      file('NVIDIA renderer', sd + 'sd-master-75c49f8-bin-win-cuda12-x64.zip', 526351014, '3065bcd397b47994c752c4dc51625befc6977fb80ea4bb4a06a888228bffed67'),
      file('NVIDIA libraries', sd + 'cudart-sd-bin-win-cu12-x64.zip', 563452046, 'fe20366827d357c00797eebb58244dddab7fd9a348d70090c3871004c320f38d'),
    ] : [file('CPU renderer', sd + 'sd-master-75c49f8-bin-win-cpu-x64.zip', 21081685, '7e7fce3e20fe49ae822219771f47fd70ca797c6f50d63825a608944448a7e2d9')],
  };
  throw new Error('This preview needs Windows or Linux on an x64 computer.');
}
