# Standalone picture preview

The preview runs as a separate loopback instance. It shares the main app's playbook, prompt builder, streamed answer reader, history store, file serving and PNG reader. Its smaller Create and Library views expose the supported picture flow. The existing studio retains all 19 models.

## Reproduce the test

Start `standalone.js` with Node.js 20.11 or newer. The desktop launchers also open a browser. Use `PM_STANDALONE_HOME` for a disposable preview profile and `PM_STANDALONE_PORT` for a different port. The defaults are port 5327 and a separate `prompt-maker-standalone` folder under the Linux user data directory or Windows Local AppData. The preview ignores the ordinary studio's data override. Settings shows the version and lets you switch renderers.

1. From an empty profile choose CPU and run setup. Stop while downloading a large file, then resume. Setup must recheck existing bytes, validate the server's range response and match the whole SHA-256 before installation.
2. Close the preview. With the same profile environment variable, run `node tests/standalone-brain.mjs` for the color chart and a streamed, read-only Assistant tool request. The test checks the arguments and does not execute a tool. The full Assistant is outside this preview.
3. Disable external networking for the test instance while keeping loopback. Run `node tests/standalone-live.mjs` to start a private server, generate a picture, reopen the PNG recipe and render it again. This leaves two synthetic pictures in the test Library. A matching recipe is required. Pixel identity can vary across devices and builds.
4. Open Library after a restart. Check export, import, editing, Stop during writing and drawing, and deletion. Closing or refreshing the tab cancels an active request. Restart clears abandoned work folders. Resuming interrupted renders remains open.
5. Run `node --test tests/standalone.test.mjs` for offline fixtures. For screenshots, set `CLEAN` and `DEMO` to preview URLs with empty Libraries, before and after setup respectively, and run `node tests/screenshots.mjs standalone`.

## Engines and model files

The [download catalog](../lib/standalone/catalog.js) pins release archives and model files by URL, byte count and SHA-256. Setup checks bytes on download, then uses file size and presence for offline startup. Existing files are not continuously rehashed. For a damaged installation, close the preview and move the affected item out of its `runtime` folder before running setup. Keep the separate `library` folder.

- [llama.cpp b13728](https://github.com/ggml-org/llama.cpp/releases/tag/b13728) runs [Qwen3-VL 2B Instruct Q8 and its projector](https://huggingface.co/ggml-org/Qwen3-VL-2B-Instruct-GGUF/tree/ea6a11058182570be6436b9a2e4ee7f7b49f908d) on CPU. The private server uses an ephemeral port, a random per-job key, offline mode and an 8,192-token context. It exits before drawing starts.
- [stable-diffusion.cpp 75c49f8](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-1339-75c49f8) loads [three split weight files](https://huggingface.co/Comfy-Org/z_image_turbo/tree/6fc90a3b1b653e935a0d175e260736de25b84df5/split_files) directly. Only the diffusion model, Qwen3 text encoder and decoder come from this model repository. The preview downloads no Python, custom nodes or workflow server. The Brain's GGUF is separate from the renderer's text encoder.
- A versioned JSON recipe fixes the sampler, schedule, guidance, shift, model and engine build. A PNG stores that recipe as UTF-8 text. Unsupported fields are rejected. Model files, engine paths and extensions cannot be supplied by a recipe.
- Complete the platform library audit, redistribution and model terms review before packaging. Current setup downloads the files from their publishers. The Windows CPU archive sizes, hashes and executable locations were checked without executing them.

## Measured Linux CPU run

On December 26, 2026, a Ryzen 9 9950X ran the CPU builds using 10 threads. No GPU was assigned. These are single observations under concurrent load. System RAM figures below are peak resident memory of a process, not the sum of all processes.

| Check | Observed |
| --- | --- |
| Empty-profile browser setup | 23.03 GB downloaded in about 3 min 33 s. The final runtime used about 23.13 GB. |
| Interrupted transfer | Resumed the encoder from 5,026,520,483 bytes and verified the complete file. |
| Brain | Recognized left red and right blue. The streamed tool call selected the gallery. |
| Network-isolated Create | Only loopback was available. No provider directories, model caches or running host services were accessible. Brain ready in 1.9 s, prompt complete at 27.8 s, picture saved at 269.3 s. |
| Network-isolated replay | 218.6 s from saved prompt to PNG. The two files had identical SHA-256 hashes. Peak process memory across both jobs was 11.9 GiB. |
| Picture | 512 × 512, eight steps, guidance 1, shift 3, res_multistep and simple. The red sailboat, mountains and reflected light were recognizable. Fine rigging and framing need more comparisons. |
| Stop | Stopped both real engines from the browser. Neither left a partial Library entry. |

The initial CPU sample took 222.8 s to render. The separate fresh browser installation saved a picture in about 214 seconds including prompt writing. Its Brain added a person absent from the idea. The preview now omits unrelated examples and directs the Brain to keep the original subjects. The follow-up prompt kept just the requested scene. That last check stopped before drawing. No visual or speed comparison against the full studio has been completed.

## Workflow checklist

Each link leads to the exact source variant and its component file list. Controls are the original workflow's mapped inputs. Only the last row has a native prototype. For each pending row, record the chosen engine, exact control mapping, hardware, output quality, peak RAM and GPU memory, timings and failures as tests land. There are 31 variants and 49 distinct model filenames. A compatible file extension alone cannot establish support.

| Model and variant | Files | Input controls | Standalone status or next check |
| --- | ---: | --- | --- |
| [dirty-moss / text-to-image-bf16](../workflows/dirty-moss/text-to-image-bf16.json) | 3 | prompt, width, height, seed | Check weight loading and sampler parity |
| [dirty-moss / text-to-image-v1-bf16](../workflows/dirty-moss/text-to-image-v1-bf16.json) | 3 | prompt, width, height, seed | Check weight loading and sampler parity |
| [dirty-moss / text-to-image-v1](../workflows/dirty-moss/text-to-image-v1.json) | 3 | prompt, width, height, seed | Check weight loading and sampler parity |
| [dirty-moss / text-to-image](../workflows/dirty-moss/text-to-image.json) | 3 | prompt, width, height, seed | Check weight loading and sampler parity |
| [flux-3-klein-base / text-to-image-bf16](../workflows/flux-3-klein-base/text-to-image-bf16.json) | 3 | prompt, width, height, seed | Test fine detail and compressed weights |
| [flux-3-klein-base / text-to-image-fast-int8-convrot](../workflows/flux-3-klein-base/text-to-image-fast-int8-convrot.json) | 3 | prompt, width, height, seed | Test fine detail and compressed weights |
| [flux-3-klein-base / text-to-image-int8-convrot](../workflows/flux-3-klein-base/text-to-image-int8-convrot.json) | 3 | prompt, width, height, seed | Test fine detail and compressed weights |
| [flux-3-klein-base / text-to-image-nvfp4](../workflows/flux-3-klein-base/text-to-image-nvfp4.json) | 3 | prompt, width, height, seed | Test fine detail and compressed weights |
| [flux-3-klein-base-edit / image-edit-bf16](../workflows/flux-3-klein-base-edit/image-edit-bf16.json) | 3 | prompt, seed, image, images | Check preservation of untouched regions |
| [flux-3-klein-base-edit / image-edit-int8-convrot](../workflows/flux-3-klein-base-edit/image-edit-int8-convrot.json) | 3 | prompt, seed, image, images | Check preservation of untouched regions |
| [flux-3-klein-base-edit / image-edit-nvfp4](../workflows/flux-3-klein-base-edit/image-edit-nvfp4.json) | 3 | prompt, seed, image, images | Check preservation of untouched regions |
| [krea-2-character / identity-edit](../workflows/krea-2-character/identity-edit.json) | 4 | prompt, image, width, height, seed, images | Check character and scene fidelity |
| [krea-2-character / into-your-picture](../workflows/krea-2-character/into-your-picture.json) | 4 | prompt, image, width, height, seed, images | Check character and scene fidelity |
| [krea-2-raw-i2i / image-to-image](../workflows/krea-2-raw-i2i/image-to-image.json) | 4 | prompt, image, seed | Check RAW appearance and input handling |
| [krea2-raw / text-to-image](../workflows/krea2-raw/text-to-image.json) | 4 | prompt, aspect, seed | Check RAW appearance and input handling |
| [ltx-2-3 / image-to-video](../workflows/ltx-2-3/image-to-video.json) | 4 | prompt, image, width, height, seconds, fps, seed | Check both passes, upscaling and sound |
| [ltx-2-3-t2v / text-to-video](../workflows/ltx-2-3-t2v/text-to-video.json) | 4 | prompt, width, height, seconds, fps, seed | Check both passes, upscaling and sound |
| [minimax-h3 / image-to-video](../workflows/minimax-h3/image-to-video.json) | 4 | prompt, image, aspect, seconds, fps, seed, audio | Test a spoken line and lip sync |
| [minimax-h3-image / text-to-image](../workflows/minimax-h3-image/text-to-image.json) | 3 | prompt, width, height, seed | Compare image detail |
| [minimax-h3-image-edit / image-edit](../workflows/minimax-h3-image-edit/image-edit.json) | 3 | prompt, image, seed, images | Compare image detail |
| [minimax-h3-orbit / orbit](../workflows/minimax-h3-orbit/orbit.json) | 4 | prompt, image, width, height, seconds, fps, seed | Check references, framing and timing |
| [minimax-h3-ref / reference-to-video](../workflows/minimax-h3-ref/reference-to-video.json) | 4 | prompt, image, width, height, seconds, fps, seed, images | Check references, framing and timing |
| [minimax-h3-t2v / text-to-video](../workflows/minimax-h3-t2v/text-to-video.json) | 4 | prompt, aspect, seconds, fps, seed, audio | Test a spoken line and lip sync |
| [moss-image / text-to-image-bf16](../workflows/moss-image/text-to-image-bf16.json) | 3 | prompt, width, height, seed | Check weight loading and sampler parity |
| [moss-image / text-to-image](../workflows/moss-image/text-to-image.json) | 3 | prompt, width, height, seed | Check weight loading and sampler parity |
| [nemotron-image / text-to-image-bf16](../workflows/nemotron-image/text-to-image-bf16.json) | 2 | prompt, width, height, seed | Check weight loading and sampler parity |
| [nemotron-image / text-to-image-int8](../workflows/nemotron-image/text-to-image-int8.json) | 2 | prompt, width, height, seed | Check weight loading and sampler parity |
| [nemotron-image / text-to-image](../workflows/nemotron-image/text-to-image.json) | 2 | prompt, width, height, seed | Check weight loading and sampler parity |
| [qwen-image-edit / image-edit](../workflows/qwen-image-edit/image-edit.json) | 4 | prompt, image, seed, images | Compare multi-reference edits |
| [wan-animate-2 / motion-transfer](../workflows/wan-animate-2/motion-transfer.json) | 4 | prompt, motion, image, video, width, height, frames, seed | Check long motion transfer and joins |
| [z-image / text-to-image](../workflows/z-image/text-to-image.json) | 3 | prompt, width, height, seed | Check guidance (CFG 4) and sampler parity |
| [z-image-turbo / text-to-image](../workflows/z-image-turbo/text-to-image.json) | 3 | prompt, width, height, seed | Linux CPU prototype above. Check NVIDIA, Windows and larger sizes. |
