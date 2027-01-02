# Prompt Maker guide

The full manual for [Prompt Maker](../README.md): every page, setting and trick. The README has the short version.

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Using Prompt Maker](#using-prompt-maker)
- [Rendering with ComfyUI (optional)](#rendering-with-comfyui-optional)
- [Target models](#target-models)
- [Choosing a Brain](#choosing-a-brain)
- [Settings](#settings)
- [Offline](#offline)
- [Your data](#your-data)
- [Troubleshooting](#troubleshooting)
- [Platform support](#platform-support)
- [Development](#development)
- [Contributing](../README.md#contributing)
- [Acknowledgements](../README.md#acknowledgements)
- [License](../README.md#license)

## Features

- **Theme → prompt.** Type an idea ("a woman at the beach with a soda in her hand"), pick a model, and get a finished prompt.
- **Image → prompt.** Drop in an image and use it three ways:
  - 🎯 **Reference**: borrow its look and blend it with your theme.
  - 🪞 **Recreate**: describe it so the model can reproduce it.
  - 🎬 **Animate**: video models only. The image is frame one, and the prompt describes what happens next.
- **Image alone.** Leave the theme empty and it suggests a prompt from the image.
- **✍️ Your own prompt (off by default).** Already have the prompt? Switch on **Use my own prompt, word for word** under **Your idea → Prompt options**: what you type or paste is sent to the model exactly as it is, with your image and your workflow. No Brain is asked, so LM Studio can even be off.
- **📜 Make it again from a file.** Drop in a picture or video made with ComfyUI, A1111, Forge or Civitai and, when it keeps how it was made, **📜 Recipe inside** puts it all back in one click: its prompt word for word, the model and workflow, its LoRAs at their strengths, the seed, size and length ([more](#make-it-again-from-a-picture-or-video)).
- **🧾 Same person, every render (Krea 2 Character, MiniMax H3 Reference).** Drop in a picture of someone and they stay themselves in brand-new pictures and clips: the Brain writes their **character sheet** once (face, eyes, hair, skin, build, marks), you can fix any line, and every take carries all of it. **🪪 Turnaround** renders them from every side and makes that the picture to follow. No denoise: the picture is the person, not a picture to repaint ([more](#same-person-every-render)).
- **🎬 Story: a script becomes a film.** Paste a script or an idea and get scenes you can play right away, then lines in your voices, a picture for every scene, clips, and a film to cut. Every step waits for your yes, and changing one scene leaves the rest alone ([how](#story)).
- **✨ Finish a picture.** Paint over a hand, a face or anything else and have just that spot drawn again, taken out or replaced; then make the picture 2 or 4 times larger. Your original stays as it is ([how](#finish-a-picture)).
- **🎙 Voices, sound effects and music.** Describe a voice once ("a woman in her late twenties, warm light alto, soft Midwestern lilt"), hear it, and keep it by name: every line you write can then be said in it, on this computer, for free. Connect your own ElevenLabs account and you also get its studio voices, any sound effect you can describe, and music. Make a few takes, listen, and star the best. In a video on MiniMax H3 the person in your picture says the line, lips in time. See [Voices](#voices).
- **🕺 Character animation (Wan Animate 2).** Give it a character image and a motion video: your character performs the video's moves, in a setting and from a camera angle you describe. The Brain watches the video (a sheet of its frames) to name the motion, and ComfyUI's own Wan Animate 2 templates are one click away, set up for you. A model file your ComfyUI lacks is one **⬇ Download** away, and a video's black bars one **✂️ Crop** away.
- **Spell check where you write.** Your idea, the prompts in the takes, the Tweak it… boxes, the character sheet, looks, voice descriptions, the assistant's message box and the Brain's instructions underline misspelled words; right-click one for suggestions. It uses your browser's own spell check, so it works offline and follows the browser's language (if nothing is underlined, turn spell check on in the browser's settings).
- **Model-aware settings.** Shape, size, duration (video) and prompt length. Size offers presets for the chosen shape. When the model’s maker publishes size guidance, **★ Recommended** comes first with the dimensions for that shape, under a heading that names the maker (*MiniMax recommends*), and a model you haven't set a size for starts on it. Pick another size and the **★ Use recommended** button under Size takes you back. None of them fit? Pick **✎ Type your own size…**, enter a width and height and click **✓ Use**: Shape turns to the size's shape (1280×720 → 16:9; a size no preset fits gets its own, like 1000×700 → **10:7 ✎**), so the render and the prompt are never sideways. The size stays in that model's menu as "Your size: …" and stays picked, shape and all, even after a restart; picking it again from the menu brings its shape back, and picking another Shape moves to a size in that shape (a picture you add does the same: its shape rules, so a square picture on MiniMax takes 768p, not your 2:3 size). **✕ Forget** takes it out. The render comes out at the size you pick, even with a workflow that works out its own size from a shape (like Krea's Dual Resolution Selector): the size goes past that node, straight to its latent and final size, so that workflow's own upscale is not used.
  - Uploading an image **matches the aspect ratio to it** automatically.
  - Each model remembers your last choices.
- **🎥 Directed like a film shot.** Every prompt gets camera and light chosen for your theme's mood, not the same default every time: a shot size, a camera angle, a lens, the focus, a main light and a second one with where they come from, a contrast word ("low-key", "high contrast") and a composition ("leading lines", "frame within a frame"). Want a particular feel? One click on a **Look** under your theme: 🪟 Natural, 🕯️ Intimate, ⚡ Powerful, 🌫️ Lonely, 🫣 Suspense, 👻 Horror, 🕵️ Noir, ☁️ Dreamy, 📷 Gritty, 🏔️ Epic or 💎 Luxury (video models get a camera move to match). Name a camera or light in your theme and it's kept. With a picture to 🎬 animate, its framing and light stay, and only the camera's movement is chosen.
- **🚫 No look, or your own.** **No look** keeps the Brain's hands off the camera and light: only what your theme or image says. **＋ Your own look…** keeps a look you describe yourself (a name, what the camera and light do, the camera move on video) next to the built-in ones.
- **Every detail you typed stays.** The Brain is told to keep every fact of your idea (who and how many, colors, clothes, objects, place, time, weather, what happens, quoted words) and to add detail only where you said nothing. After each take, one short check puts back any detail it changed, and the take says so.
- **Takes.** Write 1–4 prompts at once. Each take deliberately goes a different way (angle, lighting, setting, moment).
- **⏳ Queue.** No waiting for one to finish: while a prompt is cooking, the main button turns into **＋ Line up another** (what's cooking shows just above it) and, like `Ctrl+Enter`, lines up the next one, as many as you like. Each keeps the setup it was queued with, the Brain and the pictures included, and its renders go on in ComfyUI while the next prompt is written.
- **🧪 Ready-made tests.** Three tests come with the app, on the **Batches** page: every Brain writes the same idea, or your idea goes to every image (or video) model, or to the models and workflows you tick, in your exact words or written by the Brains you choose: a new prompt for each model, or one prompt for all of them. Everything else stays the same (workflow, settings, seed), so what you compare is the Brain or the model ([more](#ready-made-tests)).
- **Refine.** Tell a take what to change ("golden hour", "add a dog", "shorter") or tap a quick chip, or type it once in **🔁 All takes** to change every take the same way. Every version is kept and you can page through them, and hand edits are saved as versions too.
- **Live output.** Text streams in as it's written.
  - Word count against the model's ideal length (✓ when it's on target).
  - Timing for each take, plus a status while the model loads or thinks.
  - Progress shown in the browser tab title.
- **✦ Assistant with 🗂 jobs.** A creative partner that sees your renders and runs the whole app, anything you can click, and takes long jobs that run on their own, judge as they go and leave a log to review (*"8 stills of her in a noir café, same seed; animate the best in MiniMax at 20, 17, 13 and 10 steps. I'll be back in a couple of hours."*). For a task of a few steps it writes a plan first and ticks it off on screen; when a chat gets long, its earlier steps fold into a short note, so the Brain doesn't run out of room.
- **Saved prompts.** Every prompt is saved automatically and grouped by day. You can search it, filter by model, bookmark favorites, and reopen any entry to keep refining.
- **Delete takes the whole card.** Deleting a card removes its prompts, picture, motion video, spoken line and renders, in Prompt Maker and in ComfyUI, with a few seconds to undo. See [Saved prompts](#saved-prompts).
- **🎨 Render with ComfyUI (optional).** Attach as many ComfyUI workflows as you like to each model, then hit **▶ Render** on any take:
  - Pick any workflow you've saved in ComfyUI. Prompt Maker reads it directly, with no "Export (API)" step, and works out where the prompt, image, size, duration and seed go.
  - **🎁 Every model comes with a workflow**, already attached: pick a model and **▶ Render** is there. A model file you don't have yet is one **⬇ Download** away, and the files of a model you stopped using are one **🗑 Delete** away ([Making room](#making-room-deleting-model-files)). Prefer your own? Add it and it's the one used; the one that came with the app stays in the list until you delete it.
  - Watch live progress (and previews) right on the take.
  - **🎞 Your renders**, on its own tab beside the takes, holds every render you've made, newest first, with filters and a caption under each (the idea's first words, the model and the Brain), so nothing gets lost below a long prompt. Drag the cards into your own order, pick several (Ctrl-click or drag a box) to download or delete them in one go, and make the box as tall as you like, or full screen.
  - Rate renders from **💀 Total shit** to **💎 REALLY Excellent**, with one to three stars in between.
  - **⇆ Compare** two renders side by side and **Pin on the left** until the best is left.
  - **Hide from Create** tidies your workspace; the artwork stays in Library and Saved prompts. **Delete** waits 8 seconds with **↶ Undo**, then keeps it in [Recently deleted](#recently-deleted) for 30 days.
  - Browse every result in the **Library**: the same grid as 🎞 Your renders, as tall as the window, in the same order you dragged them into. View any of them in a full-screen lightbox.
  - Chain models: turn a still into the input image for a video model with one click.
- **🧠 Brain profiles.** **Brains** shows every LM Studio model: how it thinks, how fast it is here, and how its prompts did for each of your models. The Brain menu suggests the best ones for the model you're on, shows each Brain's size with a dot that says whether it fits your graphics card (green: all of it, so it writes fast; yellow: a tight fit, part of it runs beside the card and it writes slower; red: too big, very slow or it won't load; hover for the words. NVIDIA cards, or any card once ComfyUI runs), and a one-click **Quick check** tests a new model in about 20 seconds.
- **Your prompt sets.** In **Settings → Instructions**, create named sets with your own example prompts. Separate examples with blank lines and save. Select any combination in **Create → Prompt options** (the same list is in **Fine-tune → Writing**); while the Brain writes, the take says "Writing with your … examples", so you know they went along. They go ahead of the model's own examples, so a Brain short on room leaves the model's out before yours; selections are remembered and work with every model.
- **Model playbooks you own.** Add a new model, edit its instructions, or paste a model's official docs and let your Brain draft the playbook. Import and export models as `.json`.
- **❓ Help inside the app.** **Help**, at the bottom of the sidebar, is this whole guide in the app: a first page with the questions people come with, every topic in a list, a search that finds any word and marks it on the page, the pictures (click one to see it large), and **What's new** in each version. It is on your computer, so it works offline, and links between topics stay inside it. Can't find it? **✦ Ask the assistant** is on the first page. [See it](screenshots/help.png).
- **Zero install fuss.** Plain Node.js with no dependencies: no `npm install`, no build step.
- **No terminal after the first start.** On Linux and Windows a launcher puts Prompt Maker in your app menu and on your desktop, and starts it with your computer. **Settings → Services** starts and stops LM Studio, ComfyUI and Prompt Maker itself, adds or removes the desktop shortcut, and sets up what isn't on the computer yet: **⬇ Set up LM Studio** (with a Brain that can see), **⬇ Set up ComfyUI**, and **⬇ Model files** for the big files each model needs.
- **Runs on your computer.** Your work stays on your machine unless you add a Cloud Brain or connect ElevenLabs (see [Offline](#offline)).

## How it works

```
 You (browser) ──▶ Prompt Maker (localhost:5317) ──▶ LM Studio (localhost:1234)
                    • the target model's playbook      • your Brain (a local AI model)
                    • your theme / image / settings    • writes the prompt, streamed back
                                   │
                                   └──(optional)──▶ ComfyUI (localhost:8188)
                                                     • your workflow, with the prompt dropped in
                                                     • renders the image/video on your GPU
```

Prompt Maker builds a request out of three parts and sends it to LM Studio: its shared master rules (with a camera-and-light guide to how a cinematographer picks the shot and the light), the target model's playbook and example prompts, and your theme, image and settings. The Brain's reply streams back into the page as your prompt. When you render, Prompt Maker makes a copy of the workflow you picked, puts the prompt (plus image, size, duration and a fresh seed) into it, and queues it on your ComfyUI. The result is saved alongside the take.

## Requirements

| What | Details |
|---|---|
| **Node.js 20.11+** | [nodejs.org](https://nodejs.org). Check with `node --version`. |
| **LM Studio** | [lmstudio.ai](https://lmstudio.ai), free for macOS (Apple Silicon), Windows and Linux. On Linux and Windows, Prompt Maker sets it up for you (see [Setting up LM Studio](#setting-up-lm-studio-and-a-brain-that-can-see)); on Windows the first start does. |
| **A Brain** (a local AI model) | Any chat model works. Use a **vision** model (tagged "Vision" in LM Studio) if you want to use images. See [Choosing a Brain](#choosing-a-brain). The LM Studio set-up fetches Qwen3-VL, which can see. |
| **Hardware** | Enough memory to run that model. A small 4–8B vision model needs roughly 4–8 GB of GPU VRAM or Mac unified memory. CPU-only works, just slowly. |
| **A modern browser** | Chrome/Edge 111+, Firefox 121+, Safari 16.2+ |
| **ComfyUI** *(optional)* | Only for rendering. Any recent [ComfyUI](https://github.com/comfyanonymous/ComfyUI) running locally (default port `8188`); on Linux, **Settings → Services → ⬇ Set up ComfyUI** installs it for you, and on Windows the first start does (see [Rendering](#rendering-with-comfyui-optional)); **⬇ Model files** then gets the model files. Node 22+ gives live progress; older Node versions poll instead. |

## Installation

**Linux, one click:** from the [download page](https://github.com/VincentAZ/prompt-maker/releases/latest), take `prompt-maker_<version>_amd64.deb` for Ubuntu, Mint, Pop!_OS and Debian, or `prompt-maker-<version>.x86_64.rpm` for Fedora, Nobara and openSUSE, and double-click it (or `sudo apt install ./prompt-maker_*.deb`, `sudo dnf install ./prompt-maker-*.rpm`, on openSUSE `sudo zypper install --allow-unsigned-rpm ./prompt-maker-*.rpm`). It brings its own Node.js, puts **Prompt Maker** in your app menu and on your desktop, and the first start sets up the rest and asks how private you want it. LM Studio, a Brain that can see and ComfyUI come next, each in one click from **Settings → Services** (or from the banner and from Create, which say when one is missing), and **⬇ Model files** gets the files each model needs; steps 1 to 4 below are for every other system. To build the packages yourself: `packaging/linux/build.sh` (it fetches Node 22 and writes `dist/`; the .rpm needs `rpmbuild`).

**Windows, one installer:** download `prompt-maker-<version>-setup.exe` from the same [download page](https://github.com/VincentAZ/prompt-maker/releases/latest) and run it. It installs for your user alone (no administrator password; under `%LOCALAPPDATA%\Programs\Prompt Maker`), brings its own Node.js, puts **Prompt Maker** in your Start menu and on your desktop, starts it with your computer and sets up the link the page's Start button uses; tick **Open Prompt Maker** at the end and it opens as its own window. Windows may say it doesn't recognise the installer (it isn't signed): **More info → Run anyway**. **The first start then gets everything else** from one screen, with nothing to type or pick: ComfyUI in its own folder with its own Python and the PyTorch for your graphics card, LM Studio through its own installer (quietly, for your user), and a Brain that can see (Qwen3-VL, about 6 GB) through LM Studio's own downloader; each part has a bar, and nothing behind the screen can be used until it's done (a few gigabytes, so some minutes). A set-up that stops (no internet, the laptop closed) carries on from where it was with **↻ Try again**. See [The first start on Windows](#the-first-start-on-windows-everything-in-one-go). Prompt Maker runs in the background with no window of its own: close the app window when you're done and it keeps running; **■ Stop** on the Prompt Maker row in **Settings → Services** stops it. Steps 1 to 4 below are for every other system. To build the installer yourself, on Windows: `packaging\windows\build.ps1` (needs Inno Setup 6, `winget install JRSoftware.InnoSetup`; it fetches Node 22 and writes `dist\`), and `packaging\windows\check.ps1` tries the result in a throwaway folder, update included (it skips the first-start set-up).

**Updating it:** **Settings → Data & updates → ⬆ Updates → Check for a newer version**, then **⬆ Update** and **↻ Restart**: no terminal, for the packages, the Windows installer (which restarts by itself) and a git copy; a folder you downloaded as a .zip you replace yourself (see [Settings](#settings)). A download that arrived damaged is not installed. A window that was open during an update says that the new version is in, with **↻ Reload**; until then it shows the old one.

**Removing it:** on Linux, remove it in your software app, or with `sudo apt remove prompt-maker` (`sudo dnf remove` on Fedora, `sudo zypper remove` on openSUSE). On Windows, **Settings → Apps → Prompt Maker → Uninstall**: it stops Prompt Maker and takes the Start menu, desktop, start-with-your-computer and Start-link entries out with it. Your pictures, videos, playbooks and settings stay in your data folder, and ComfyUI and LM Studio stay too. Prompt Maker's start-with-your-computer entry stays in your home folder on Linux, but it does nothing once the app is gone, and installing again brings it back as it was. To remove that and the desktop shortcut too, run `prompt-maker --uninstall` first. If you then run Prompt Maker from another folder, it notices that the start-up entry points at the removed copy and moves it to itself; **Settings → Services** also says when that entry opens another copy, with a **Use this copy** button.

### 1. Install Node.js

- **macOS / Windows:** download the LTS installer from [nodejs.org](https://nodejs.org).
- **Linux:** use your package manager, or [nvm](https://github.com/nvm-sh/nvm): `nvm install --lts`.

### 2. Install LM Studio and get a model

**On Linux and Windows, Prompt Maker can do this step for you:** when LM Studio isn't on the computer, the banner at the top, **Settings → Services** and the **Brains** page offer **⬇ Set up LM Studio**, which installs it, starts its server and fetches a Brain that can see (see [Setting up LM Studio](#setting-up-lm-studio-and-a-brain-that-can-see)). By hand:

1. Install [LM Studio](https://lmstudio.ai) and open it once. This also installs its `lms` command-line tool.
2. Go to the **Discover** tab (🔍) and download a vision model, for example **Qwen3-VL 8B**.
3. Turn on the local server. Any of these works:
   - In LM Studio: **Developer** tab → **Start server** (it runs on port `1234`).
   - In a terminal: `lms server start`
   - Or skip this step: Prompt Maker shows a **▶ Start it** button when the server is off.

> **Tip:** LM Studio loads a model automatically the first time it's used, so you don't have to load one by hand. The first prompt just takes a few extra seconds.

### 3. Get Prompt Maker

```bash
git clone https://github.com/VincentAZ/prompt-maker.git
cd prompt-maker
```

No git? Click **Code → Download ZIP** on GitHub and unzip it.

There's nothing to install. Prompt Maker has no dependencies.

### 4. Start it

```bash
npm start
```

Then open **http://127.0.0.1:5317** in your browser.

On **Linux** you can use the launcher instead. It starts LM Studio's server if needed, starts the app and opens your browser, and if the app is already running it just opens it:

```bash
./start.sh
```

To stop Prompt Maker, press `Ctrl+C` in the terminal.

**On Linux, the first start sets everything up for you,** so you never need the terminal again:

- **Prompt Maker in your app menu and on your desktop.** Open either launcher like any other app. It comes with its own icon (the green star), which the app menu, desktop, dock, window switcher and share-screen dialog all show for the Prompt Maker window. **Settings → Services** can add or remove the desktop shortcut later.
- **It starts with your computer** and keeps running in the background. It turns on LM Studio's server too, and comes back on its own if it ever stops. Switch this off or on in **Settings → Services**.
- **A Start button that works even when Prompt Maker is off.** If the page ever says *Prompt Maker's server isn't running*, click **▶ Start Prompt Maker**. The first time, your browser asks to open Prompt Maker: allow it (tick *Always allow*). The page keeps a copy of itself, so it opens even while the server is off.

**Start and stop everything from Settings → Services,** with no terminal:

| Row | What you can do |
|---|---|
| **Prompt Maker** | ■ Stop it. The page shows it stopped right away (the rows say *Stopped*) and offers ▶ Start Prompt Maker |
| **LM Studio** | ▶ Start its server, or ■ Stop it, which first unloads every model to free the GPU. Not on this computer yet? **⬇ Set up LM Studio** installs it, with a Brain that can see (see [Setting up LM Studio](#setting-up-lm-studio-and-a-brain-that-can-see)) |
| **ComfyUI** | ▶ Start it, or ■ Stop it. It starts from its folder, the way Prompt Maker last saw you run it, or with live previews on (`--preview-method auto`); change the folder or the options under **ComfyUI** in Settings. Tick *Start ComfyUI along with it* to have it come up with Prompt Maker. The row says which version runs; on a ComfyUI Prompt Maker set up, **⬆ Update** brings it to the newest one (see [Keeping ComfyUI up to date](#keeping-comfyui-up-to-date)). Not on this computer yet? **⬇ Set up ComfyUI** installs it (see [Setting up ComfyUI](#setting-up-comfyui-one-click)). **⬇ Model files** lists the big files each model needs and gets the ones that aren't here (see [Getting the model files](#getting-the-model-files--model-files)) |
| **Second graphics card** | Shown only when a link to a second computer's graphics card is set up on this computer. ▶ Connect it, or ■ Disconnect it. **Cable connected** means the direct network cable is live. **Connected** names the card when the other computer answers. **Ready to render** means GPU Routing can see it. Leave Services open to watch it reconnect. *Connect the second graphics card along with it* brings the link up at startup by default. Untick it to connect by hand. Without the link, every render uses this computer's card |
| **Video tools (ffmpeg)** | Says whether ffmpeg is on this computer (its own copy in the data folder, or the system's). Not there? **⬇ Set up ffmpeg** fetches a ready-made build (see [Setting up ffmpeg](#setting-up-ffmpeg-video-tools)) |

**■ Stop everything (frees the GPU)** stops ComfyUI, unloads LM Studio's models and turns its server off, then stops Prompt Maker. On Create, *ComfyUI offline* has a **▶ Start it** link too.

If the app folder moves or is removed, the start-up entry does nothing instead of failing at every login, and the next start from the new place moves it there. To undo all of it, run `./start.sh --uninstall`; `./start.sh --install` sets it up again. Logs: `journalctl --user -u prompt-maker -f`; ComfyUI's own output, when Prompt Maker starts it, goes to `comfyui.log` in your data folder, not the system journal. The launcher opens Prompt Maker as its own app window with its own browser profile in the data folder (Brave, Chromium, Chrome or Edge, whichever is there; the default browser otherwise). `PM_BROWSER=/path/to/browser` picks the browser, `PM_BROWSER=default` keeps the old way. On GNOME (Ubuntu's desktop) the window opens through XWayland, because GNOME never gives a native Wayland window the desktop's title bar: this way GNOME draws it, with its normal height and full-sized window buttons. There the graphics card's video decoder crashes the browser's graphics process (and after three crashes the browser draws the whole window without the graphics card, so videos skip), so videos are decoded on the processor instead, smooth up to 2K. `PM_WAYLAND=1` opens a native Wayland window instead, with the browser's own thin title bar. macOS gets the same setup with its own launcher (coming).

On **Windows**, the installer does all of this as it installs (see [Installation](#installation)); with a git copy, double-click **`start.bat`** in the app folder. It starts LM Studio's server if needed, starts Prompt Maker in the background (no window of its own) and opens it as its own app window with its own browser profile in the data folder, as on Linux (Brave, Chrome, Chromium or Edge, whichever is there, so always a window; `PM_BROWSER` as above). The first start also puts **Prompt Maker** in your Start menu and on your desktop, and makes it start with your computer; **Settings → Services** controls both start-up and the desktop shortcut, and `start.bat --uninstall` removes them. Closing the window leaves Prompt Maker running; **■ Stop** in Settings → Services stops it. To see what the server prints, run `node server.js` in the app folder instead. Tried on one Windows 11 PC so far: if something doesn't work, please report it.

## Quick start

1. **Pick a brain.** Use the **Brain** menu at the top right: those marked **👁 Sees pictures** can look at the picture you add, **🙈 Words only** can't, and "loaded" means it's ready right now.
2. **Choose what to make**, for example **Make a picture**. The task picks a suitable model; **Target model** lets you choose another.
3. **Describe the shot.** Type a theme, or hit **🎲 Surprise me**. With a picture in your inputs, Surprise me has the Brain look at it first, and at the look you picked, and suggests an idea that fits them: what happens from that first frame when you animate it, a new scene for the person you keep, an idea that grows out of a reference. Words you typed (*playful woman*) stay in and the idea is built around them; each click gives a different one. While it looks, the button turns into **■ Stop** and the step's title line says *Looking at your picture…*; a click on Stop stops it. It needs a Brain marked **👁 Sees pictures**; without a picture, or with a text-only Brain, the idea comes from a list as before (what happens, when you animate). **✕ Clear** empties the box in one click (**↶ Undo** brings it back, after a surprise too).
4. Click **Write prompt**, or turn off **Review prompt first** to **Make image** or **Make video** with your configured workflow. `Ctrl+Enter` runs the same action. Existing auto-render preferences are preserved.
5. **Copy** the prompt, or tweak it: type *"make it night time"* in the box under the take and press Enter.

## Using Prompt Maker

The sidebar has Workspace (**Create**, **Library**, **Sketch**, **Pose**, **3D scene**, **Finish a picture**, **Story**, **Video editor**, **Saved prompts**), Your studio (**People**, **Models & workflows**, **Brains**, **Voices & sound**), Automation (**Chains**, **Batches**, **Jobs**), and **Settings**. On a phone, open the navigation button in the top bar. Existing `#gallery`, `#history`, and `#models/brains` links still work.

### Create

<img src="screenshots/create.png" alt="Create starts with your creative task and idea; model details stay folded and artwork has its own stage" width="900">

| Step | What it does |
|---|---|
| **Make** | Choose a creative task. Its recommended model appears in **Model**; that menu lists the models for the task you picked, to change it. The app remembers your preference, and the **Model** fold stays open or folded the way you last left it. **Animate a picture** and **Make a video** are different models: the first starts from your picture (LTX 2.3, MiniMax H3, MiniMax H3 360 Orbit), the second from your words alone (**LTX 2.3: video from words**, **MiniMax H3: video from words**). **Fine-tune → Rendering → About this model** starts folded and offers the practical guide and example ideas when you want them. |
| **Your idea** | Your theme: short or long, casual is fine. Optional if you add an image. **Fine-tune → Look** sets how the camera and light feel: one of 55 grouped from G to X, **No look**, or **your own** (see below). Have the exact prompt already? **Prompt options → Use my own prompt, word for word** sends it as it is, with no Brain (the Look steps aside). Under it, select any of your named prompt sets to guide the Brain. |
| **Add an image** | Drag a picture onto the box (it lights up), or anywhere else on Create; or paste (`Ctrl+V`), or browse. Dragging over the step while it's folded opens it. It can be a file from a folder or a picture dragged from another Prompt Maker window. A picture on a website can't be dragged in, because Prompt Maker doesn't go online for it: right-click it, choose **Copy image** and paste. A picture that keeps how it was made shows **📜 Recipe inside** (see [Make it again from a picture or video](#make-it-again-from-a-picture-or-video)). **More than one picture:** when the workflow picked in Fine-tune → Rendering takes several (a person and a place, pictures to combine), Add an image grows a slot per picture under the first, each named by the workflow (**Person**, **Another picture**…) and marked *needed* or *optional*: ＋ Add, Library, Replace, Remove, or drop a picture straight onto the slot. A workflow can take as many pictures as its model does (MiniMax H3 Image Edit: 16; MiniMax H3 Reference: 9; Qwen Image Edit: 3): the slots you filled or need show, plus one empty slot for the next, which says how many the workflow takes in all. Pick or drop several pictures at once on that slot and they fill it and the ones after it. Removing a picture moves the ones after it up, so they stay numbered in order. A workflow that came with Prompt Maker and now takes more pictures than the copy you have updates itself the next time it loads, keeping your settings and LoRAs. The Brain sees every picture and is told which is which; the render uploads them all, and an optional slot left empty is simply left out of the workflow. On a model that works from words alone (the **video from words** ones) this step is greyed out and says **No image**: nothing can be dropped, and a picture you already added is set aside, not sent, until you pick a model that takes one. Otherwise:  Click the image to see it full screen (click again for actual size). Picking from your Library? Each picture shows its stars, so a good one is easy to spot; drag the 🔍 slider for bigger thumbnails, or hit a tile's 🔍 to look closer. Then choose how to use it (below). On a character-animation model (Wan Animate 2) this step is **Character & motion**: the image is your character, and a **🕺 motion video** goes under it (see [Character animation](#character-animation-wan-animate-2)). |
| **Output choices** | Click **Shape** and every shape the model offers opens as a tile drawn in that shape, with the same picture cropped to each one, so you see what a shape keeps and what it leaves out: your own picture when you added one, else a sample scene. Each tile also says the size that shape gets. Click a tile to pick it (or use the arrow keys and Enter; Escape closes). Then pick the size, video duration and number of takes. **Duration** is a number of seconds, 1 to 300. Each video model is made for clips up to a certain length (LTX 2.3: 20 seconds; MiniMax H3: 15), and past it a line under the box says what to expect (the clip can repeat itself, drift from your idea, take much longer or run out of memory) with a button back to the model's longest. **Size** lists sizes in the picked shape, from Small (about half a megapixel) through Medium, Large and Extra large to Huge (about four), with HD, Full HD, 2K and 4K by name; it starts on the model's usual size and follows the shape. For MOSS Image, Dirty-Moss, Nemotron Image, MiniMax H3 Image and its Edit model, **★ Recommended** is the first size, under its own heading (*OpenMOSS recommends*), and it is the only size word that means "use this one". The app chooses a preset in the maker’s range close to the model’s usual pixel count for your shape. For a square on Dirty-Moss, that’s **1280×1280**. Changing Shape while using the recommendation selects the new shape’s recommendation. You can also pick another size and keep it across restarts. The **★ Use recommended** button under those controls shows the dimensions you can switch back to in one click. A warning explains when a size is outside the maker’s range. For MiniMax H3 Image’s bundled workflow, smaller exports show a note explaining that the workflow draws the image larger and shrinks it. **✎ Type your own size…** at the bottom takes any width × height; **✓ Use** keeps it in that model's Size menu (the last twelve, in your data folder, so after a reboot and in any browser too). Pick it and **✕ Forget** takes it out. Your choices (shape, size, duration, and in Fine-tune → Writing prompt length and how imaginative) are kept per model in the data folder too, so the app window, a browser tab and every restart open on what you picked last. |
| **Fine-tune** | A wider dialog keeps detailed choices out of the setup column. **Rendering** holds workflow, sampler, seed, LoRAs, auto-render, renders per take and batches. **Look** sets camera and light. **Writing** sets prompt length and creativity, with a link to Chains. Changes are kept as you make them; **Done** or Escape returns to your creation. |

<img src="screenshots/shape-menu.png" alt="The Shape tiles on Create: eight shapes, each drawn in its shape with the same sample picture cropped to it and the size it gets" width="900">

**Use your webcam.** Choose **Camera** beside **Add an image**, in the **Library**, or in the **Video editor**. Allow camera access when your browser asks. If you have more than one camera, pick the one you want above the preview.

1. Choose **Photo → Take photo**, or **Video → Record video**. For sound, tick **Record sound** before you start. The microphone starts off.
2. Press **Stop recording** when you’re done. The camera turns off for review. Check the shot, play the clip, or choose **Retake**. Leaving the tab also stops the camera.
3. **Download** keeps a file on your computer. **Save to Library** makes a card you can use again. Closing the preview without keeping the shot discards it.

On Create, **Use photo** fills the image input. Extra picture slots have their own **Camera** button. **Use as motion video** lets a character copy your moves and tells you if Create will switch models. Using a shot directly leaves it out of the Library. Your preview stays in the browser until you decide to use or save it.

<img src="screenshots/camera.png" alt="The webcam preview in Video mode with Record sound switched off" width="900">

**The results have three tabs**, beside the form: **Your renders** (every picture and video, in one grid that fills the rest of the window), **Prompt takes** (what the Brain wrote, with its buttons), and **Pipeline** (your chain’s steps and continuation controls). The tabs stay in place while the results below them scroll. One shows at a time, so switching between them keeps the workspace steady. Before you write anything, the takes tab explains the next step and offers ideas to try. Pressing the main button (or opening a saved prompt) shows the takes. A render landing never switches the tab by itself: the Your renders tab gets a dot instead, and you look when you're ready. On a wide window the renders grid fills the stage; on a narrow one the box has a bottom edge to drag. **Drag the divider** between the form and the results to give either side more room (double-click it to reset; arrow keys work on it too). In the render viewer, drag the prompt box's lower-left corner to change its width and height. Both sizes are remembered in your browser.

**Review prompt first** beside the main action remembers your choice per model. The button states the outcome and total count, such as **Make 8 images** for four variations rendered twice. Progress shows **Writing prompt → Making image/video → Ready**. On narrow screens, including a laptop with Ask open, **Create / Results** switches directly between the form and current work. **Your renders**, **Prompt takes**, and **Pipeline** are separate result tabs. Queue status and errors stay visible across them. **Pipeline** shows the steps and choices for a chain and opens when the chain needs your next pick.

**＋ New session** beside the page heading clears the theme, image and takes but keeps your model and dials. **↶ Undo** brings it all back, and everything stays in Saved prompts.

**⏳ Queue: line up as many as you like.** While a prompt is cooking (or a batch is rendering), the main button turns into **＋ Line up another**, with what's cooking (**✦ Writing prompt…**, a batch's progress) on the line above it and how many are waiting under it; it (or `Ctrl+Enter`) puts the form, as it is right then, in line, the way ComfyUI queues renders:

- **What you see when you click is what runs.** Each one in line keeps its model, theme, every picture you added and its role, dials, takes, batch, render setup (workflow, auto-render, LoRAs and sampler settings) and the **Brain** picked in the top bar at that moment. Change the form afterwards to set up the next one; it won't touch those already waiting. So you can pick a Brain and line one up, pick another Brain and another picture and line the next one up, as fast as you can click: each is written by its own Brain from its own pictures (LM Studio swaps Brains as their turns come), and **Up next** names the Brain on each. A picture you dropped a moment before clicking, or one still uploading, goes with that click too. On **Automatic**, the Brain is the one that stood for it when you clicked. The **prompt sets** you had ticked, the **Thinking** level and the other writing settings stay as they were at the click too. If a Brain can't be loaded when its turn comes, the run stops and says so; another Brain never writes it instead. (Only the seed is the one in use when its turn comes.)
- **They run in order**, each its own run and Saved prompts entry. A take's renders go on in ComfyUI while the next prompt is written; a batch finishes its renders before the next starts.
- **Up next**, at the top of the results, lists them: **✕** takes one out (with **↶ Undo**), **Clear** empties the line. Clicking twice on the same form within a second queues it once.
- **■ Stop** (or `Esc`) stops only the one running; the rest carry on. If one fails (LM Studio or ComfyUI went away, say), the line goes **⏸ on hold** so the rest don't fail the same way: fix it, then **▶ Carry on**.
- A chain (Fine-tune → Rendering, Then…) can't wait in line, since it may stop to ask you to pick. The line lives in the page: reloading it lets go of what's waiting (the page asks first).

**✍️ Your own prompt, word for word.** Off by default. When you already know exactly what to send, switch on **✍️ Use my own prompt, word for word**, under the box in Your idea. Then no Brain is involved at all:

- **Your idea Your prompt** is the prompt. What you type or paste goes to the model letter for letter: weights like `(red kite:1.3)`, odd spellings, all of it. It must not be empty.
- **Add an image Your image** goes into the workflow as it is: there's no Reference / Recreate / Animate to pick, since those tell the Brain what to write.
- **What would you like to make? Your model** and **Fine-tune → Rendering your workflow** are the ones that render it. Aspect, resolution and duration in Make it yours still set the size; prompt length and how imaginative step aside, and **Takes** becomes **Renders**: how many times your prompt is rendered (×1–4), each with its own seed.
- The main button becomes **Make image** or **Make video** and renders right away (auto-render isn't needed). No workflow for that model yet? It becomes **Keep my prompt**: the take is saved, ready to copy or render later.
- The take says *✍️ your own prompt, word for word*, and Saved prompts marks it the same way. Reopening one from Saved prompts switches the mode back on; reopening a Brain's prompt switches it off. You can still click **Refine** on the take if you do want the Brain's help with it (that refine isn't checked against your idea, which here is the old prompt: it would only put the old words back). Note that **Make image** always sends the text in Your prompt: a refined take is rendered with its own **▶ Render**.
- A batch renders your one prompt as many times as it says. A chain (Fine-tune → Rendering, Then…) is written by the Brain, so it's hidden while the switch is on, and waits for you, untouched, until you switch it off.
- LM Studio doesn't need to be running.

**Image modes**

| Mode | Use it when… | What the prompt does |
|---|---|---|
| 🎯 **Reference** | You like the image's vibe | Carries its subject, palette, lighting and mood into *your* theme. |
| 🪞 **Recreate** | You want *that* image | Describes it faithfully so the target model can reproduce it. Your theme becomes changes. |
| 🎬 **Animate** | Image-to-video (video models only) | Treats the image as the first frame and describes the motion, camera and sound from there. |
| 🧍 **Character** / **New scene** | Character animation (Wan Animate 2), or a person in a new picture (Krea 2 Character, where it's called **New scene**, next to **Recreate**) | The generator gets the image as the character to animate. The prompt describes how it looks exactly as it is, and where it is. It's the only way those models use an image, so there's nothing to pick. |

**🎥 Look** (under the theme) is how the camera and the light feel: how close, from which angle, what kind of light. **✨ Brain picks** (the default) lets the Brain choose them for your theme's mood. Or pick one of the 55, and every take is built on it. They are grouped the way films are rated, from **G** (fine for everyone) to **X** (explicit, for adults), so you find the kind you want quickly. A look only sets the camera and the light: what is in the picture is still up to your idea.

**Fold the groups you don't use.** Click a group's heading (**▾ G Everyday**) to fold it to one line, and again to unfold it; Prompt Maker remembers which are folded. A folded group still names the look you picked when it is inside.

**The X group is hidden until you ask for it.** Tick **Show adult looks** under the looks to add it; untick it and it is gone again (a picked adult look goes back to **✨ Brain picks**). It is off when you first install Prompt Maker, and the ✦ assistant only offers those looks while it is on.

**G · Everyday** (fine for everyone)

| Look | What you get |
|---|---|
| 🪟 **Natural** | Like a real photo: eye level, soft window light, the background softly blurred. |
| 🌞 **Cheerful** | Bright and happy: even daylight, clean strong colors. |
| 🧸 **Playful** | Fun and bouncy: seen from a child's height, bold colors, a lively camera. |
| ☕ **Cozy** | Warm and snug: close, lamp or firelight, amber tones. |
| 🌅 **Golden hour** | Just before sunset: the low sun behind the subject, warm glow, long shadows. |
| 🌸 **Fresh** | Light and airy: very bright, pastel colors, white surroundings. |
| 🕊️ **Peaceful** | Calm and still: a wide balanced frame, soft even light. |
| 🎞️ **Nostalgic** | Like an old photo: faded colors, soft grain, a warm tint. |
| ☁️ **Dreamy** | Soft and glowing: hazy focus, warm light from behind, pastel colors. |
| 🪄 **Magical** | A fairy tale: glowing light from behind, sparkles in the air, storybook colors. |
| 🏔️ **Epic** | Huge and grand: very wide, everything sharp, hazy light from behind. |
| 💎 **Luxury** | Polished ad: studio light, gleaming highlights, perfect composition. |
| 🛍️ **Clean studio** | A plain backdrop and soft even light, no shadows: good for products. |
| 📰 **Documentary** | Real life, watched from a distance: natural light, nobody posing. |
| 🤳 **Selfie** | A phone held at arm's length: looking into the lens, soft light on the face. |

**PG · Story** (drama and film styles)

| Look | What you get |
|---|---|
| 🕯️ **Intimate** | Close and quiet: a tight shot, the background melting away, soft light from the side. |
| 💘 **Romantic** | Warm and tender: soft light from behind, candles or string lights blurred. |
| ⚡ **Powerful** | Larger than life: the camera looks up, strong light from behind outlines the subject. |
| 🌫️ **Lonely** | Small in a big world: wide shot, lots of empty space, cool dim light. |
| 🌧️ **Melancholy** | Sad and gray: rainy window light, washed-out blues. |
| 🔮 **Mysterious** | What is out there? Fog, silhouettes, faces half in shadow. |
| 🫣 **Suspense** | Something's wrong: a tilted frame, half hidden, deep shadows. |
| 🕵️ **Noir** | Old detective film: black and white, hard light, blind-stripe shadows, smoke. |
| 🎬 **Blockbuster** | A big cinema film: widescreen, teal and orange, streaks of light. |
| 💥 **Action** | Fast and close: a tilted low angle, sharp frozen motion, a racing camera. |
| 🚀 **Sci-fi** | The future: cool clean light, mirror-like surfaces, a centered frame. |
| 🌃 **Neon** | A city at night: pink and blue signs, wet streets, reflections. |
| 🤠 **Western** | Dusty and sunbaked: a huge landscape, harsh sun, a close-up on the eyes. |
| 📼 **Retro tape** | An 80s home video: soft picture, bleeding colors, a camcorder zoom. |
| 🎤 **Stage** | A concert: spotlights through haze, colored light, a dark crowd. |
| 👗 **Fashion** | A magazine shoot: head to toe, bold light, a strong pose. |
| 📸 **Paparazzi** | A candid caught by a harsh flash: unposed, hard shadows, a dark background. |

**PG-13 · Bold** (edgy and glamorous)

| Look | What you get |
|---|---|
| 💄 **Glamour** | Movie-star beauty: glowing skin, a shine on the hair, a dark background. |
| 😏 **Flirty** | Playful and warm: close, sunlit, a glance over the shoulder. |
| 😈 **Rebel** | Rough and loud: hard flash, a tilted frame, heavy grain. |
| 🖤 **Moody** | Dark and quiet, in color: one soft light, most of the picture in shadow. |
| 📷 **Gritty** | Raw and real: handheld, only the light that's there, every detail and flaw. |
| 🏖️ **Beach** | Sun and sea: bright sunlight, sparkling water, sunlit skin. |
| 💪 **Fitness** | Strength: hard light from the side shows every muscle, a dark gym. |
| 😰 **Claustrophobic** | Trapped and sweating: very tight shots, hard light from above, a shaky camera. |
| 👻 **Horror** | Dread: dark, centered, flickering light, light from below. |

**R · Mature** (sensual, for adults)

| Look | What you get |
|---|---|
| 🌹 **Sensual** | Slow and close: skin and small details, low warm light. |
| 🛏️ **Boudoir** | A bedroom portrait: soft window light through thin curtains. |
| 🗿 **Art nude** | The body as sculpture: black and white, one soft light, shape and shadow. |
| 💋 **Pin-up** | A retro poster: bright studio light, candy colors, a playful pose. |
| 📖 **Centerfold** | A glossy magazine spread: head to toe, lying down, polished skin. |
| 🍸 **After dark** | Late at night: red and amber lamps, silhouettes, smoke, mirrors. |
| 🥵 **Steamy** | Steam and wet skin: hazy light from behind, a tight frame. |

**X · Adult** (explicit, for adults; shown once **Show adult looks** is ticked)

| Look | What you get |
|---|---|
| 🔞 **Erotic** | Close on the body: low warm light, nothing softened or hidden. |
| 👁️ **POV** | Through your own eyes: up close, looking straight at you. |
| 📹 **Homemade** | A phone in a bedroom: lamp light, imperfect framing. |
| 🎥 **Adult studio** | An adult film set: bright even light so everything shows. |
| 🔍 **Up close** | As close as it gets: bright flat light, every detail sharp. |
| ⛓️ **Fetish** | One hard spotlight in the dark: red light, a shine on latex and leather. |
| 🚪 **Voyeur** | Watching unseen: through a door gap, a curtain or a mirror. |

And one that is not a look:

| Look | What you get |
|---|---|
| 🚫 **No look** | Nothing of the Brain's own: the camera and light are only what your theme or image says. |

On a video model the look also picks the camera's move (a slow push in for Intimate, handheld for Gritty, a drone reveal for Epic). Anything your theme says about the camera or light still wins. The look is remembered, saved with each prompt (Saved prompts shows it on the card), and the ✦ assistant can set it too.

**Your own look.** Click **＋ Your own look…** at the end of the row, give it a name (and an emoji if you like), say what the camera and light do ("a 35mm lens at eye level, neon signs as the only light, wet reflections") and, for video, what the camera does; **✓ Keep this look** adds it to the row, picked. **✎ Edit this look** and **🗑 Delete this look** under the row work on the picked one (↶ Undo for a few seconds). A take keeps the words of the look it was written with, so refining it works even after the look is edited or deleted; opening such a take from Saved prompts says so and goes back to Brain picks.

**Writing creativity** (in Fine-tune → Writing; the Brain's *temperature*, the number beside the slider) runs from 🎯 *precise* to 🌶️ *wild*. Lower values stick closely to your words, higher values get more inventive. Each model sets its own default.

**Prompt length** (in Fine-tune → Writing; *short / medium / long*) means something different for each model. For example, "medium" is about 70–120 words for Krea and about 160–260 for MiniMax. Every take shows its word count against that target. If the Brain goes past the upper end, Prompt Maker stops it and keeps the last full sentence in range, or the last whole word if there is no sentence break. This also applies to revisions and automatic corrections. A character sheet can add missing traits afterwards. Your own pasted prompts and manual edits stay intact.

**System prompts** guide the Brain. It receives its own instructions together with the selected model’s instructions and writing guide when it writes or revises a take. The image or video workflow receives the resulting prompt. Check the text before rendering if a detail matters.

**Every detail of your idea stays in the prompt.** The Brain is told to keep every fact you typed (who and how many, colors, clothes, objects, place, time, weather, what happens, quoted words) and to add detail only where you said nothing. After each take, one more short Brain call checks it against your idea; if a detail was changed or dropped, it is put back and the take says so under the text: *✓ Checked against your idea* or *✎ Put back: a red dress, two dogs*. Saved prompts shows the same on the card. A refine is checked too, but what you asked to change is never put back, even when the check names it: a detail that shares a word with your instruction ("both hands" and *his right hand*) stays as the refine wrote it. A refine of a ✍️ own-prompt take isn't checked at all: there, your idea *is* the old prompt, and checking against it would undo every change. Switch it off under **Settings → 🧠 How the Brain thinks** if you'd rather save a few seconds per take.

**Keep it tidy:** task, idea and output choices stay visible on Create. Optional image inputs, individual takes, and cards in Settings and Models can fold down to a summary; Prompt Maker remembers those choices. **Fine-tune** opens the detailed controls separately: **Rendering** for workflow, sampler, seed and LoRAs, **Look** for camera and light, **Writing** for prompt length and creativity. Settings groups technical controls by section. On a model's page, instructions, sizes, defaults and lengths start folded.

**Nothing jumps.** On a wide window the steps and your takes sit side by side and each scrolls on its own, so new takes and renders never move the steps. While a take is being written, its buttons are already there, greyed out, and so is the tile for its render when auto-render is on; nothing below moves when the take is done. Fold a step or a take and the header you clicked stays where it is: the space it freed sits at the end until you scroll back up. A render that lands takes the place of its own running tile, on the take and in Your renders alike (×4: four tiles from the start, each filled in as its render comes), so nothing slides over while a run renders. A running job's bar (from the assistant) sits above the takes. The box of a take is held at the height its prompt is expected to need from the first word (from the model's length target), its word count's row is there from the start, and a refine keeps the box at least as tall as it was, so nothing under a take moves while it's written or rewritten.

### Sketch

To arrange people and objects in a space you can view from different sides, try [3D scene](#3d-scene).

Open **Workspace → Sketch** to draw a picture that shows what goes where, or to trace one from a photo. The tools are on the left, the settings of the picked tool above the paper, and **Colour**, **Layers**, **People** and **Paper** on the right.

1. **Draw.** **Pen** (P), **Pencil** (N), **Marker** (M) and **Soft brush** (B) each keep their own **Size** and **Opacity**. **Steady** smooths a shaky hand. A pen tablet's pressure makes the line thicker or thinner. Hold Shift for a straight line. Pick any color in the square, from the row of colors, or from the paper itself with the dropper (I), or hold Alt while drawing.
2. **Rub out, fill and place shapes.** The **Eraser** (E) works on the picked layer: **Rub out** takes away what you brush over, **Whole marks** takes a mark in one touch. **Fill** (F) pours color into an area; a higher **Spread** also fills colors that are nearly the same. **Rectangle** (R), **Oval** (O), **Triangle**, **Line** (L) and **Arrow** (A) can be an **Outline** or **Filled**. With **Text** (T), click where the words should go. To name a shape (*window*, *chair*), select it and choose **Add label**.
3. Under **People**, drag a starting pose or a person from your saved poses onto the paper, or click one to add them. A person is a mark: select them to move, resize (their proportions stay the same), change their colour, choose **Outline** or **Filled**, add a label or delete them. The label appears as a name under their feet. People are drawn one size whatever their pose, so someone sitting is shorter than someone standing. To change a person's pose, select them, choose **Change pose**, then click a pose under **People**: they keep their size and where their feet are.
4. **Work in layers.** **＋ Add** gives you a fresh sheet on top of the others. Pick a layer to draw on it; drag it up or down to change what covers what; click the eye to hide it, the lock to protect it, and set its **Opacity**. **Merge down** joins it with the one below. Marks on a locked or hidden layer can't be changed by accident, and **Clear this sketch** leaves those layers alone. A sketch holds up to 30 layers.
5. **Change what you drew.** Choose **Select** (V) and click a mark, or drag a box around several. Drag to move, pull a dot to resize, or turn with the round handle. **Arrange** has **Send to back** and **Bring to front**, flips, **Group**, and buttons that line marks up or give them equal room. You can recolor what is picked. **Undo** goes back up to 200 steps.
6. **Set the paper.** Under **Paper**, pick its shape and color, and turn on **Grid** and **Snap to it** for tidy lines. Changing the shape stretches the drawing to fit; people keep their proportions. A sketch made from a pose keeps that picture's shape, and a sketch with people in it also offers **Portrait 2:3** and **Landscape 3:2**.
7. **Choose the part you want in the picture.** The bar under the paper zooms from 50 to 1200%: drag the slider, use **−** and **＋** for small steps, or type an exact percentage. Hold Ctrl and turn the mouse wheel (or pinch on a trackpad) to zoom where you point. Choose **Slide** and drag to slide the paper, or hold Space (or the middle mouse button) and drag with any tool. **Fit** shows all of the paper again. Only what you see goes to Create or into the PNG, at full size and sharp. The rest of your sketch is kept, so you can zoom out again, and each sketch remembers its own zoom.
8. Choose **Use on Create** to put the picture in **Add an image**. If your workflow takes several pictures, pick the destination beside the button first. This replaces any picture in that spot. Pick a model that accepts pictures and a Brain that can see. In **Your idea**, tell it what the sketch means, for example *Use the boxes for placement and leave out the words and outlines.*
9. **Download PNG** saves the same picture. Square is 1024 × 1024, portrait is 768 × 1024, landscape is 1024 × 768, tall is 768 × 1344 and wide is 1344 × 768.

**Start from a photo.** Drop a picture on Sketch, paste one, or use the **Picture** tool to take one from this computer or your Library. Then choose:

- **Turn into lines** draws it as pen lines on a layer of its own. They are real marks: rub them out, recolor them, move them. Slide **Less** / **More detail** until it looks right; the slider goes away once you start changing the lines. Tick **keep the picture faintly underneath** to trace or add to it.
- **Keep as a picture** puts the photo itself on a layer, to use as it is or draw over. Pictures can be up to 20 MB (PNG, JPEG or WebP).

One **Undo** takes it all away again. This needs no download and works without ComfyUI.

Prompt Maker saves edits automatically. Under **Your sketches**, click a small picture to reopen it, **Make a copy** to try a different layout, or **New** for fresh paper. Wait for **Saved** before closing. Each sketch keeps its own **Undo**, also after you open another one or reload. A sketch holds up to 5,000 marks, and you can keep 100 sketches. **Delete sketch** asks first, and for 30 days you can bring it back: [Bring back a sketch, pose, scene or film](#bring-back-a-sketch-pose-scene-story-or-film). Pictures already sent to Create stay separate.

<img src="screenshots/sketch.png" alt="Sketch: two people, labelled boxes and an arrow on a sheet of paper, the drawing tools on the left, and color, layers and paper on the right" width="900">

**Keyboard.** Focus the paper. The letters above pick a tool; `[` and `]` make the brush smaller and bigger. With **Select**, Tab goes from mark to mark, the arrow keys move and Shift + arrow keys resize. Enter adds or edits a label, Delete removes, and Ctrl with C, X, V, D, A or G copies, cuts, pastes, doubles, picks everything or groups. + and − zoom and 0 shows all of the paper. Escape puts back what you are dragging, or lets go. Ctrl+Z undoes and Ctrl+Shift+Z redoes. On a Mac use ⌘ in place of Ctrl.

### Pose

Open **Workspace → Pose** to set how up to six people stand, sit or move, then make a picture of them in those poses. You pose simple figures. What goes to the model is stick figures on black, the kind of picture pose models were trained on. The model that follows it is **MOSS Image Pose**.

1. **Choose your people.** The **People** row has a button for each person (**Person 1**, and so on), plus **＋ Add**, **Copy** and **Remove** (their full names are Add person, Copy person and Remove person). Pick a person with their button or by clicking their body. The dots appear on the picked person. A new person stands beside the others, and a close-up opens up to show them.
2. **Start with a pose.** Choose **Standing**, **Sitting**, **Legs crossed**, **Kneeling**, **Walking**, **Reaching**, **Hands on hips** or **Waving**. Choosing one replaces the picked person's pose (**Undo** brings it back).
3. **Pick a body part, then drag it.** Click a dot or anywhere on a limb. The part lights up and its name shows under **Properties**. Now drag it. A click only picks, so nothing moves by accident, and a drag moves only what you picked:
   - **An arm or a leg** (upper arm, forearm, thigh, lower leg) swings from its own joint. Dragging the forearm leaves the upper arm where it is.
   - **A hand or a foot** takes the elbow or the knee with it.
   - **The coloured rings** around the picked part turn it one way at a time: red (X), green (Y) or blue (Z).
   - **The hips** crouch or sit the person: the feet stay where they are while the legs can reach.
   - **The diamond on the floor** slides the whole person across it.

   Changed your mind in the middle of a drag? Press Escape and it goes back. Left and right are the person's own, as in *her left hand*.
4. **Turn your view.** Drag the black background, or drag anywhere with the right mouse button, to look from another side, or press **Front**, **Side** or **Back**. The bar above the picture zooms from 25 to 1200%: drag the slider, use **−** and **＋** for small steps, or type an exact percentage. Ctrl + mouse wheel (or a pinch) zooms where you point. A face or a hand can fill the picture. Choose **Slide** and drag to slide the picture without moving anyone (or hold Shift and drag). **Fit** shows everyone whole, however far apart they stand. Zooming in looks at the person under the pointer (with **＋**, the person nearest the middle of the picture), wherever in the room they stand, and turning the view then turns around them. The view is part of the picture: a figure seen from behind asks for a person seen from behind.
5. **Use the side view for near and far.** The small **From the side** picture shows the picked person. Pick a body part, then drag there to bring it nearer or farther, which is hard to judge in the big picture.
6. **Set exact numbers under Properties.** It shows the picked part, or **Whole person**. Pick a part from its list too. Click a number and type, or drag its colored letter sideways to change it smoothly. Sums work: type `45+15`, or `+=5` to add 5 to what is there. **Straighten** turns the part back to straight.
   **Keep in place** holds a hand or a foot where it is while you move the rest. Tick a foot, then lean the body: the foot stays planted. A hand or a foot that can no longer reach comes along.
7. **Hands** can be **Relaxed**, **Open**, a **Fist** or **Pointing**. **Mirror** swaps the picked person's left and right. These and the sliders work on the picked person.
8. **Pick the shape of the picture**: **Square** (1024 × 1024), **Portrait** (832 × 1248), **Tall** (768 × 1344), **Landscape** (1248 × 832) or **Wide** (1344 × 768). The finished picture has the same size.
9. Choose **Use on Create**. If the model on Create does not follow poses, Create switches to the first one that does (**MOSS Image Pose**). The figures go into the picture spot, which is named **Pose** on that model. In **Your idea**, say who the people are, what they wear and where they are, then make the picture as usual.

**Start from a photo.** Drop a photo anywhere on Pose, paste one, or choose **From a photo**. Everyone in it (up to six people) becomes a figure in a new pose: standing as they stood, seen from where the photo was taken. The photo shows faintly behind the figures so you can compare, until you turn or zoom the view. **Show photo** under **Guides** hides it. It is never in the picture that is sent. Then change anything, as with any other pose.

- The first time, Prompt Maker asks to download three free files (3.6 GB in all) that let ComfyUI see people and things. After that a photo takes a few seconds.
- Your photo stays on your computer. ComfyUI's copy of it is removed as soon as it has been read.
- It works best when people are large in the photo and mostly in view. Parts hidden behind something are a guess, so check them. Hands come in as the nearest of the four hand shapes, and faces are not copied.

**Add a setting in Sketch →** makes a sketch the same shape as the pose picture, with the people in it as simple bodies, as they are in the picture: a close-up arrives as the close-up. Draw a room or a place around them (use **Send to back** there to put a wall behind them). The sketch is a reference picture for models that take one; MOSS Image Pose follows the stick figures only.

To arrange posed people with objects in a room or street and choose your view, try [3D scene](#3d-scene). It can also use poses saved here.

**Try the same pose with different models.** With **MOSS Image Pose** selected, open **Fine-tune → Rendering → Image model**. Choose **8-bit** or **Full** under **MOSS SFT**, **MOSS Base**, **Dirty-Moss V3**, **V2** or **V1**. The choice is saved as soon as you click. **8-bit** uses less graphics memory. Start with **MOSS SFT 8-bit** for pose matching. The [pose LoRA](https://huggingface.co/thedeoxen/MOSS-Image-pose-control-lora) was trained on SFT. Base and Dirty-Moss may follow the pose less closely.

<img src="screenshots/moss-pose.png" alt="Ten image model choices in Rendering, with MOSS SFT 8-bit selected and arrows on choices that need a download" width="760">

- **↓** means the model or the file that reads your words needs a download. Pick that option to see the missing files. Prompt Maker pairs the files for you and reuses anything ComfyUI already has. Dirty-Moss downloads need a free Civitai account, which you can connect in **Model files**.
- To compare several models in one run, use [Ready-made tests](#ready-made-tests). To compare them one at a time, use **Keep it** beside the last seed, then change just the image model. Your pose, sampler and LoRAs stay in place. A queued render keeps the model you chose when you started it. **Render again** in the Library uses the model that made the picture by default.

<img src="screenshots/pose.png" alt="Pose: one figure sitting and one standing on a black picture, colored rings around the picked arm, a small side view, and the arm's exact numbers under Properties on the right" width="900">

**Say the pose in words too.** A figure is flat, so it cannot always show which leg is in front or which way a hand turns. Under the picture, Pose describes the people in the picture from left to right, up to three people (*two people: on the left, standing, facing the camera; on the right, sitting, facing the camera*). It also says how the picture is framed, such as *from the knees up*, *from the hips up*, *from the waist up*, *head and shoulders* or *close-up of the face*, and it leaves out what the picture leaves out: a close-up of a face says nothing of the legs. With **Add these words to Your idea** ticked, **Use on Create** puts them in Your idea for you. Read them first and add what they miss, such as *left knee raised*. Sending another pose replaces the first pose's words, and with the box unticked they are taken out. A Brain that can see describes the pose from the figure when it writes your prompt. Read what it wrote: it can get a detail wrong.

**Guides.** **Show floor** and **Show seat** draw a floor and a seat to pose against. **Show seat** belongs to the picked person. The faint bodies and the dots help you pose too. None of them are in the picture that is sent: only the stick figures are.

**What is in the picture is exactly what is sent.** A close-up sends the close-up; a limb that leaves the picture is drawn up to the edge. Parts outside it cannot be followed. When something is outside, a note says: “Parts outside the picture won’t be sent. Zoom out or choose Fit to include more.” A picture with nobody in it (zoomed in between two limbs) isn't sent: Pose asks you to choose **Fit** first.

**Download PNG** saves the stick figure, for use in other tools.

Prompt Maker saves poses automatically. Under **Your poses**, click a small picture to reopen it, **Make a copy** to try a change, or **New** for a standing figure. If a save fails, the line under the title says so, with **Try again**. Each pose keeps its own **Undo**, also after you open another one or reload. **Delete pose** asks first, and for 30 days you can bring it back: [Bring back a sketch, pose, scene or film](#bring-back-a-sketch-pose-scene-story-or-film). Pictures already sent to Create stay separate.

**Keyboard.** With the picture focused, use `[` and `]` to pick a body part and the arrow keys to move it (Shift for bigger steps). Escape lets go of it. + and − zoom and 0 fits everyone. With no part picked, the arrow keys slide the picture. Ctrl+Z undoes the last change and Ctrl+Shift+Z redoes it. On a Mac use ⌘ in place of Ctrl.

**What to expect.** In test renders of one person the model followed arms, legs, sitting, kneeling, walking and a back view from the figure. It follows the body, not the face: a turned head works, an expression does not. Two people at a table came out in their poses too. More people, close-ups and people of different heights have not been test-rendered yet. Results vary, so make a few and keep the best. 
**Blurry, or not quite right?** In our tests, four things did it:

- **A picture that isn't a stick figure.** MOSS Image Pose was made for stick figures. A 3D scene sent as **Picture**, a sketch or a photo works, but it came out softer in our tests, and once with a mannequin's head. Use **Pose**, or **Only the poses** in 3D scene, and describe the place in **Your idea**. Create says so when the picture under **Pose** isn't a stick figure.
- **Soft words in the prompt.** *Haze, soft glow, diffused light, shallow depth of field, bokeh* and *film grain* blur the whole picture on this model. Take them out, or say what stays sharp. The Brain is told to use them for MOSS Image and MOSS Image Pose only when you ask for that look.
- **The model.** The pose guide was made for **MOSS SFT**. **MOSS Base** can leave a face or a hand unfinished.
- **Changed settings.** **CFG** 4, sampler **euler**, scheduler **simple** and 30 steps are the ones to start from. A **CFG** of 2 gives a flatter picture.


### 3D scene

Open **Workspace → 3D scene** to arrange people and objects in a room or a street, look at them from where you like, and use that picture on Create.

<img src="screenshots/3d-scene.png" alt="3D scene: two people at a café table in a room, objects to add on the left and the picked person's properties on the right" width="900">

Choose **Browse scenes** for previews of all 103 places. The 50 new interiors and 50 new exteriors include homes, concert stages, city squares, beaches and mountain trails. Narrow the list with **Interiors** or **Exteriors**, choose a collection, or search for a place or an object such as a piano. The three original scenes also have shortcuts beside **Start from**.

<img src="screenshots/ready-scenes.png" alt="Preview rooms and outdoor settings, filter by collection and look for a particular object" width="900">

1. **Choose a scene.** Open a preview or use **Café table**, **Living room** or **Street**. Each opens a separate, editable copy with the people, surroundings, light and camera already in place. Use the **Scene** menu to return to your previous work. You can keep up to 200 scenes, including copies. Large ground surfaces start locked so you can move the people without moving the floor. Use the lock beside a surface to change it.
2. **Add to your scene.** Search for a person or object, or choose a kind. Click one to add it or drag it onto the floor or a table in the picture. To hang a **Picture on the wall**, drop it on a wall. The 108 objects include platforms, curtains, awnings, fountains, pergolas and mountains. The ten kinds are **Furniture** (Dining chair, Sofa), **Home** (Floor lamp, Rug), **Kitchen** (Mug, Kettle), **Rooms and buildings** (Wall, Wall with window), **Outside** (Street lamp, Traffic light), **Vehicles** (Car, Bicycle), **Work and school** (Desk, Laptop), **Music** (Guitar, Piano), **Play and sport** (Soccer ball, Skateboard) and **Everyday** (Suitcase, Umbrella).
3. **Arrange things.** Click a person or object in the picture or under **Things in your scene** to pick it. Drag it to move it. Choose **Turn** and drag it left or right to turn it in place; the green ring does the same, and the red and blue rings tilt it. Hold Shift for steps of 15°. For a quarter turn, use **Left 90°** or **Right 90°** beside **Facing** in Properties. **Move** and **Size** show handles to drag. Turn on **🧲 Snap** to move in steps of 25 cm and turn in steps of 15° (hold Ctrl to switch it for a moment). **World axes** moves along the room; **Own axes** moves along the way the thing itself faces. **Frame it** brings your choice into view; **Place on floor** puts it on the floor. Use **Make a copy** or **Delete** on the picked thing, and **Undo** or **Redo** to step through changes.
4. **Work with several things at once.** Hold Shift or Ctrl and click them, or choose **Select** and drag a box around them. They then move, turn and change size together. Under **Things in your scene**, **Group** keeps them together and **Ungroup** lets them go; **👁** hides a thing, **🔒** protects it from being moved, **Rename** (or F2) changes its name, and dragging a row changes the order or puts it into a group.
5. **Properties** lets you change the picked thing's **Name** and **Colour**, and set exact numbers for **Position**, **Turn** and **Size**. Click a number and type, or drag its colored letter sideways. Sums work: `2+0.5`, or `+=1` to add 1 to what is there. The small arrow puts a row back to normal, and **Copy** and **Paste** carry the numbers over to another thing.
6. **Pose a person.** Choose a pose from **Starting poses** or **Your poses** from the Pose tab, and the shape of each hand. Choose **Pose this person** to change it yourself: pick a body part, then drag it, or drag its colored rings to turn it. It works as in [Pose](#pose), with **Keep in place** for a hand or a foot too. While posing, a drag that misses the person turns your view.
7. **Choose your view.** Choose **Turn view** and drag anywhere in the picture, even over a person or a wall, to turn the whole scene. Choose it again to go back to moving things. You can also drag the background, or drag with the right mouse button anywhere. Scroll to move closer to what you point at, or farther away: you can go right up to a face or a hand, and it stops just short of it. **To choose exactly which part is in the picture**, use the zoom bar above it, from 25 to 1200%: drag the slider, use **−** and **＋**, or type a percentage. It zooms the lens and leaves the camera where it is. **Slide** lets you drag anywhere to slide the picture without moving anything in the scene (or hold Shift and drag the background). **Fit** shows the whole scene at 100%, and **Frame it** goes to what you picked. The camera can go down near the floor and look up. Under **Camera**, **Lens** offers **Wide**, **Normal** and **Close-up**.
8. **Light** offers **Morning**, **Noon**, **Evening** and **Night**. At night, up to three street lamps and campfires cast warm light. Move one to light a different part of your scene. Open **Adjust the light** to change **Direction**, **Height of the sun** and **Brightness**.
9. Choose the picture's shape above it: **Square**, **Portrait**, **Tall**, **Landscape** or **Wide**.

**Start from a photo.** Drop a photo on 3D scene, paste one, or choose **From a photo**. It becomes a new scene: the people (up to 20) posed and placed where they stood, chairs, tables, cups, cars and other things it recognises as the nearest object from the list, and your view where the camera was. The photo shows faintly on top so you can compare, until you change the view; **Show photo** turns it on and off. It is never in the picture that is sent. A message says what was left out.

- Think of it as a head start. People come out close to the photo. Furniture is placed by eye: expect to move or resize some of it, more so in a crowded room. Walls and the room itself are not made.
- The first photo needs the same one-time download as [Pose](#pose), and your photo stays on your computer.

**Bring in your own 3D model.** Choose **Import a 3D model** or drop a **GLB** file (up to 60 MB, with its textures inside). It stands on the floor and moves, turns and changes size like everything else. Animations are not played. The file is kept with your scenes and removed when no scene uses it any more.

Scenes are saved automatically: choose one from **Scene**, change its name in the box, or use **New** to start another. **Delete scene** asks first, and for 30 days you can bring it back: [Bring back a sketch, pose, scene or film](#bring-back-a-sketch-pose-scene-story-or-film). Wait for **Saved** before closing; if saving fails, use **Try again**. Each scene keeps its own **Undo**, also after you open another one or reload.

**Your view is exactly what is sent.** What is in the picture, and from where you look at it, is what Create gets, close-ups too; handles and posing dots are left out. Choose the kind of picture beside **Use on Create**:

- **Picture** sends the scene as a reference picture for a model that takes one, like a sketch. In **Your idea**, say what the picture shows and what you want made from it.
- **Only the poses** sends the people as stick figures for **MOSS Image Pose**, without the room. The picture then shows those stick figures as they will be sent; **Scene** goes back to arranging, and **Stick figures** shows them again. The choice beside **Use on Create** still decides what is sent or downloaded.

**Use on Create** puts the picture in Create and switches to a suitable model if needed. **Download PNG** saves the chosen kind of picture.

**Keyboard.** Focus the picture: arrows turn the view, Shift + arrows slide it, + / − move closer or farther, W / E / R choose Move / Turn / Size, V chooses Turn view, F frames your choice, Delete removes it and Escape leaves the tool; while posing, [ / ] pick a dot and arrows move it. Ctrl+Z undoes and Ctrl+Shift+Z redoes (⌘ on a Mac).

**What to expect.** The 3D scene picture is a rough guide, like a sketch. In test renders of **Café table**, MOSS Image Pose on **MOSS SFT 8-bit** kept both people, the table and the room, and made them real; **MOSS Base** with a low **CFG** left one of them with a mannequin's head. The same two people sent with **Only the poses** came out sharper on MOSS SFT, MOSS Base and Dirty-Moss V2, and the mannequin's head was gone. The room is then not copied, so describe it in **Your idea**.


### Bring back a sketch, pose, scene, story or film

<img src="screenshots/earlier-versions.png" alt="Earlier versions in 3D scene: a small picture of how the scene was before, and the deleted scenes, each with Bring back" width="900">

Choose **🕘 Earlier versions** in **Sketch**, **Pose**, **3D scene**, **Story** or the **Video editor**. It shows how the open page (or story, or film) was before, with the time, and the ones you deleted.

- **Bring back** puts one back. How the page is now isn't lost: **Undo** takes you back to it. A deleted page comes back at the end of the row, with the photos and 3D models in it.
- **A version is kept every few minutes** while you work, and always just before a lot disappears at once (**Clear**, for one). After an hour one an hour stays, and after a day one a day. **Undo** has the steps between.
- **They stay for up to 30 days.** (If all of them together ever pass 256 MB, or one page has more than 80, the oldest go sooner.) **Delete for good** removes one now, and **Delete all of these for good** everything in the list. A photo or 3D model that only **Undo** on an open page still needs goes within 30 days.
- **A change that couldn't be saved comes back.** If Prompt Maker was off or the window closed before your last change was saved, your browser keeps it and it is back the next time you open the page (within 30 days, in the same browser).
- **Two windows at once.** What you change in each is put together. When both change the same page, you keep both, side by side.

After a reload, **Undo** still has the last 60 steps of the pages you worked on most recently.

### Finish a picture

<img src="screenshots/finish.png" alt="Finish a picture: the picture with a spot painted over, and beside it Fix, Remove and Replace, and Make it larger" width="900">

The picture is nearly right, but a hand has six fingers, a stranger walks through the back, or it is too small to print. Here you mend that one spot and leave the rest alone. **Your original is never changed:** what you save is a new picture beside it.

**Open a picture.** In the **Library**, open it and choose **✨ Fix or enlarge**. Or go to **Finish a picture** in the sidebar and pick one there. **Open one from your computer…** takes any PNG, JPEG or WebP (you can also drop it on the page, or paste it); it gets a card in your Library too.

**Mend a spot**

1. Choose what to do. **Fix** draws the same thing better, for a hand, a face or eyes. **Remove** takes something out and fills the spot with what is around it. **Replace** puts something else there.
2. **Paint over the part you want to change.** The slider sets the brush, **Erase** rubs paint away. Paint a little over the edge, and for **Remove** paint over the shadow too. Scroll to zoom in.
3. For **Fix**, say what it is: tap **Hand**, **Face** or another one, or type it ("a hand holding a cup"). It helps a lot.
4. Choose **Fix it**, or **3 tries** to get three to pick from.

The rest of your picture stays exactly as it is, and the edge of the repair is blended in. Only when the new thing sticks out of your paint a little, like the tail of a bird, that bit goes in too, so nothing is cut off.

Now and then the model makes a completely different picture around your spot. Prompt Maker notices, throws it away and draws it again (up to three times).

**Not right yet?** All tries stay beside each other, each as it looks in the picture. Click one to use it.

- **Try again** makes another one, with the same paint and words as the try you picked. You can change the words first.
- **Try a wider spot** does it over a slightly larger spot. Good when a bit of the old thing still shows beside your paint, or when something odd appears right there.
- **Change the paint** puts your paint back, so you can add to it or rub some out.
- **See it at 100%** shows the spot at its real size. **Before** shows it as it was before this repair; hold it (or the `\` key) for a quick look.

Then paint over the next spot. **Undo** goes back one repair at a time, **What you did** jumps to any of them, and **Look at the original** only shows it. Repairs you undid go for good once a new one has worked.

**Make it larger.** Do this last, after your repairs. It adds fine detail and gives you 2 or 4 times the size; each button says what that is good for and how large it prints sharply. The first time it needs two free model files (about 4 GB, [SeedVR2](https://huggingface.co/Comfy-Org/SeedVR2), Apache 2.0), which **⬇ Get them** downloads. **Back to its own size** takes the larger one away again without losing it. It needs a recent ComfyUI.

**Save to Library** puts the finished picture beside the original, in the same folder. Open either one here later to go on. Everything is saved while you work, also when you close the window in the middle of a repair: unfinished work waits under **Go on with** for 30 days. Tries you didn't pick go 30 days after you saved the picture.

**Who draws it.** A model that edits pictures: it sees your whole scene, so light, colours and style fit, in a photo as well as in a drawing. **Qwen Image Edit** did best in our tests and is used first (a repair takes a few seconds on a fast graphics card), then **FLUX 3 Klein Base Edit**. Both are free. If you have neither, **⬇ Get it** on this page fetches Qwen Image Edit (about 31 GB, once), and you can go on with other things meanwhile. Pick another one under **More options**.

Without one of them, **Fix** and **Replace** are drawn by the workflow that made the picture or another one of yours. That works less well, and you then also choose how much a **Fix** may change (**Change more** tries again with more freedom). **Remove** always needs a model that edits pictures. Repairs are made on your own computer, by ComfyUI, and wait their turn like any render.

**Good to know**

- One thing at a time works best: one hand, not both hands and the sleeve. A very large spot comes back less sharp.
- For a small face far away, paint the whole head.
- A repaired face can look like somebody else. Paint only the eye or the mouth when the rest is right, and compare with **Before**.
- Taking a thing out leaves its shadow and its reflection, unless you paint over them too. When an odd shape stands there instead, **Try again** nearly always clears it.
- A picture with see-through parts keeps them, also when you make it larger. Where something new is drawn over such a part, that shows.
- Keys: `[` and `]` change the brush, `P` paints, `E` erases, `0` fits the picture, `1` shows it at 100%, and holding the space bar slides it.

### Change the pose, sketch or scene of a finished picture

<img src="screenshots/change-pose.png" alt="Pose, opened from a finished picture: a small copy of that picture, Back to the picture, and Make the new picture" width="900">

You like a picture, but the arm should be up. A picture made from **Pose**, **Sketch** or **3D scene** remembers the page it was drawn from, so you can change just that:

1. Open the picture in your **Library** and choose **Change the pose** (or **Change the sketch**, **Change the scene**). If it was made from several pictures, the buttons say which one.
2. The page opens with a copy, exactly as it was in that picture. Your own poses, sketches and scenes stay as they are.
3. Change what you like, then choose **Make the new picture**. It uses the same words, model settings, size and seed, so what differs is what you changed. (If you gave the page another shape, the picture gets that shape too.)
4. When it is ready, the old and the new picture show side by side. The old one stays, and the new one joins the same Library folder.

**The words.** What the old pose added to your words is replaced by the words of the new one (untick **Add these words to Your idea** under the picture in Pose to leave them out). If a Brain rewrote them, open **The words** and change what no longer fits; in Pose, **＋ Add what the new pose looks like** writes the new pose there for you. No Brain is asked. **← Back to the picture** leaves without making anything, and so does going to another page: what you changed stays in Pose, Sketch or 3D scene.

**On Create** the same buttons are on the pictures in **Add an image**. There the page opens as usual, and **Use on Create** puts the changed one in its place.

Pictures made before version 1.115.0 don't have the button: what they were drawn from wasn't kept with them. Nor does a picture whose workflow takes words only: it would come out the same. A picture keeps its own copy of the page, with the photos in the sketch and the 3D models in the scene, so deleting a pose, sketch or scene does not take it away from pictures made with it. Delete those pictures too to remove it completely.

### Voices

<img src="screenshots/sounds.png" alt="Voices & sound: a line to say on the left, and on the right the takes that were made, each with its sound drawn as a wave, the best one marked" width="900">

**Voices & sound** makes what your videos need to be heard: **speech**, **sound effects** and **music**. Speech can be made on this computer, for free. With your own [ElevenLabs](https://elevenlabs.io) account you also get studio voices, any sound you can describe, and music.

**Make it, listen, keep the best**

1. Pick **Speech**, **Sound effects** or **Music**.
2. Write what you want. For speech, that is the voice and the words. For the others, describe the sound or the mood; the examples under the box are a quick start.
3. Under **Takes to choose from**, say how many you want. Each one comes out a little different.
4. Click the button. What it costs is written beside it: *Free: made on this computer*, or about how many ElevenLabs credits. For speech it also says about how long the words take to say, so you can fit them to your video before you make them.
5. Everything lands in **Your sounds**, with its takes together. Play one, click in its wave to listen from there, and mark the best with the **☆ star**.

You can leave the page while something is being made. **■ Stop** makes no more takes; the one on its way was ordered already, so it is finished and kept. If Prompt Maker is closed halfway, what came in is there at the next start, and it tells you about anything you may have paid for that didn't arrive.

**Your sounds.** Search by the words, show one kind, or **Best only**. **Use in film** puts one in your film. **Edit and make again** puts the words and settings back in the form; the old one stays. Under **⋯** you **Rename**, **Download** or **Delete**. A deleted sound can be brought back for 30 days with **Recently deleted**, below the list.

**Connect ElevenLabs**

- Click **Connect ElevenLabs**. The window has a link to the page where you make a key. Paste the key and click **Connect**. If you limit what the key may do, allow speech, sound effects, music, voices, making new voices, and reading your account and the models. A free account has sound effects and ElevenLabs' standard voices (**My account** in the search); the voices from its library, and music, need a paid plan there.
- The top of the page then shows the credits you have left. Click it to check again, change the key or disconnect.
- **Find a voice** searches the voices of ElevenLabs by name or by how they sound. **▶ Hear it** is free. **Add this voice** puts it with yours. Some cost more, and say so. The cost beside the button goes by what the same voice cost you before, once there is a take to go by.
- **Describe a new one** makes three voices from your words. Hear them, name the one you like and **Keep** it. The last ones you had made stay in that window, so you can come back for another.
- **Direct the reading.** Click **whispers**, **laughs**, **sighs** and so on to put a direction where the cursor is, or type your own between square brackets. **How it's said** goes from Expressive to Steady. Under **More options**, **Quality** picks the way of speaking: *Steady* and *Quick* let you set the speed; the most natural one paces itself.
- **No surprises.** An ElevenLabs voice is never picked for you: you pick it. A double click orders once, and the assistant asks you, with the cost, before it uses any credits; for a job it asks once, before the job starts. A restart or a stop of Prompt Maker asks first while a sound is being made. If ElevenLabs refuses the words of a piece of music (the name of a band, say), it tells you, and **Use these words** puts its own suggestion in the box.
- **What is sent:** the words you ask to be made and the voice, when you click. Your pictures, videos and prompts are not. On a free ElevenLabs plan the sounds aren't for paid work; their terms say what each plan allows.

**Voices made on this computer**

- **One-time setup.** Under **Your voices**, click **⬇ Install voices**: Prompt Maker fetches two speech models ([Qwen3-TTS](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base), Apache 2.0, about 9 GB) into its data folder and sets up the few packages they need, beside ComfyUI's own Python. ComfyUI's packages aren't changed, so nothing there can break. After that, these voices work offline. A graphics card makes a line take a few seconds; without one it still works, slower.
- **Describe a voice** in plain words (age, warmth, accent, pace, mood), give it a sentence, and **▶ Hear it**. Not it? Change the words and hear it again. Right? Name it and **💾 Keep this voice**. No real person is cloned: the voice is made from your description.
- **Your voices** lists all of them, from both places. **▶ Sample** plays a voice, **Use it** opens Speech with it, **✏** renames, **🗑** deletes (it asks once).

**In your videos**

- **Under a film:** **Use in film** beside a sound puts it in the film that is open in the [Video editor](#the-video-editor), where you place it, set how loud it is and add music.
- **In a video** ([MiniMax H3](#target-models)): **Spoken line** appears under **Add an image**: open it. If the picked workflow takes no line but one of the model's does (or the one that comes with the app), it offers **🎙 Use the one that does**: one click adds and picks it; the assistant's `set_line` does the same by itself. Then: pick the voice, write the line word for word. When you create, the line is said in that voice and the Brain writes the take around it; at **Render** the clip is the video's soundtrack, so the person in your picture says exactly those words, lips in time, and the video is made at least as long as the line (the line plus a second): once the take is written, **Duration** says so next to the dial when the line is longer than it (*→ 10.5 s, as long as the line*). Once rendered, the clip is cut to the line: a model may go on past the words (MiniMax H3 keeps the person talking, in made-up words), so whatever comes more than a third of a second after the last word is taken off, and a clip with a line ends when the line ends (the full-screen view says *Cut to the line*). The line is saved with the prompt (Saved prompts puts it back; the full-screen view shows *Says*). A take with no line renders as before: the sound nodes are simply left out.
- **The assistant does it too:** *"make a new voice called Sam: a deep, calm narrator"* (`make_voice`), *"make her say 'Hello there' in Sam's voice"* (`set_line`). In a job, a `set_line` step before `generate` gives each cut its line, so a whole promo can run overnight: stills, the pick, the line, the video, the judge.
- **An ElevenLabs voice on Create** says the line when you create, and that uses credits: under the line you see about how many. Have you made the same words with the same voice before? Then your starred take is used (or else the newest), and it costs nothing.
- **Where it lives:** `voice/` in your data folder: the packages (`site/`), the models (`hf/`), your voices (`voices.json`) and their clips (`clips/`). Delete the folder to start over. The sounds you made are in `sounds/`.

### Story

<img src="screenshots/story.png" alt="Story: the film so far at the left, one scene with its picture, words and clip at the right, every scene in a row below, and one button for the next step" width="900">

Paste a script, or write an idea in a few sentences, and make a whole film of it: scenes, voices, pictures, clips, and at the end a film in the [Video editor](#the-video-editor) to cut and export. You can look and change your mind at every step, and a change only touches what it changes.

**From a script to a film**

1. **Paste your script** and press **Make the scenes**. The Brain in the top bar reads it and splits it into scenes: what you see, how close we are, what happens, who is in it and where. What is said stays in your words, letter for letter, and a line the Brain forgets is put back where it belongs. A name with a colon says who speaks (*BAKER: Good morning.*); *VO:* or *Narrator:* is the voice that tells the story.
2. **Press ▶** to see how it runs before anything is drawn: every scene stays as long as its line takes. Too slow? Take a scene out now, while it costs nothing.
3. **Follow the big button** at the bottom. It always shows the next step, and for how much:
   - **Pick the voices** for who speaks, from your own on [Voices & sound](#voices). **Go on without** skips that.
   - **Say the lines**, so each scene is as long as its line really is.
   - **Draw the places**. A place you come back to gets one picture, and the scenes there go by it, so it stays the same place.
   - **Draw the pictures**, one for every scene.
   - **Make the clips**. Look through your pictures first: a clip starts from its picture. Somebody who is seen speaking says their line in the voice you picked.
   - **Open it as a film**: your clips, the voice that tells it and the music are in the Video editor, in order.

You can leave the page, or close the window: it goes on while Prompt Maker runs. **Stop** keeps what is ready, and **Go on** makes the rest. Nothing starts again by itself after a restart. Something that costs ElevenLabs credits, or takes long, is asked first.

**Change one scene**

Click a scene in the row below the picture. At the right you change what you see, **how close** it is, what happens and what is said.

- **Not the right picture?** **Draw 3 more** and click the best, or take **One from your Library**. The same goes for the clip.
- **Changed since** under a scene means you changed its words after its picture or clip was made. **Draw it again** there makes a new one, and the button at the bottom does it for all of them at once. What you had stays in the Library.
- **✂** makes two scenes of one and cuts its line where it reads best; useful when a line is longer than a clip can be. **⧉** adds another shot of the same moment.
- Drag a scene to another place in the row, or use **←** and **→**. **＋ Scene** adds one after the scene you picked.
- **▶ Hear it** plays the line, and **Say it again** makes another take of it. Tick **Heard, not seen saying it** when the speaker is out of the picture.

**Who and where** holds the people and places of your story. Choose somebody you keep on [People](#people) and they look the same in every scene; otherwise what you write there about their looks and clothes goes with every picture. Change a place there and its scenes say **Changed since**.

**The whole film** has the name, the shape, the look of it all, the voice that tells it, the music, and the script.

- **Changed the script?** Press **Read it again**. Only what changed in the script changes in your scenes; everything you wrote, moved, added or took out yourself stays as you made it.
- **Storyboard on paper** prints every scene with its picture and words, or saves it as a PDF for your client.
- **See all pictures large** opens them one after another, to see whether they belong together.
- **Which models make it** is there if you want to choose. **Automatic** takes what is ready to go on your computer.

**When it is a film already**, you can still make a scene again. **Put the new scene in your film** changes only that clip and its line; what you cut, moved and added in the Video editor stays.

**Good to know**

- Everything your story makes goes in a Library folder with its name.
- Everything is kept while you work, with **Undo**. **🕘 Earlier versions** has how a story was before, and the ones you deleted ([how](#bring-back-a-sketch-pose-scene-story-or-film)).
- Up to 60 scenes and 20 people in a story, and 100 stories.
- It needs a Brain, a model that makes pictures and one that makes clips from a picture. For a clip that says a line in your voice, use MiniMax H3.

### The Video editor

<img src="screenshots/video-editor.png" alt="The Video editor: your videos on the left, the film with a logo, a title and a subtitle in the middle, what you can change on the right, and under them the timeline with clips, titles, voices, effects and music" width="900">

Put your videos and pictures in order, keep the best moments, let them flow into each other, and add titles, subtitles, voices, sound effects and music. What you see and hear while you work is what the finished video looks and sounds like. Your originals are never changed.

**Make a film**

1. **Choose your videos.** Press **＋** on a video at the left, or drag it to where you want it. Point at one to see it move. The same video can go in more than once. **Pictures** above the list shows your pictures instead: one goes in for four seconds, and **Shown for** at the right, or dragging its end, makes that longer or shorter (**All pictures this long** does it for every one, for a slide show). You can also pick pictures and videos with **Select** in the Library and press **🎬 Make a film of these**. Something you filmed yourself goes in with **＋ From your computer** (see below).
2. **Put them in order.** Drag a clip and let go at the green **Drop as clip…** line.
3. **Keep the best part.** Drag the ends of a clip. Or click it and use **Keep this part** at the right: move the sliders, type the seconds, or stop at a picture and press **At this picture** beside From or To. **✂ Split** (or **S**) cuts a clip in two where you are.
4. **Choose how a clip begins.** Click it, and beside **Starts with** pick **a cut**, **a blend** (the clip before it melts into it) or **black** (the film goes dark for a moment). **Do this between all clips** saves you the clicking, and a clip you add later begins the same way. A blend shows both clips at once, so the film gets that much shorter.
5. **Add words and sound.** See below.
6. **Name your film and press Export video.** A bar shows how far it is, and **Stop** ends it. The new video goes in your Library. **Watch video**, **Download** and **📁 Save to…** are right there; the film stays, to change and export again.

**Titles and subtitles**

- **Aa Add title** puts words on the picture where you are: a **big title**, a **name or place** on a dark box, or **small and quiet** words. Drag them on the picture to their place; they catch the middle. Under the film you drag them to another moment, or drag their ends. A title stays with its picture when you reorder or trim your clips.
- **💬 Subtitles** makes them from the lines you had spoken on [Voices & sound](#voices) or in a speaking clip. Prompt Maker knows the words, but not when each one is said, so the times are a good guess: play the film, click a line, and correct its words, **From** and **To**. **＋ A line here** adds one yourself, for a clip of which the app doesn't know the words.
- Pick how they look: **white, with an edge**, **on a dark box**, or **large, for social media**, and whether they are at the top, in the middle or at the bottom. **⬇ As a file (.srt)** is for YouTube and others that show subtitles themselves; untick **Show them in the video** if you only want that file.

**Your own videos, photos and logo**

- **Camera** lets you record a clip or take a photo. Choose **Save to Library** and the editor shows your new shot in **Videos** or **Pictures**. Press **＋** to add it to the film.
- **＋ From your computer** takes in what you filmed or photographed: pick several at once and press **＋ Put all in your film**, or drop them where you want them on the timeline or on the picture. They go in by name, which is the order they were filmed in, and you can work on while they come in. Videos from an iPhone, a camera or another editor all work (up to 20 GB each), and so do an iPhone's HEIC photos. Some need a moment to get ready; a bar shows how far it is, and **Stop** ends it.
- They go in your Library too, to use again in another film. The file you picked is never changed or moved, and where a phone filmed something is not kept.
- **◩ Add logo** puts a logo, a watermark or any picture over the film. It starts in a corner, for **the whole film**; choose another corner, drag it where you like, make it larger or a little **see-through**, or show it for **a part**. A PNG or SVG with a see-through background looks best. In a copy for another shape it stays in its corner.
- **Pictures a second**, under **▭ Shape**, follows the first video of your own you put in: 30 for what was filmed at 30 or 60, 25 for what was filmed at 25 or 50. Choose **60** yourself for sport and other fast movement; it makes a larger file. Films of your renders have 24, like cinema.

**The shape of your film**

- **▭ Shape** makes it **Wide** (YouTube), **Tall** (Reels, TikTok, Shorts), **Square** or **Portrait**, in Full HD. Without a choice it has the shape of its first clip.
- A clip in another shape is **cropped to fill** the film when you picked one. Prompt Maker keeps what the eye goes to in view, which is a guess: look at each clip once and drag its picture to choose yourself. **All of it** shows the whole clip, with black beside it.
- **⧉ Make a copy for another shape** keeps this film and opens a second one beside it, for the same story on another channel. It is called after the shape you give it.
- **Export it as loud as other videos on the web** is on. It brings the sound of the finished video to the level YouTube, TikTok and Instagram use, so it is not too soft or turned down there.

**Before you export**, a **⚠** under the timeline says what to look at: a title without words, past the edge, over the subtitles or under a phone's buttons, a voice that is cut off, two voices at once, or a voice without subtitles. Click it, and each point takes you there. Nothing stops you from exporting anyway.

**Sound under your film**

- **＋ Add sound** shows what you made on **[Voices & sound](#voices)**. Listen, pick the take, press **＋ Add**. It goes in where your film is; the first music starts at the beginning. **Use in film** beside a sound on that page does the same.
- **＋ Your own file** adds a song or a recording from your computer (MP3, WAV, M4A, OGG, FLAC, or the sound of a video, up to 300 MB and two hours). You can also drop it on the timeline. If it lands in the wrong row, click it and say what it is: **a voice**, **an effect** or **music**.
- **Move it** by dragging. It jumps to where a clip starts or ends, to the moment on screen and to other sounds. Drag its ends to use only a part. A voice or an effect **stays with its picture** when you reorder or trim your clips; music stays where it is in the film. For somebody who tells the story over all your clips, click the voice and set **Stays with** to **the film**.
- **Music fills the film.** It starts again when it is too short, and fades out at the end. **Music gets quieter while somebody speaks** makes room for your voices, and for clips in which somebody talks (tick **Somebody speaks in this clip** if it doesn't know).
- Click a sound to change its **loudness**, its **fades**, when it **starts**, or to try **another take** in its place. **Replace…** puts another sound there, as loud and with the same fades; that is how you change one line of a film. **▶ Hear it in your film** starts just before it. Click a clip to turn down **its own sound**.

**Good to know**

- **Everything is kept while you work**, also after a reload: the clips, the words, the sounds, the name and **Undo**. Pick a film at the top, or **＋ New film** for another beside it. **Delete film** can be taken back for 30 days ([how](#bring-back-a-sketch-pose-scene-story-or-film)).
- **To change a film you already made,** open it in the Library and choose **✂ Edit this film**. Its clips, words and sounds come back as they were, and exporting makes a new video beside the first.
- **Keys:** `Space` plays and pauses. `←` and `→` go one picture back or on, with `Shift` one second. `S` splits, `Delete` takes out what you picked, `Ctrl+Z` undoes. With `Tab` you walk through the clips and sounds: `Enter` picks one, `Enter` again goes to its settings and `Esc` comes back; the arrow keys move it.
- **⟲ Repeat** plays the picked clip or sound over and over. **Fit** shows the whole film; `Ctrl` and the mouse wheel zoom.
- If a video or a sound in a film was deleted, it says so. **Take it out** under the timeline removes it, or bring it back from **Recently deleted**.
- The film carries nothing hidden: no prompt, no settings, no place where a phone was.
- Up to 60 clips, 80 sounds and 40 titles. Exporting needs ffmpeg (**Settings → Services**).

### People

Keep someone once, and bring them back in every picture and clip. Open **People** in the side bar.

<img src="screenshots/people.png" alt="The People page: one person with their photo, name, voice and what they look like" width="900">

**Add someone.** Click **＋ New person**, drop one clear photo and type a name. The best photo shows the face large and sharp, in even light, with nobody else in it. Or open a picture in your Library and choose **👤 Keep this person**. Prompt Maker keeps its own copy, so deleting the picture later changes nothing. If it is a real person, ask them first. The photos stay on your computer, with two exceptions. A **Cloud Brain** gets the photo each time it writes: a prompt with them, or what they look like. Create says so under their face. And a **ComfyUI on another computer** gets it to make the picture.

**Use them.** On Create, under **Who is in it?**, click their face. Their photo and what they look like go into your prompt, and you type what happens: *reading on a balcony at sunrise*. If the model you picked can't keep the same person, Create says so and offers one that can: **Krea 2 Character** for pictures, **MiniMax H3 Reference** for clips. If you already had a picture of a place on Create, they are put into that place. On a video model that animates a picture, the clip starts from the picture you have there, with them in it; without a picture it starts from their photo. **As in my idea** takes them out again, and **↶ Undo** brings back what you had.

**Change them for one picture.** Every prompt with them carries everything that makes them look like themselves. For one picture with other hair, or older, open **Change** (their name) **for this picture**, click what should change, and say how it is now in **Your idea**. It is left out until you click it again; what you saved for them stays as it is. When your idea mentions their hair, age, glasses or the like, Create offers to leave out their own. If you correct their character sheet on Create, **Save for** (their name) keeps the correction for every next picture.

**On their own page**, click a face on **People** to:

- **Make a picture**, **Make a clip**, or **Make them speak**. For speaking, the clip starts from their photo and they say your line in their own voice. To let them speak in a picture you already made, open it and choose **🗣 Make … speak**.
- Give them a **voice** from [Voices & sound](#voices). It is used when you make them speak; in other clips the model makes up a voice. If they have none, or you deleted it, Prompt Maker never picks another one by itself: it tells you.
- Change **What they look like**, one trait on a line. A Brain marked **👁 Sees pictures** writes it the first time you use them, or when you click **Write it from the photo**. Correct what it got wrong: that helps the likeness most.
- Add **another photo**, up to four: another angle, or other light. MiniMax H3 Reference looks at two. **Make it the main photo** changes the one that is used for pictures. New pictures use it, also when they are on Create right now; older ones keep theirs.
- See everything you **made with them**. In the Library, **Filters → Anyone** shows one person only.

**Is it them?** Open a picture made with someone, and the viewer asks: **That's Sara**, **Close** or **Not Sara**. **Compare with the photo** puts their photo beside the picture. Prompt Maker gives no score, because a number would promise more than it knows: you know the face. Not them? **Try again** first, because every try differs. If it keeps failing, use a sharper photo: **Use another photo** takes you there. A picture made again with a workflow that didn't get their photo isn't counted as theirs.

**Delete** puts a person in [Recently deleted](#recently-deleted) for 30 days (with the [DoD wipe](#deleting-for-good) on, it is for good, and the button asks first). What you made with them stays in your Library, with the photo it was made from. Opening such a prompt shows them as *deleted* under **Who is in it?**. Taking out one photo is for good. **Delete everything** takes everyone you keep, and their photos, too.

### Same person, every render

To keep someone for more than one picture, use [People](#people). This part explains the two models behind it.

Two models keep the person in your picture instead of repainting the picture: **Krea 2 Character** (pictures) and **MiniMax H3 Reference** (video clips with sound, MiniMax's *ref2va*). Your picture only tells them *who*: the place, clothes, pose, camera and light come from your theme. There is no denoise to set.

- **Workflow help** beside **Make** opens a guide for the selected workflow, including the order of the pictures and what goes in **Your idea**. When you choose a different workflow in Fine-tune → Rendering, its **Help** button opens that workflow’s guide.
- **Into your picture** (Krea 2 Character) takes two photos. Add the background first and the person second. Use **Your idea** to say where the person stands or what they do. With an empty idea, the app chooses a pose in the supplied place.
- **🪞 Recreate** (single-picture Krea 2 Character workflow): under your picture, pick **New scene** (the person, somewhere new: the default) or **Recreate** (this same picture again, with the person kept: their pose, clothes, place, camera and light come from the picture). Drop a photo of someone, pick Recreate and press Generate, with no words needed; anything you write in Your idea is a change to make (*in a red dress*, *at night*).

- **🧾 Character sheet.** Pick one of the two models and add a picture in Add an image: a **Character sheet** box appears under it. When you create, your Brain (one marked **👁 Sees pictures**) looks at the picture and writes the person's traits, one per line: age, face, eyes, eyebrows, nose, lips, skin, hair, facial hair, build, height and marks (freckles, moles, tattoos). Then every take carries **all** of them, in the sheet's words; a trait the Brain leaves out is added back by the app. It's saved with the prompt in Saved prompts.
  - **Fix a line** by typing in the box (the Brain got the eye color wrong, say): the next prompt uses your sheet as it is.
  - **↻** writes a fresh one from the picture next time you create. A new picture starts a new sheet.
- **🪪 Turnaround** (Krea 2 Character): one click renders the person on a plain background from the front, three-quarter, side and back, with a close-up of the face, and when it's done it becomes your picture in Add an image (the sheet stays). From then on every render reproduces them from all sides, and a full-body turnaround also lets the sheet name their build and height. It uses the workflow that comes with the model (or yours) in Fine-tune → Rendering.
- **The workflows that come with these two models**:
  - **Krea 2 Character**: Krea 2 Turbo with the [Krea 2 Identity Edit](https://huggingface.co/conradlocke/krea2-identity-edit) LoRA, 10 steps, its likeness dial at 4. It needs the [comfyui-krea2edit](https://github.com/lbouaraba/comfyui-krea2edit) nodes: **⬇ Install comfyui-krea2edit** on the notice under the workflow adds them to the ComfyUI Prompt Maker set up (in your own ComfyUI: **Manager → Install Missing Custom Nodes**). The LoRA is under the Krea 2 Community License.
  - **MiniMax H3 Reference**: ComfyUI's own reference-to-video template, with one reference picture and 20 steps (its optional 4-step turbo LoRA left out, so nothing extra to download); only ComfyUI's own nodes.
- **Good to know:** the likeness holds best for faces whose identity is in their texture (freckles, marks, hair). Very unusual face shapes drift toward typical ones. A change of outfit sometimes lets a bit of the old one through: re-roll, or say the new outfit plainly in your theme.

### Character animation (Wan Animate 2)

[Wan Animate 2](https://github.com/Wan-Video/Wan-Animate-2) makes a **character image** perform the moves of a **motion video**: a dance, a walk, a fight scene. The character keeps its look from the image, the moves come from the video, and the **setting, light and camera angle come from your theme**. Pick **Wan Animate 2** in What would you like to make? and Add an image becomes **Character & motion**:

- **🧍 Character:** drop, paste or pick an image, like any image. A clear, full shot of one character works best.
- **🕺 Motion video:** drop a video on the page, **browse**, or **🎞️ Pick a video from your Library** (any video you rendered). MP4, WebM, MOV and MKV work, up to 500 MB. It plays in Add an image.
  - **The clip takes your character's shape**, as in Wan-AI's own code: **Aspect** (Make it yours) follows the character image, and ComfyUI crops the motion video to it at the center. (Until you add a character, Aspect follows the video.) When the two differ a lot, Add an image says which sides of the video get cropped: keep the moves near the middle, or use a character image in the video's shape.
  - Frame it like your character: full body to full body. A close-up character with a full-body dance (or the other way round) is the most common cause of a bad result.
  - **⬛ Black bars** (a webcam or screen recording inside a wider frame, a letterboxed film) would count as part of the video. Add an image spots them and offers **✂️ Crop the bars**: a copy with just the picture, sound kept.
  - **✂️ Trim** (under the video) uses just part of a long video, cut to the frame, in a big window of its own:
    - **The frame at the playhead** fills the window, with its time and number below it (*0:05.92 · frame 72 of 1159*).
    - **The timeline** is a strip of the video's frames. Press and drag anywhere to move the playhead. The part you keep is lit between two handles, and the rest is dimmed: drag a handle to move the start or the end, and the frame it lands on shows as you go.
    - **Step one frame** with **‹ frame / frame ›** or `←` `→` (`Shift` for a second).
    - **⇤ Start here** (`I`) and **End here ⇥** (`O`) mark the frame you're looking at, or type the times. It says how many frames the part is.
    - **▶ Play part** (`Space`) plays just that stretch, over and over.
    - It starts out as the whole video, or as long as the picked workflow animates when that is less. **✂️ Use this part** swaps in a copy of just those frames, sound kept.
  - The video's length, size and frame rate and its buttons sit in a bar under it, so nothing covers the picture.
  - The clip is as long as the video. Add an image shows its length, shape and frame rate. Wan Animate 2 uses the frames one for one, so above 30 fps (many phones film at 60 or 120) the moves would play too fast and take longer to render: Prompt Maker renders from a 24 fps copy instead, made for the render and removed after it. The same goes for a video whose frame rate changes as it plays (phones and screen recorders do that): taken frame by frame, its moves would speed up and slow down, so renders use a steady copy at the rate it keeps up all through (15 fps for one that films 30 but drops every other frame now and then; 24 at most), and its notes say so. A faster copy would show a frame twice wherever the video has a gap, then jump. Your video itself stays as it is.
  - **A video that skips.** A phone or screen recorder that can't keep up leaves frames out, and sometimes a frame flashes black. The clip copies both: the moves hitch, and the black flashes too. When there are more than a few missing frames, or a black flash, the notes say so (*⚠️ It skips: 85 frames are missing and it flashes black at 0.3s*) with **✨ Smooth it**: it swaps in a copy at a steady 24 fps with the black frames taken out and the gaps filled with frames worked out from the ones around them. Watch it before you render: fast moves, hands crossing the face or a cut can smear a little in the filled-in frames, and the clip would copy that too. It takes a few seconds for each second of video, and a video bigger than 1280 pixels across is made that size first (Wan Animate 2 works at 720p at most). Black flashes are looked for in videos up to 3 minutes long.
  - **Phone videos (H.265/HEVC)** often don't play in the browser. ComfyUI uses them as they are; for the page, Prompt Maker makes a small upright preview, so you still see it, Aspect still matches it, and the Brain still sees the moves. The preview, the steady copy for rendering, ✨ Smooth it and the crop need [ffmpeg](https://ffmpeg.org) on this computer (most Linux systems have it). Without it, the video still renders; the Brain then goes by your theme for the moves.
- **Your idea The theme** says where the character is and from where the camera sees it: *"on a rooftop at dusk, low angle, three-quarter view"*. Leave it empty and the Brain picks a setting that suits the character.

**What the Brain writes.** The prompt is in Wan Animate 2's own format: a `Character appearance description:` line (looks only: no actions or emotions), a `Background description:` line (the place, the light, the camera), and a `Motion:` line naming the moves. A 👁 vision Brain sees your character and a **contact sheet of the motion video** (6 frames in order, with their times), so it describes the character faithfully and names the motion from the video. A text-only Brain still works: it goes by your theme.

**Rendering it.** In Fine-tune → Rendering, click **＋ Add workflow**. **⭐ ComfyUI's templates for Wan Animate 2** come first, straight from your ComfyUI (update ComfyUI if they're missing):

| Template | What it does |
|---|---|
| **Wan Animate 2: Motion Transfer** | The full model with the LightX2V LoRA (6 steps). It follows the whole motion video, however long, in 81-frame pieces. |
| **Wan Animate 2 Distilled: Motion Transfer** | The distilled model (10 steps). Also the built-in workflow. It makes 81 frames at a time and Prompt Maker chains them to follow the whole motion video. |

Prompt Maker sets them up for you: the look and setting go to the prompt, the **Motion** line to the pose prompt, your character to *Load Image*, the motion video to *Load Video*, and the size from Make it yours. It also **fixes a mistake in ComfyUI's template**: its pose window starts and ends at 0, which leaves the motion video unused; Prompt Maker sets the end to 1.0 and says so in the setup. The templates also save a side-by-side of the render and the motion video; Prompt Maker leaves that out, so only your render lands in the Library. While a long video renders in pieces, the progress line says which piece it's on (*piece 3 of 15*), and the percentage counts the whole render.

**How much of the video.** The clip follows the whole motion video. The Distilled template makes 81 frames (3.4 s at 24 fps) in one piece; Prompt Maker adds pieces like it, each carrying on from the last frame of the one before and reading the video from where that one stopped, and cuts the last piece to what's left. A long video takes a while (a minute of video is about 18 pieces), so use **✂️ Trim** in Add an image to pick the stretch you want. A workflow of your own that makes a fixed stretch and can't be chained: Fine-tune → Rendering says how much it makes, and which of your workflows does all of it.

Your own Wan Animate 2 (or SCAIL) workflows work too, from ComfyUI or a file. One that **renders in pieces** (copies of the same part, each making the next stretch of the video) gets the same prompt and size in every piece, and if it also saves its first piece on its own, only the full video is kept. The setup says so.

**Whose background.** A SCAIL 2 workflow can keep either background, and Add an image shows a **Background** choice for it, under your motion video: **🖼️ From your picture** brings your picture to life (its character moves like the person in your video, its background stays), and **🎬 From your video** puts your character in place of the person in your video (the video's background stays). It starts at the workflow's own setting (a *character replacement* workflow keeps the video's), and your pick stays with the workflow. (Wan Animate 2's own templates keep neither: their background comes from the prompt's *Background description* line.)

**Any length.** A workflow built as a chain of pieces (SCAIL 2's *Base* + *Extend*: 81 frames each, every next piece carrying on from the last 5 frames of the one before) makes only as much as it has pieces, about 6.5 s for two. Prompt Maker adds pieces like the last one, as many as your motion video (or the part you trimmed) needs: a 48 s clip at 24 fps takes 16. Each new piece carries on from the one before, they're all joined into one video, and the model and LoRAs are loaded once for all of them. Up to 50 pieces (about 2½ minutes at 24 fps).

**Long videos say how far they are.** A video made in pieces shows which piece it is on (*piece 2 of 5*) and one percentage for the whole render, instead of jumping to 100% with every step. The size shown for a render is the size it really came out at. If the motion video's sound is shorter than the video, the video keeps its full length and the rest is silent.

**Long videos don't run out of memory.** ComfyUI saves each piece as its own short video, and Prompt Maker joins them into one, with your motion video's sound (the progress line says *Joining the pieces into one video…*). Joined inside ComfyUI instead, a long video needs a lot of memory all at once right at the end (13 GB more for 35 pieces), and ComfyUI could be shut down for running out of memory just as the render finished. Joining needs ffmpeg; on a computer without it, ComfyUI joins the pieces as before.

**Models it needs.** Each template needs five model files in ComfyUI (the Wan Animate 2 model, a LoRA, the text encoder, a CLIP vision model and the VAE). If your ComfyUI lacks one, Fine-tune → Rendering names it and where it goes, with **⬇ Download** (see [Missing models](#missing-models)). A file that sits in a subfolder (`checkpoints/wan-2.1/sam3.1….safetensors` where the workflow says `sam3.1….safetensors`) is found there on its own.

The setup's **🎛️ Sampler** settings add Wan Animate 2's own controls:

| Setting | What it does |
|---|---|
| **Pose strength** | How strongly the motion video drives the moves. 1 is as trained; lower loosens it, higher follows it harder. |
| **Pose start / Pose end** | When, in the sampling steps (0–1), the motion video counts. An end around 0.7 keeps the moves but loosens fine detail. |
| **Character strength** | How closely the character keeps the image's look. Below 1 lets the prompt restyle it (a new outfit); above 1 holds it tighter. |

**From a render.** In the lightbox, **🧍 Animate as a character** sends a still to Wan Animate 2 as the character, and **🕺 Use as motion video** sends a video render as the moves. A chain can do it too: a **Then** step on Wan Animate 2 uses the still before it as the 🧍 *character* and the motion video in Add an image.

The motion video is kept with the take (Saved prompts puts it back), and deleting the Saved prompts card deletes it, here and in ComfyUI.

### ✦ The assistant

<img src="screenshots/ask.jpg" alt="The optional Assistant panel beside the Library, ready to help with your artwork" width="900">

Your creative partner, ready when you need it: **✦ Ask** in the top bar (or **Ctrl+K**) opens or closes it. It starts closed and remembers your choice. The page takes the room beside the panel; when Create becomes one column, **Create / Results** keeps either workspace one click away. The top bar's menus (Brain, 🎨 Rendering) open over it. It runs on your **Brain** (the same LM Studio model, so it stays offline):

- **As big as you like.** Drag the panel's left edge to make it wider or narrower, as far as the whole window; **⤢** in its header fills the window in one click, and **⤡** puts it back at the side. The message box grows as you write, and dragging the little bar above it makes it as tall as you want. A double click on either edge goes back to normal. Your sizes are remembered.
- **Ask what it thinks.** *"Which of these renders do you like better?"*, *"Should the princess be in the high tower or the dungeon?"*, *"Based on this prompt, what aspect ratio should it be?"* It gives a real opinion with a reason, and offers to act on it.
- **It sees.** It looks at renders (and frames of videos), the image in step 3, the lightbox, 🎞 Your renders, the Library, and pictures and videos in any folder on your computer. The chat shows a 👁 strip of what it looked at. Seeing needs a 👁 vision Brain; the pictures are never saved, only their names.
- **Show it a picture.** Paste a picture into the message box (or drop one on it): it shows above the box until you send, with ✕ to take it out, and goes with your message (*"what do you think of this?"*, *"set up a shot like this one"*). Up to 8 at a time; shrunk to 768 px for the Brain.
- **📋 Copy any reply.** Every reply has a copy button in its corner.
- **It follows ✍️ your own prompt.** While that switch (Your idea) is on, what the assistant puts in Your idea is sent word for word and rendered, the same as when you click; it knows this, and only you can switch it.
- **It finds your work.** *"Check out the renders of the woman walking around her apartment"*: it searches every render you ever made by the words of its prompt (typos are fine) instead of only the newest. *"They're in my renderings folder"*: it finds a folder by its name or one close to it ("renderings" finds "renders"), first Prompt Maker's own renders folder and ComfyUI's output, then anywhere in your home folder and on your other drives (USB sticks, a second disk). It can look for any file or folder by name too, and looks before it asks you where something is.
- **💻 Let it use your computer (opt-in).** Switch on **Settings → ✦ Assistant → 💻 Let the assistant use my computer** and click **Save settings**, and it can also work outside Prompt Maker: run programs and commands (*"open these in GIMP"*, *"make a folder Best of October and copy my excellent renders into it"*), and read and write any file. It doesn't ask each time, except before anything that may delete, move, copy over or replace a file, however the command is written (`/bin/rm`, inside `bash -c "…"`, `> file`, code handed to Python or PowerShell), and before a command that talks to Prompt Maker itself: it shows you the command and waits for **▶ Run it**. Off by default; only you can switch it (the assistant can't press that switch), and only the app on this computer can use it.
- **It knows what you're looking at:** the takes on screen (their full text), the render open in the lightbox, this session's runs and their ratings, renders in progress.
- **Tell it what to make.** *"Set up a 9:16 Krea shot of a surfer at golden hour, 2 takes, film grain LoRA at 0.6, then render them."* Or *"use seconds 12 to 15 of the motion video and crop its black bars."*
  - It runs the app with the same controls you have: model, theme, dials, workflow, sampler settings (steps, CFG, sampler, scheduler, denoise), LoRAs, seed, takes, renders, refining, animating, motion videos (trimmed, cropped, 24 fps, smoothed) and characters (Wan Animate 2), chains, Saved prompts, playbooks, ratings, the lightbox, cancelling renders, the Brain, and settings (thinking, top-p, max tokens, ComfyUI cleanup).
  - **And anything else on screen.** It reads what the app is showing (every page, dialog, fold and setting) and presses, types and picks there like you do: *"make a batch called Hero shots, 6 images, a different prompt each"*, *"add my ComfyUI workflow z_image_base to Krea as a second workflow"*, *"set the LM Studio address and save"*, *"start ComfyUI"*. Pressing anything that deletes or removes asks you first.
  - **It picks the best for you.** *"Pick the best render for a winter poster and use it as the reference"*: it looks at them, says which and why, and puts it in Add an image (as a reference, the first frame of a video, or the character).
  - Each step shows in the chat ("✓ Model → Krea 2 RAW") and on screen.
  - **■ Stop** or **Esc** stops it.
- **🗂 Give it long jobs.** *"Use the 4 pictures in folder ABC to do 2 takes each, the first with low temperature, the second with high. Skip any problems and log them for me to review later."*
  - **Jobs judge as they go.** A job can pick the best of what it has made so far and carry it on (animate it, or make it the character), and change sampler settings between renders. *"Generate 8 images with Krea of a woman in a noir coffee shop, a different prompt each, same seed. Then pick the best for 'a stranger sits down next to her' and make 4 MiniMax videos of it, steps from 20 down to 10."* becomes one job: 8 stills, the pick, then the video at 20, 17, 13 and 10 steps.
  - **🎬 Edit / join.** **Edit / join N videos** opens the videos you selected (or else the ones shown, in their order) as a film in the **[Video editor](#the-video-editor)**. The assistant and jobs can also join whole videos directly: *"join the videos shown"*, or `join_videos` as a job's last step takes the best video of each run (the highest rated, else the newest), in the runs' order.
  - **Jobs rate while you sleep.** A pick can also rate the winner (★ to 💎), and look only at what the current run made, so every scene of a job gets its own best. *"…and rate every video of each run for 'her face matches the still, the sign is spelled right'"* rates each render of the run ★ pretty good, ★★ very good or ★★★ excellent, and hides a clear failure (a warped face, garbled text) from 🎞 Your renders: nothing is deleted, the hidden filter shows it again, and the log says why. Renders you rated yourself keep your rating. The Brain sees a video as a few still frames, so it can't judge sound or lip sync. It works in chat too: *"rate the renders from the Promo job"*.
  - It looks in the folder (a full path, `~/…`, or just its name, found anywhere in your home folder or on your other drives), plans the job, and starts it. The job then runs **on its own**, one item after another, while you do other things. Its tools don't pull you back to Create.
  - Anything that fails is **skipped and logged**, and the job goes on. If the same thing fails 3 times in a row (LM Studio off, ComfyUI down…), it pauses so you can fix that first.
  - **🗂 Job** in the top bar shows progress (item 3 of 8). On Create, a strip says a job is using the page: changes you make there go into it. You can leave Create and come back any time: the job's steps don't pull you back, and the **Create** tab always answers your click.
  - The **Jobs** page has each job's log: ✓ done or ⏭ skipped (with why), the picture (click it to look closer), **👁 View** for what it rendered and **↗ Open** to bring it onto Create. **Only the skipped ones** filters the log, and **↻ Retry skipped** tries them again. You can **⏸ Pause** (after the current item), **■ Stop now**, **▶ Resume** or **🗑 Remove** (what the job made stays in Saved prompts).
  - Jobs survive reloads: each step is saved. If the page reloads or closes mid-job, the job pauses, the item it was on is marked to check, and a toast offers **Resume**.
  - Ask *"how did the job go?"* and it tells you what was done and what was skipped, and why. Once you've seen a finished job's log, the pill goes away; **🗂** in the assistant panel opens the Jobs page any time.
- **It keeps working in a long session.** Only the newest pictures it looked at are kept in the conversation, so asking it to look at renders many times doesn't make the conversation too big to send. A long file or command output keeps its start and its end. If it runs out of room in the middle of a step, it says so (*say "go on"*) instead of showing half a step as text.
- **Scenes become a shot list you check before it runs.** A request about scenes (*job: 1. a voice, Sarah… 2. scene 1 on Krea 2 RAW t2i: a woman in a cabin typing, 4 takes 1 render each, the best one animated on LTX 2.3 i2v 3. scene 2 on Krea 2 Character with scene 1's still as the person… Sarah says "…" 4. join them*) is not written as free steps by the Brain: the Brain only fills in the slots of a fixed shape, one per scene (the still's model, what's in the picture, takes, renders of each, which earlier scene's still is the person to keep; what makes a still the best; the video's model, what happens, how long, which still is its first frame or which earlier scene's video it carries on from (its last frame is this one's first: the same shot going on, with no new still and no person to keep; keep the person instead when the place or the angle changes), the spoken line and its voice), plus a voice to make first and whether to join the videos at the end (a join a Brain writes as an empty last scene, *Join all five*, is taken as that, not sent back). The app writes the steps itself from those slots, so a scene can't lose its video, its model or its voice to a Brain that drifts; it picks, per scene, a workflow of the model that takes just what the scene gives it (the person alone on *Krea 2 Character: same person, new picture*, not the two-picture *into your picture*, even if that one is picked on Create; a workflow that needs no picture for a still made from words alone), keeping your pick when it fits; and it checks the list against your words before anything runs: a still without its takes, a video without its length, a line on a model that can't speak (only a model whose workflow takes a sound file, like MiniMax H3 i2v, can), a line with no voice, a person taken from a scene that comes later, or a model you named that isn't on the list, all send the list back to the Brain to fix. The list then appears on 🗂 Jobs as a form: every slot is a field you can change (a model menu, the takes, the seconds, the line, who says it; **＋ Add a scene**, **✕ Remove**), and **▶ Run** starts it from the form as it stands, with the same checks. Nothing runs until you press Run. Above Run, the form says about how long the rendering will take on this computer, going by your last renders on each model (for a video, by the seconds of clip: a 10 s clip takes about twice a 5 s one); it follows your changes to takes, renders, seconds and models, and a model nothing has rendered on here yet isn't counted, which the line says. The voice and the Brain's picks come on top, usually a minute or two. **Check each shot list before it runs** at the top of 🗂 Jobs turns that off for lists you paste and walk away from: they start at once, trusting the checks. The chat shows the list in plain words either way.
- **Other rules become a job sheet.** Working through a folder of pictures, or trying settings, is a job of free steps: every number in your words goes on the sheet (how many takes each step writes, how many renders of each take), every video step says how long its clip is, the model you name is the model. The app checks the sheet and sends it back to the Brain when it leaves out how many takes a step writes or how long a video step is, covers fewer steps than you numbered (a job can't be added to once started), or never uses a model you named; a sheet with scenes on it (a still to animate, a voice, a line, a join) is sent back to be made as a shot list. The take count stays as last set otherwise, which is how an earlier *4 takes* used to leak into a later *1 take*. With auto-render on for a model, Generate renders the takes itself and the sheet's *render* step waits for those and counts them, rendering more only if the sheet asks for more; a pick or a judgement in a job waits for the job's renders still in flight. The chat shows the sheet in plain words when the job starts, so you see the numbers at once; the job itself runs on 🗂 Jobs.
- **It does only what you asked.** It rates a render only when you ask for a rating or a judgement; picking the best doesn't rate it. It keeps the model you name; when you name none it picks one that is ready (it's told which workflows need setup: missing model files) and says which. When a workflow can't render, it says what's missing and asks, instead of trying workflow after workflow.
- **Long tasks in the chat start with a plan.** For a task that takes more than a few steps but isn't a job, it writes a short to-do list first and ticks the steps off as it goes, so it doesn't rethink the whole task every turn. The list sits as one line at the top of the chat (**📋 Step 3 of 6** and what that step is); click the line to see the whole list. When every step is ticked it says so and the line goes away. (A thinking Brain thinks a little less while it has a plan.)
- **It uses the Brain in the top bar, with enough room.** The assistant sends its instructions and all its tools along with every message, about 14,000 tokens, so a Brain on **Automatic** context length is loaded with 32,768 if it and the graphics card can take it. If the Brain doesn't load, or an answer breaks off halfway, the chat says so and what to do. After you've shown it pictures you can go on with a Brain that can't see: it's told a picture was there.
- **When the chat gets long, earlier steps fold into a note.** Before each turn it checks how much the Brain has room for (the context length the model was loaded with in LM Studio, shown on **Brains**). First the details of older steps go, keeping one line each; then the oldest part of the conversation is folded into a short progress note (what you asked, what was done and found, what's left), written by the Brain, and the chat shows *🗜 Earlier steps were folded into a short note to make room*. Your request is kept word for word, and the app adds its own record of what each tool reported (*✓ Wrote 4 takes*, *✓ Rendered 4 files*, *⚠️ …*), so a step that was done can't be lost in the note and redone. The saved conversation shrinks the same way. If LM Studio still answers that the conversation doesn't fit, it folds once more and asks again before telling you.
- **One step at a time.** When a step it asked for fails (a render it couldn't put in step 3, a model name that fits two models), the rest of that step is not run: it looks at what the app holds and goes on from there, instead of generating with the wrong picture. A model name that fits two models ("Krea 2") is an error, not a guess, unless one of them is the model on Create.
- **Videos are asked first.** In a chat, it may start a couple of video renders on its own; more than that in one turn (a third one, four takes of MiniMax, rendering again what auto-render already started) it asks you on screen: **▶ Go ahead** or **No**. Many renders belong in a job, which never asks. It is told when auto-render already rendered the takes it wrote, so it doesn't render them twice.
- **It stops when it goes in circles.** If it asks the app the same thing three times and gets the same answer each time (it says "let me click it" and only looks at the screen again), the turn stops and the chat says so: *⚠️ Stopped: the assistant asked the app the same thing three times…*. The second time, the answer already tells it to do something else. Say what to do next, or do it yourself on the page. Waiting and checking a job are meant to repeat and never stop a turn.
- **The chat is saved as it goes**, after each step, so a long turn (renders that take an hour) leaves its log even if the page closes in the middle.
- **Deleting asks you first.** It can delete a prompt or a render when you ask, but only after you click **🗑 Delete** in the chat; **Keep it** says no. Any button that asks **Sure?** (↺ Reset to built-in, ■ Stop everything, clearing the line…) is yours to answer too: it asks you in the chat before the second press. A ☁️ cloud Brain still asks you before it's used, and only you can answer that question: the assistant doesn't get its buttons, so it can't click **OK, use it** or **Don't ask again** for you.

The conversation is kept in your data folder; 🧹 clears it. It works best with a model that supports tool calling and vision (Qwen 3/3.5/3.6 VL, Gemma 3+, Llama 3.2 Vision).

Some community fine-tunes come with a chat template that LM Studio can't fill in once the app's controls are sent along ("Error rendering prompt with jinja template"). The assistant handles those on its own: it describes the controls to the Brain in writing instead and reads back what the Brain asks for, so nothing needs changing in LM Studio. It remembers which Brains need this, so only the very first question to such a Brain takes a moment longer, and it reads what they write even when it comes out a little off (in a code block, several steps at once, Gemma's own notation).

### Refine and versions

- Type a change in **Tweak it…** and press Enter, or tap a chip like ✂️ *Shorter*, 🎞️ *More cinematic* or ⚡ *More dynamic motion*. The box empties as soon as you send it, ready for your next change; the take says what it is working on. A change that didn't go through (you stopped it, or something failed) comes back into the box.
- **🕘 Changes** keeps every change you asked for. Once a take has one, the line under its prompt shows **🕘 3 changes**; click it for the list: every change this take got, typed, from a chip or from 🔁 All takes, the latest first, each with the version it made (*v3 · add a dog*). Click one to see that version again. The list stays with the saved prompt, so it is there when you open it again.
- **The same change for every take:** with two or more takes, the **🔁 All 4 takes** bar above them takes one change ("give her a red umbrella") and refines each take with it, one after the other. Each take gets it as its own new version (and its own render, if auto-render is on). ■ Stop ends it; takes already done keep the change.
- **Tweak while it's still writing.** The *Tweak it…* boxes (and 🔁 All takes) are never locked: type or paste your change while a prompt is being written, a batch renders or a chain runs, and press Enter. The tweak is *lined up* (its box gets a dashed edge) and runs as soon as what's cooking is done, before the next prompt waiting in line. It's written by the Brain that was picked when you pressed Enter, whichever one you pick meanwhile. **✕ Take it out** in the toast cancels it. A take still being written can get a tweak too: it runs once the take is there.
- Every refine adds a version. Page through them with **‹ ›**.
- You can edit a prompt by hand. Click **💾 Save edit**, or page away and it's saved automatically. An edit that isn't saved yet stays with its take, also after a reload: Prompt Maker offers to open it again. With the same prompt open in two windows, each window keeps its own change. If a save fails, your words stay in the box and nothing is rendered from the old ones.
- **＋ Add a take** (above the takes) writes one more for the set: the same idea, picture, look, line and dials, different from the takes already there. It lands at the end, numbered on, and is saved on the same card.
- **🗑 on a take** deletes that take and its renders (the same warning as a deleted card; afterwards it asks *Sure?* on the take itself). The other takes keep their order. Deleting the last take deletes the card. **🗑 Delete all N takes**, at the top of the takes, deletes the whole set at once (its card in Saved prompts, with every render), with **Sure?** first and 8 seconds of **↶ Undo**. A take that is still rendering is cancelled first.
- **Stop** (■ or `Esc`) cancels a run but keeps any takes that already finished. Runs waiting in line (see [Queue](#create)) carry on.

### Make it again from a picture or video

Most pictures and videos made with ComfyUI keep how they were made inside the file, and so do A1111's, Forge's and many on Civitai: the prompt, the model, the LoRAs and their strengths, the seed, the size and the sampler settings. Drop one on Create (or **browse** for it in Add an image, whose file dialog lists videos too) and Prompt Maker reads it, on your computer, before anything else:

- **A picture** comes in as usual, with **📜 Recipe inside** on it. Click it to see what the file says, then **Use this recipe**.
- **A video** asks first: **Use this recipe**, **Use as a motion video** (for character animation), or **Not now**.

**How this was made** shows what comes in, and **Use this recipe** puts it on Create:

- **The model and workflow:** the workflow of yours that loads the same model file (the very workflow it was made with, when it's yours).
- **The prompt**, word for word: **✍️ Use my own prompt, word for word** is switched on. A1111's `<lora:…>` tags are taken out of the words and become LoRAs.
- **The LoRAs** at their strengths, under Fine-tune → Rendering: the workflow's own on or off as they were, the others added. A LoRA your ComfyUI doesn't have is named and left out.
- **The seed**, kept fixed so it comes out the same (🔒 in Fine-tune → Rendering; set it back to new each time there).
- **The size** (or shape), the **length** of a video, and the sampler settings (steps, CFG, sampler, scheduler) where your workflow has the same ones.
- **The picture it began from** (picture-to-video, image editing), when it was one of yours and is still in your data folder; otherwise it says so, and you add that picture in step ①.

The picture you dropped only carried the recipe, so it's taken out of step ①. Made with a model none of your workflows load? Its prompt and size still come in; its LoRAs and settings belong to that model, so they're left out and it says so. On a model that takes no picture (video from words), a dropped picture's recipe still opens. Your own renders are quicker to reopen from Saved prompts or the Library, which keep everything about them.

### Saved prompts

**Prompts** in the top bar. Every prompt you write is saved automatically:

- **Each card shows its whole picture or video**, uncropped, small enough to see many at once. When several prompts start with the same words (a pasted template, "For the target video, at 0.00 seconds…"), the title skips them and starts at the word where they differ, after an "…"; hover it for the start.

- **Find things:** search themes and prompts, filter by model, or show only **Bookmarks**. The bookmark saves a prompt for reuse; stars in Library rate artwork.
- **Pick up where you left off:** click a card to reopen it exactly as it was made: model, theme, image and its role, aspect, resolution, duration, length, temperature, takes and batch, plus how it was rendered (workflow, renders per take, seed and seed mode, LoRAs and their strengths, sampler settings). Keep refining, or write and render again the same way. The card that's open on Create is ringed in Saved prompts, which scrolls to it.
- **Delete several at once.** **Ctrl**-click (**⌘** on a Mac) the cards, **Shift**-click to take every card up to the one you click, or drag a box across them from an empty spot (or with **Ctrl** held, from a card). Picked cards get a ✓ and a bar at the bottom says how many; **🗑 Delete** (twice: *Sure?*) or the **Delete** key deletes them all the way one Delete does, with one **↶ Undo** for all of them during the 8 seconds. **Esc**, **✕** or a click on an empty spot lets go; **Select all** (beside the search) or **Ctrl + A** picks every card shown, no click into the list needed. Once a card is picked, a drag from any card draws the box too. To delete all of it at once, use **Settings → Data & updates → 🗑 Delete everything**. With the **🛡 DoD wipe** on in that card, Prompt Maker writes over files three or seven times and checks the last pass before deleting them (see [Deleting for good](#deleting-for-good)).
- **Delete gives you a few seconds to undo.** The first time, **Delete** opens **Delete this card?**, which says what goes; tick **Don't show this again** and from then on it's **Delete**, then **Sure?** (**Settings → Data & updates → Show it again** brings the warning back) (it says so when rated renders go too; a double click only asks, it doesn't confirm). Either way the card stays in place, dimmed, for 8 seconds with **↶ Undo** on it and in the toast, both counting down the seconds left; a render deleted from the full-screen view works the same way: the render is greyed out wherever it shows (the full-screen view, 🎞 Your renders, the Library, its take), with the seconds left and **↶ Undo** on it. After that, or when you close the page, it goes to **🗑 Recently deleted** (see [Recently deleted](#recently-deleted)), whole, for up to 30 days. When it goes for good, so do its prompts, its input image and motion video (unless another card, or a prompt waiting in line or being written, uses the same one), the clip of its spoken line, and its renders, along with ComfyUI's copies: the files in its output folder, the image and clip uploaded to its input folder, and the job (with your prompt in it) in ComfyUI's history. A render you made yourself in ComfyUI with the same prompt is yours and stays. Quotes of it in the assistant chat and in jobs become "[deleted]". A video made from a deleted still keeps its own frame but loses the link and the still's prompt. On start-up, Prompt Maker also removes any render, image or video no Saved prompts card uses anymore; a picture or motion video still waiting in the Create form is never one of them.

### Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl` / `⌘` + `Enter` | The main button: write the prompt or make the image or video (while one is cooking: queue the next) |
| `Tab` (first press) | **Skip to your results**: jumps past the steps |
| `←` `→` on the model cards | Move between models (they are one Tab stop) |
| `Esc` | Stop the current run (when a dialog, a menu or the assistant has it, it only closes that) |
| `Enter` (in *Tweak it…*) | Refine that take (in 🔁 All takes: every take); while something cooks, it lines up |
| `Ctrl` / `⌘` + `V` | Paste an image |
| `Ctrl` / `⌘` + `K` | Open or close the assistant |
| `←` `→` (full-screen view) | The render before or after |
| `0` `1` `2` `3` `4` (full-screen view) | Rate it 💀, ★, ★★, ★★★ or 💎. Press the same key again to clear the rating. |
| `Shift` + `←` `→` on a render card | Move the card in 🎞 Your renders or the Library |
| `Ctrl` / `⌘` + click, `Shift` + click on a render card | Pick several in 🎞 Your renders, the Library or Saved prompts; `Delete` deletes them (8 s to undo), `Esc` lets go |

## Rendering with ComfyUI (optional)

Prompt Maker is great on its own. If you run [ComfyUI](https://github.com/comfyanonymous/ComfyUI), it can also **render** your prompts, using your own workflows on your own GPU.

### 1. Attach a workflow to a model

**Every built-in model already has one.** The first time you open Prompt Maker, each built-in model gets every workflow that comes with it (listed below), so you can **▶ Render** right away; Fine-tune → Rendering offers **⬇ Download** for any model file ComfyUI doesn't have yet. A workflow that arrives with an update is added the same way, next to the ones you have. Each is added once: delete it and it stays gone (**＋ Add workflow → 🎁 Comes with Prompt Maker** brings it back).

**To use your own instead**, add it as below: a workflow you add is the one the model uses from then on, and the picker in Fine-tune → Rendering (or on the take) switches between them.

| Model | The workflow that comes with it |
|---|---|
| **Krea 2 RAW** | Text to image: Krea 2 RAW with Krea's turbo LoRA, 12 steps, about 1.5 megapixels. |
| **Krea 2 RAW Edit** | Image to image: the same, starting from your picture. |
| **Z-Image Turbo** | Text to image: ComfyUI's Z-Image Turbo template, 8 steps, no guidance. |
| **Z-Image** | Text to image: ComfyUI's Z-Image template at 30 steps and CFG 4 (the makers advise 28 to 50 steps and CFG 3 to 5), with an empty negative prompt. It shares its text encoder and VAE with Turbo, so only the model itself (12.3 GB) is extra. On an RTX PRO 6000 a one-megapixel picture takes about 11 seconds (Turbo: 2), one of four megapixels 73. |
| **Qwen Image Edit** | ComfyUI's Qwen Image Edit 2509 template with its Lightning LoRA, 4 steps; the result keeps your picture's size. Two more optional slots take pictures to bring into it (a product, a person, a style). |
| **Krea 2 Character** | Krea 2 Turbo with the Krea 2 Identity Edit LoRA v1.2, 10 steps ([more](#same-person-every-render)). Needs the comfyui-krea2edit nodes (one click: **⬇ Install comfyui-krea2edit**). A second one, **Krea 2 Character: into your picture**, takes two pictures: the **Place** (the picture the person goes into: its setting, light and framing stay) and the **Person**. |
| **LTX 2.3** | ComfyUI's LTX 2.3 image-to-video template: two passes with the distilled LoRA and a 2× upscale, with sound. Its own prompt writer is taken out, so your prompt is used as written. |
| **LTX 2.3: video from words** | The same, from ComfyUI's text-to-video template: the clip comes from your prompt alone, no picture. |
| **MiniMax H3** | ComfyUI's MiniMax H3 image-to-video template, 20 steps, with sound (its optional turbo LoRA left out), plus a Load Audio → Add Guide pair for a [🎙 spoken line](#voices); without a line those two nodes are left out. |
| **MiniMax H3: video from words** | ComfyUI's MiniMax H3 text-to-video template, 20 steps, with sound and the same 🎙 pair: no picture needed. |
| **MiniMax H3 Reference** | ComfyUI's MiniMax H3 reference-to-video template, 20 steps, with sound. An optional second slot takes another picture of the same person, so the likeness holds, and up to 7 more bring in other people, things or places (9 pictures in all, the most the model takes). |
| **MiniMax H3 360 Orbit** | MiniMax H3's first-and-last-frame model with Pablo Dawson's 360 Orbit LoRA, your picture as both frames: 28 steps, 768×768 and 3 s as the LoRA was trained, silent. |
| **MiniMax H3 Image** | ComfyUI's MiniMax H3 Image text-to-image template without its prompt enhancer (the Brain writes the prompt): 6 steps, no negative prompt, 4 megapixels to start. A size under 16 megapixels is drawn on a 16-megapixel canvas of the same shape and shrunk to your size after (lanczos, as MiniMax's own pipeline does): below its best size the model loses track of space, with people standing inside tables and furniture floating. That needs about 2 GB more graphics memory and a few seconds, so it happens on a card with 32 GB or more; a smaller card, or one ComfyUI can't measure, draws on a 4-megapixel canvas instead. Needs ComfyUI 0.45.0 or newer (one click: **⬆ Update ComfyUI**). |
| **MiniMax H3 Image Edit** | ComfyUI's MiniMax H3 Image edit template, the same way: your picture scaled to 4 megapixels, and up to 15 more optional slots for pictures to bring in (`<Picture 2>` to `<Picture 16>`, the most the model takes). Same ComfyUI version. |
| **FLUX 3 Klein Base** | Three text-to-image workflows from ComfyUI's template, one per weights file: INT8 ConvRot, BF16 and NVFP4 (for Blackwell cards). 50 steps, CFG 3.5. A fourth, **Fast**, uses BFL's step-distilled FLUX 3 Klein (its own INT8 file, 5.8 GB; same text encoder and VAE): 16 steps, CFG 1, about a third of the time (about 2.5 s a picture against 8 on an RTX PRO 6000). Use it to try ideas quickly; Base is the full model. |
| **Nemotron Image** | NVIDIA's Nemotron-Labs-Image-30B-A3B at NVIDIA's settings (temperature 0.9, about one megapixel, no negative prompt), with a live preview as the rows are drawn. Three workflows, one per model file from PedroMarinhoDev's ComfyUI conversion: **4-bit** (22.7 GB, fits a 24 GB card), **8-bit** (35.5 GB, within NVIDIA's own rounding of the full model) and **Full** (65.3 GB, NVIDIA's bf16 weights; fast with 80 GB or more of graphics memory, about 25 s a picture on an RTX PRO 6000, about 4 minutes on a 24 GB card). Needs the ComfyUI-Nemotron-Image nodes (one click: **⬇ Install ComfyUI-Nemotron-Image**). NVIDIA's license allows non-commercial use only. |
| **MOSS Image** | ComfyUI's MOSS Image text-to-image template (OpenMOSS's SFT model) without its prompt enhancer (the Brain writes the prompt): 25 steps, CFG 2.5, ER SDE, skip layer guidance on, no negative prompt. Two workflows, one per set of files from Comfy-Org's repackage: **8-bit** (13 GB of files, about 11 GB of graphics memory; about 7 s a picture on an RTX PRO 6000) and **Full** (the model and its text encoder unrounded, 30 GB of files). Needs ComfyUI 0.43.0 or newer (one click: **⬆ Update ComfyUI**). Apache 2.0: paid work is fine. |
| **MOSS Image Pose** | Makes one picture at the size of the stick figure sent from [Pose](#pose). It starts with **MOSS SFT 8-bit**, thedeoxen's pose LoRA at strength 1.0, 30 steps, CFG 4, Euler and the simple schedule. Choose another image model in **Fine-tune → Rendering**. All ten choices share the pose LoRA (about 290 MB) and the same picture decoder. Only the finished picture is saved. If ComfyUI is missing `TextEncodeMOSSImageEdit`, choose **⬆ Update ComfyUI**. |
| **Dirty-Moss** | Sateluco's fine-tune of MOSS Image for photos that look taken, at its maker's settings (25 steps, CFG 2.5, ER SDE, 1152×1440 to start), on the same graph with MOSS Image's text encoder and VAE. Four workflows, each named after the version whose file it loads: **V2 8-bit** and **V2 Full** (*Dirty-MossV2…* in ComfyUI's models folder), and **V1 8-bit** and **V1 Full** of the first version, which its maker keeps beside it (its files have no number in their name: *Dirty-Moss…*). The newest version is listed first, and it is the one the model starts with. The model file comes from Civitai, which asks for a free account ([⬇ Model files](#getting-the-model-files--model-files) connects it). Same ComfyUI version. |
| **Wan Animate 2** | ComfyUI's Wan Animate 2 Distilled template: your person, moving like the motion video, 10 steps. |

All but Krea 2 Character and Nemotron Image use only ComfyUI's own nodes.

1. Start ComfyUI as usual. Prompt Maker expects it at `http://127.0.0.1:8188`; change that in **Settings → ComfyUI**. No ComfyUI yet? See [Setting up ComfyUI](#setting-up-comfyui-one-click) below: one click installs it.
2. On **Create**, pick a model (say *Krea 2 RAW*) and click **＋ Add workflow** in Fine-tune → Rendering. (Or do it in **Models**, which lists every model's workflows.)
3. Choose where the workflow comes from:
   - **🎁 Comes with Prompt Maker** shows first: the workflow the app has for the model. Click it and it's set up: where the prompt and your picture go, the seed, the sampler. Fine-tune → Rendering offers **⬇ Download** for any of its model files you don't have (see [Missing models](#missing-models)). It shows even while ComfyUI is off.
   - **From ComfyUI** lists every workflow you've saved in ComfyUI. Click one. For some models (Wan Animate 2), **⭐ ComfyUI's own templates** for it come first: one click, and it's set up.
   - **Upload a file** accepts a saved workflow, an *Export (API)* file, or a workflow exported from Prompt Maker.
4. Check the **setup**. Prompt Maker reads the workflow and suggests where things go:

   | Slot | What Prompt Maker puts there |
   |---|---|
   | ✍️ **Prompt** | The take's prompt. It picks the text that feeds the sampler's *positive* input, never the negative. You can send it to several inputs. |
   | 🖼️ **Image** | The take's image, uploaded to ComfyUI (for image-to-image or image-to-video). |
   | 🕺 **Motion** | Character animation only: the take's `Motion:` line (Wan Animate 2's pose prompt). The rest of the take goes to ✍️ Prompt. |
   | 🎞️ **Video** | Character animation only: the take's motion video, uploaded to ComfyUI (a *Load Video* node). |
   | 📐 **Size** | Width and height from the take's resolution and aspect, rounded to a multiple of 8/16/32/64. An *aspect ratio* input gets its closest option. |
   | ⏱️ **Duration** | Seconds, or a frame count worked out from the frame rate (with 8n+1 or 4n+1 rounding for LTX and Wan-style models). |
   | 🎲 **Seed** | A fresh random seed every render, unless you lock it. |

   Anything you don't map stays exactly as the workflow has it. Add as many workflows per model as you like, for example a fast draft workflow and a slow hi-res one. If the workflow loads a model file your ComfyUI doesn't have, the setup says which (see [Missing models](#missing-models)).

5. Tune the **🎛️ Sampler** settings if you like. Prompt Maker shows the workflow's own **seed, steps, CFG, sampler and scheduler** (every sampler in it, two-stage ones included), plus Wan Animate 2's pose and character strengths, and lets you change any of them; **↺** puts a value back.
   - A **CFG of 1 is locked**, because distilled, turbo and lightning models need it. **🔒 unlock** is there if you really mean it.
   - Leave *New random seed every render* on, or turn it off to use a fixed seed.

**Changed a workflow in ComfyUI?** Prompt Maker renders from its own copy, saved when you added the workflow. When you save the workflow again in ComfyUI, Prompt Maker notices (next time you come back to its tab) and shows **↻ Changed in ComfyUI · Update** in Fine-tune → Rendering, on the take's render bar and in **Models**. One click pulls in the new version and keeps your setup: where the prompt goes, the size and seed slots, and your sampler tweaks. If a part of your setup no longer fits (say the prompt node was replaced), the setup opens so you can check it. **↻ Update from ComfyUI** in a workflow's setup does the same any time. Workflows you uploaded as files offer **↻ Update from a file** instead, and a workflow that came with the app offers **↻ Update to this version's**, for when a newer Prompt Maker brings a better one.

### 2. Render

**Fine-tune → Rendering** on the Create page is your control center:

- **Pick the workflow** your takes render with. Prompt Maker remembers it for each model. The model and workflow you used last are there again the next time you open it, also after **🗑 Delete everything**.
- **⚙ Edit** changes its name, inputs and sampler settings; under **Sampler & seed**, chips show what it will use (sampler, steps, CFG), and clicking them jumps to those settings. **＋** adds another workflow. **Delete workflow** is in the edit dialog.
- **Auto-render every new prompt** sends each new or refined take to ComfyUI as soon as it's written.
- **Renders per take** (×1–×4, just below) is how many renders each take gets on auto-render, each with its own seed, so 2 takes ×3 make 6 renders. Each take's 🎨 Render bar starts from it too. While you build a chain on the **Chains** page it is how many renders step 1 makes. It hides while a batch is picked (the batch says how many) and with ✍️ your own prompt (Takes is the count).
- The **Batches** page in the sidebar holds your saved batches, for images and videos alike. Each one stands on its own:
  - **a name** you give it, e.g. *Hero shots* or *Explore*,
  - **how many** images or videos (any number up to 50),
  - **🔁 One prompt** (one prompt, rendered that many times with a new seed each) or **🔀 A different prompt each** (that many different prompts, each rendered once).

  **Batch to make** picks what the main button does: no batch, one of your batches, or **all of them, one after another**. Each batch is its own run, with its own takes and its own Saved prompts entry, tagged 🎞 with its name (search Saved prompts by it). The button says what will happen and counts along while it renders. **✕ Turn off the batch**, just above that button, goes back to making only the takes you set, in one click (the batch stays saved, and **↶ Turn it back on** in the toast undoes it); it's there for a ready-made test too. **■ Stop** (or `Esc`) cancels the rest and keeps what finished. **✕** deletes a batch (**↶ Undo** puts it back where it was, and keeps any batch you made or changed in the meantime). While a batch renders, Saved prompts cards can't be opened on Create, so the batch always renders its own takes. While a batch is picked, it decides the number of takes; a chain (Then…) has its own takes and renders, so Batch hides while you build one.

#### Ready-made tests

<img src="screenshots/batch-tests.png" alt="The Batches page: Ready-made tests, with Every image model open: who writes the prompt, the models and, under each, its workflows to tick" width="900">

Under your batches, the **Batches** page has three tests that come with the app. Each compares one thing and keeps the rest the same. A test uses what **Create** shows when you start it: the idea, the pictures, the model, its workflow, the shape, size and duration, and the render settings (LoRAs, sampler settings). Click **Use on Create** on a test (or pick it under **Batch to make** in Fine-tune → Rendering), then press the main button on Create, which now says **Test 6 Brains** or **Test 4 models**.

- **🧠 Every Brain, one idea.** Each Brain writes a prompt from your idea, and every prompt is rendered. See which Brain writes best for the model you're on. **Brains in the test** lists them all, ticked; untick the ones to leave out. Brains you hid from the picker are not in it, a Brain that can't see is left out when you added a picture, and a cloud Brain takes part only once you allowed it always. **Takes** is how many prompts each Brain writes, **Renders per take** how many times each is rendered. Under each result in **Your renders** is the Brain that wrote it.
- **✍️ Who writes the prompt?** Both model tests below ask it:
  - **My exact words** sends what you typed as it is, with no Brain.
  - **A Brain: a new prompt for each model.** The Brain writes your idea again for every model, the way that model likes it. Tick **one** Brain, or **several** to have each of them write for every model: 3 models and 2 Brains make 6 prompts, and the main button says **Test 3 models × 2 Brains**.
  - **A Brain: one prompt, used on every model.** The Brain writes **once**, for the first model, and all the others get that same prompt, word for word. So the only thing that differs is the model. The card says which model it is written for: the one on **Create** when it takes part in the test, else the first in the list. With several Brains ticked, each writes one prompt and every model gets each of them. In **Saved prompts** the prompt keeps the name of the Brain that wrote it, with *the same prompt as for …*. If the first prompt can't be written, the others have nothing to use and the test says so; if only its render fails, the others still go on.
  - With a Brain writing, everything runs on one seed, the results of a model come one after another, and **Takes** and **Renders per take** count as in the Brain test. **With a picture on Create, every model you ticked still runs.** A Brain that can't see pictures writes from **Your idea** alone, and the card and the line above the main button say so; a workflow that works with a picture still gets it. To have the picture used for the words too, tick a Brain marked **👁 Sees pictures**, or click the button on the note, which does it for this test. Only when **Your idea** is empty is such a Brain left out: it has nothing to write from. Switch **✍️ Use my own prompt** off first: with it on, the test says so and doesn't start.
- **🎨 Every image model** (every video model, when Create is on one). With **My exact words**, what you typed in **Your idea** goes to each model word for word, with no Brain. You don't need **✍️ Use my own prompt, word for word** for this: the test sends your exact words whether it's on or off. **Choose models and workflows** lists every model with a workflow. A model with several (Dirty-Moss has one for each version, full and 8-bit) lists them under its name: tick the ones to compare, and each renders your prompt. It starts with the workflow picked on Create; the tick on the model itself takes all of its workflows or leaves the model out. Everything renders in the shape on Create and the size nearest the one on Create that it offers. **Takes** is how many each workflow makes (with ✍️ on, **Renders**). The card lists the models it runs on and the ones left out, with why: no workflow yet, a workflow that still needs files, a picture the model needs and you didn't add, or a model that only uses its own prompt.
- **☑ The models you choose.** The same test, for the models you tick on the card, with their workflows to tick under them. The ticks are kept, apart from those of the other test.

**Compare several versions of MOSS Image Pose.** Send your pose to Create, then open **Batches → The models you choose** and tick **MOSS Image Pose**. Tick **8-bit**, **Full** or both for **MOSS SFT**, **MOSS Base** or **Dirty-Moss V3**, **V2** and **V1**. These ten choices also appear under **Every image model → Choose models and workflows**. Each test starts with the version on Create and remembers your own ticks separately.

For the same words on every version, choose **My exact words** or **A Brain: one prompt, used on every model**. Click **Use on Create**, then start the test on Create. Each version uses the same pose and seed. Prompt Maker skips versions marked **needs a download**. To get a missing file, pick that version in [Fine-tune → Rendering → Image model](#pose) on Create.

<img src="screenshots/batch-pose.png" alt="Three of the ten MOSS Image Pose versions selected for a single prompt, with unavailable versions marked" width="900">

**One seed for the whole test**, so the results differ by Brain or by model and not by luck (a workflow whose seed you fixed keeps its own). Each Brain or model is its own Saved prompts entry, tagged 🎞 **Brain test** or **Model test** (search Saved prompts by it), and is written and rendered before the next one starts. The line above the main button counts along (*Brain 2/6*). If one can't finish (a Brain that runs out of room, a model whose render fails), the test carries on with the rest and says at the end which ones didn't finish and why. **■ Stop** (or `Esc`) ends the test and keeps what finished. A test can wait in line like anything else. Your ticks and the test you picked are remembered.

#### Your rating and note on a workflow

When a model has several workflows, it helps to remember which you like. On **Models & workflows**, each workflow has a **rating**, the same faces as a Brain's (😞 Poor, 😐 OK, 🙂 Good, 🤩 Wow), and **your note** (*great skin, slow*). The note saves when you leave the box. The face shows in front of the workflow's name wherever you pick one (Fine-tune → Rendering, on a take, in the ready-made tests), and the note under the menu in Fine-tune → Rendering. You can also rate the workflow while you look at a picture it made: in the full-screen viewer, beside **Workflow**. Both are for you alone: they stay when you edit or update the workflow, and an exported workflow leaves them out.

Every take also has a **🎨 Render** bar:

- **The workflow menu** chooses the model and workflow for this take. Open ⚙ to see its settings, then click **Render**. To use one workflow for several takes, use **Render selected takes** above them. The menu groups models by task and shows which ones need a picture or motion video.
- **⚙ This take's settings** opens every knob a render of this take uses, on the take itself: **Shape**, **Size** and **Duration** (Make it yours's as it is now, even changed after the prompt was written, unless you change them here; your own typed sizes are in the Size menu too, and picking one brings its shape; the recommended size for the shape comes first here too, when the maker publishes size guidance), the **Seed** (new each render, or fixed at a number), every sampler setting the workflow has (steps, CFG, sampler, scheduler, denoise…) and the LoRAs' switches and strengths (a LoRA you switch or change in Fine-tune → Rendering shows here at once; one you changed here stays as you set it). What you set here is this take's alone: Fine-tune → Rendering, the other takes and the workflow keep theirs, and the line under the bar says what the take has of its own (⚙ 9:16 · 1080×1920, own sampler settings…). **↺ Same as Fine-tune → Rendering** gives it all back. With a fixed seed and ×2 or more, the seed chip shows the seeds the renders use (🔒 Seeds 4242–4244): the first is your seed, each next one the seed after it, so they differ. A queued prompt, a batch or a chain renders at the size its prompt was written for. Picking another workflow for the take clears its own sampler, seed and LoRA settings (they belonged to the other one). ＋ Add LoRA and the workflow itself stay in Fine-tune → Rendering.
- **×1–×4**: render several at once, each with its own seed. It starts at **Renders per take** from Fine-tune → Rendering. (For more, use **Batch** in Fine-tune → Rendering.)
- **🎲 Random seed / 🔒 Seed**: the seed the take renders with (Fine-tune → Rendering's, or the take's own from ⚙); click it to change it for this take.
- **▶ Render**: live progress shows on the tile (queue position, node, step, %), with previews if ComfyUI was started with `--preview-method auto`. **✕** cancels.
- **Line up the next one right away.** You don't have to wait for a render to finish: pick another workflow in the menu and click **Render** again, as often as you like. Each render gets its own tile with the workflow's name on it. The one that's rendering shows its progress; the others have a dashed edge and say **⏳ In line** until the one before is done, then start by themselves. **✕** on a tile takes it out of the line. In **Render selected takes**, the line beside the button counts along (*🎨 1 rendering · ⏳ 2 in line*). 🎞 Your renders and the Rendering list in the top bar show the same.
- **A second graphics card takes the next one.** With GPU Routing on your ComfyUI (a second computer's graphics card, set up apart from Prompt Maker), a render lined up while this computer's card is busy (with a render, the Brain or a voice) starts on the other card right away, when that card can make it by itself. Its tile says **Rendering on** and the card's name. The other card makes one render at a time; the next ones for it wait in a line of their own. A render it can't make (a model too big for it, a video, or one that starts from your picture) waits for this computer's card as before. Nothing changes without GPU Routing. If renders stop going to the other card, look at **Second graphics card** in **Settings → Services** and click **▶ Connect**. If it says the other card isn't answering, check that the other computer is on and that ComfyUI and GPU Routing are running on both.
- **🎨 Render all** does every take in one go.
- **The bar over the takes stays in sight.** Render all, Copy all, Add a take and **Render selected takes** stay at the top while you scroll through long prompts (in a wide window).

Click any result to open the **lightbox**, where you can:
- rate it (the stars come first, right under the title) and read its prompt, seed, size and timing,
- watch a video with sound: it plays at the volume you left the last one at (or muted, if you muted it), so you set it once. In ⇆ Compare only the one on the right is heard,
- **⇆ Compare** it with another: it stays on the left while **← →** browse the others on the right, each with its own stars. **Pin on the left** moves the one on the right to the left, so you can work through a set and end with the best. **✕ Stop comparing** goes back to one at a time,
- **download** the file,
- **change the pose, sketch or scene** it was made from, and make it again with the same words and settings (see [Change the pose, sketch or scene of a finished picture](#change-the-pose-sketch-or-scene-of-a-finished-picture)),
- **render again** with a new seed. For a picture whose take isn't open on Create, **🎨 Render again…** opens the box described above for that one picture, so you can change its settings first,
- **🎬 Animate this** (see below), or **🖼️ use it as the input image** for your next prompt,
- or delete it.

### Setting up ComfyUI (one click)

<img src="screenshots/comfy-setup.png" alt="The Set up ComfyUI dialog: the graphics card with its driver, the Python it found, where ComfyUI goes, and the Set it up button" width="600">

Without a ComfyUI on this computer, **Settings → Services** shows **⬇ Set up ComfyUI**, and so does *ComfyUI isn't set up* in Fine-tune → Rendering on Create. One click, and Prompt Maker:

1. **Checks the computer**: your graphics card and its driver, and Python. An NVIDIA card without a driver gets **Install the driver** (Ubuntu's own driver tool, or Debian's package, behind the system's password prompt; then restart the computer; on Fedora and openSUSE it says how you add it yourself). Python's environment tool, when Ubuntu left it out, gets **Install it** the same way.
2. **Fetches ComfyUI** from GitHub into `ComfyUI/` in the data folder (or the folder under **Settings → ComfyUI**, or one you pick with **Change**; an existing folder must be empty, or ComfyUI's own).
3. **Makes its own Python environment** (`venv/` inside that folder), with [uv](https://docs.astral.sh/uv/) and Python 3.12 when uv is on the computer, else the system's Python. Nothing else on the computer is changed.
4. **Installs PyTorch for your card**: the CUDA build for NVIDIA (about 3 GB), the ROCm build for AMD (new, not yet tried on a real card), the small CPU build without a card.
5. **Installs ComfyUI's packages**, then **starts it** and points **Settings → ComfyUI** at it, so ▶ Start, ■ Stop and *Start ComfyUI along with it* work from then on.

Each step shows in plain words, with the last line of what runs under it and a bar while something downloads. Close the dialog and it goes on; Services shows how far it is. **✕ Stop** stops it, and a set-up that stopped (no internet, the laptop closed) **carries on from where it was** next time: what's done is skipped. Model files aren't part of it: when it's done, **⬇ Get the model files →** opens the list of what each model needs (see [Getting the model files](#getting-the-model-files--model-files)), and Fine-tune → Rendering offers **⬇ Download** for each file a workflow needs (see [Missing models](#missing-models)).

**On Windows** the same set-up runs with its own copy of Python: python.org's embeddable Python 3.12 unpacked into `python\` inside ComfyUI's folder (nothing registered with Windows, no other Python needed or touched), pip, then PyTorch from PyTorch's own index: the CUDA 13 build for an NVIDIA card (CUDA 12.6 on a driver older than the 580 series), the XPU build for Intel Arc (the Arc in Core Ultra chips too), the processor's build otherwise (AMD has no PyTorch for Windows). ComfyUI comes as GitHub's archive through Windows' own `tar`. The folder is `%LOCALAPPDATA%\Prompt Maker\ComfyUI` unless Settings → ComfyUI says otherwise. An NVIDIA card without a driver is told so: get the driver from nvidia.com, restart, then set up. On macOS, install [ComfyUI Desktop](https://www.comfy.org/download) and enter its folder in **Settings → ComfyUI**.

### Keeping ComfyUI up to date

New models often need a newer ComfyUI: their nodes come with ComfyUI itself (MiniMax H3 Image's arrived in ComfyUI 0.45.0). A workflow that needs one says so where you pick it, *needs a newer ComfyUI: version 0.45.0 or later, and yours is 0.42.0*, and so does a render that tries it, with **⬆ Update ComfyUI**. The same button is on the ComfyUI row in **Settings → Services**. One click stops ComfyUI, brings it up to date from GitHub, installs its new packages and starts it again (a few minutes); your models, inputs, renders and node packs stay as they are. It waits while ComfyUI is rendering.

A workflow can also need a **node pack**, nodes someone else wrote for ComfyUI (Krea 2 Character's come from [comfyui-krea2edit](https://github.com/lbouaraba/comfyui-krea2edit)). When the pack isn't there, the notice says which and offers **⬇ Install comfyui-krea2edit**: Prompt Maker fetches it into ComfyUI's `custom_nodes` folder, installs what it needs and restarts ComfyUI. It only installs the packs its own workflows name. Two packs can share a folder name (Nemotron Image's comes from PedroMarinhoDev, and another pack is called ComfyUI-Nemotron-Image too): when the folder holds a different pack, Prompt Maker moves it aside as `ComfyUI-Nemotron-Image.disabled`, which ComfyUI skips, and puts the right one in its place.

Some packs compile their own fast GPU code when they first run (Nemotron Image's does), which needs the CUDA headers. PyTorch brings them along in ComfyUI's Python, so when this computer has no CUDA toolkit of its own (no `CUDA_HOME`, nothing in `/usr/local/cuda`), Prompt Maker starts ComfyUI with `CUDA_HOME` pointing at them. Without them the pack falls back to a much slower path: on an RTX PRO 6000, Nemotron Image's Full model took 100 s a picture that way and takes 24 s with them.

Both buttons are for the ComfyUI Prompt Maker set up. A ComfyUI you installed yourself (ComfyUI Desktop, your own folder) is left alone: update it, or add the pack, the way you installed it (ComfyUI Manager → Update ComfyUI, or Install Missing Custom Nodes).

### Setting up LM Studio and a Brain that can see

<img src="screenshots/lms-setup.png" alt="The Set up LM Studio dialog: LM Studio not on this computer yet, its server, and the Brain that can see it will fetch, with the Set it up button" width="600">

LM Studio runs the Brain. Without it on this computer (its `lms` tool isn't in your home folder), the banner at the top says **LM Studio isn't on this computer yet** with **⬇ Set up LM Studio**, and so do **Settings → Services** and the **Brains** page. One click, and Prompt Maker:

1. **Installs LM Studio.** On Linux, as its headless service (LM Studio calls it *llmster*): LM Studio's own install script fetches the build for your computer (about 1 GB; the CUDA build when the NVIDIA driver is there) into `~/.lmstudio/bin`, with the `lms` tool beside it. It runs in the background with no window, nothing else on the computer is touched (your shell's PATH is left alone), and the LM Studio desktop app from [lmstudio.ai](https://lmstudio.ai) can be added later: it shares the same models. The service needs one small system library, libatomic; when it's missing, the dialog offers **Install it** (behind the system's password prompt). On Windows, LM Studio's installer is downloaded from lmstudio.ai and run quietly for your user, as the first start does.
2. **Starts its server**, the way **▶ Start it** does.
3. **Gets a Brain that can see**: Qwen3-VL 8B (about 6 GB; the 4B on a computer with less than 20 GB of memory), through LM Studio's own downloader, which picks the quant for your hardware. Any vision model already in LM Studio counts, and this step is skipped; the **Brains** page offers **⬇ Get a Brain that can see** on its own when LM Studio runs but none of its Brains can look at pictures.

Each part shows with a bar; close the dialog and it goes on, and Services shows how far it is. **✕ Stop** stops it, and a set-up that stopped carries on from where it was next time. When it's done, pick the new Brain in the **Brain** menu at the top. On macOS, install LM Studio from lmstudio.ai and open it once.

### Setting up ffmpeg (video tools)

ffmpeg is the free tool that works with video files. Prompt Maker uses it for motion videos from a phone the browser can't play (a preview), steady, smooth and cropped copies, cutting a clip, joining the pieces of a long render and **🎬 Join videos**, and a spoken line on a video; without it those parts are left out, and the motion video's notes say so. **Settings → Services** has a **Video tools (ffmpeg)** row that says whether it's there, and offers **⬇ Set up ffmpeg** when it isn't; the motion video's notes in step 3 offer the same button when the video needs it. One click, and Prompt Maker fetches a ready-made build (the FFmpeg-Builds project on GitHub, about 150 MB on Linux, 200 MB on Windows) and puts `ffmpeg` and `ffprobe` in `ffmpeg/bin` in the data folder, with their license. No password, nothing else on the computer is touched, and a system ffmpeg stays as it is: Prompt Maker looks at `FFMPEG_BIN` first, then its own copy, then the system's. A motion video already in step 3 is looked at again once it's done, so its notes and buttons follow. On macOS, `brew install ffmpeg`. The Windows first start gets it as its fourth part.

### Getting the model files (⬇ Model files)

<img src="screenshots/model-files.png" alt="The Model files dialog: a model whose files are here, each with what it takes on the disk and a delete button, and a model whose files are still to get, with their sizes" width="760">

Each model needs a few big files in ComfyUI: the model itself, a text encoder that reads your prompt, a VAE that makes the pixels, sometimes a LoRA or a vision encoder. **⬇ Model files** (in **Settings → Services** on the ComfyUI row, on the **Models** page, in Settings → ComfyUI's workflow check, and at the end of the ComfyUI set-up and of the first start on Windows) lists them all, one section per model:

- **Each file, in plain words:** what it is (*The model*, *Text encoder*, *VAE*, *LoRA*…), its file name, and **✓ Here** when ComfyUI has it. The files come from the workflows the model has (every workflow that comes with the app names a link for each of its files: Hugging Face's, or Civitai's for a model that lives there only).
- **Its size** for the ones you don't have, asked of Hugging Face (or Civitai) when the list opens (nothing is downloaded by that). Each model says how much it still needs, and the bottom line adds it all up.
- **⬇ Get** fetches one file, **⬇ Get all for this model** every file that model lacks, **⬇ Get everything** the lot. They go straight into ComfyUI's models folder, with a bar each; a download that stops carries on from where it was, and **✕** stops one. They're the same downloads as Fine-tune → Rendering's (see [Missing models](#missing-models)).
- **A file behind a Hugging Face account** (FLUX 3 Klein's, for example: Hugging Face hands them only to a signed-in account that clicked *Agree* on the model's page) says so, and the box at the top of the dialog walks you through it in three numbered steps, once: **Connect Hugging Face** shows them. 1. Make a free Hugging Face account (or sign in). 2. Agree to the model's terms: the box links the exact page (FLUX 3 Klein's files are in `black-forest-labs/flux-3-image-klein-comfy`, not on the model's main page, and every page has its own Agree); click **Agree and access repository** there. 3. **Get a Read token**: name and create it, paste it below and click **Connect account**. **Show** lets you check the paste. The token stays in the field while the model list refreshes; if Hugging Face rejects it, it stays selected so another paste replaces it. A *Fine-grained* token can't open gated models unless *Read access to contents of all public gated repos you can access* is ticked, and Prompt Maker says so if needed. Prompt Maker checks the token, says whose it is, and keeps it in `huggingface.json` in the data folder, readable by you only; it goes to huggingface.co alone (never to the file store Hugging Face hands the download to) and never back to the page. From then on those files have **⬇ Get** like the rest. Connected but step 2 skipped (or done with another account)? The box says **One step left**, names the account it checked and links the page to agree on: open it signed in as that account, click **Agree and access repository**, then **↻ Check again**, which asks Hugging Face afresh. Each file row just points to the box. **Disconnect** forgets the token.
- **A model that lives on Civitai** (Dirty-Moss: its maker published it there and nowhere else). Civitai hands a model's file only to a signed-in account, so the file says **Needs a free Civitai account** and a box at the top of the dialog takes it in two steps, once: **Connect Civitai**, sign in on civitai.com (an account is free), open your account settings, add an API key under **API Keys**, paste it and click **Connect account**. It's the same account [⬇ Get more LoRAs](#loras) uses: connected in one place, it works in both. The key is kept in `civitai.json` in your data folder, readable by you only, and sent to civitai.com alone. Then **⬇ Get** works like for the rest, and the file is checked against the fingerprint Civitai lists before it gets its name. Only `.safetensors` files are fetched (they can't carry a program).
- **A file only some of a model's workflows use** (FLUX 3 Klein has one model file per variant: BF16, INT8, NVFP4, and one for Fast) says which under its kind, so you get the variant you render with, not all of them.
- **🆕 A newer version of a file you have.** A model's maker sometimes puts a better file on Hugging Face under the same name. Each time the list opens it asks Hugging Face about the files that are here (nothing is downloaded), and a file whose maker changed it after yours arrived says **🆕 A newer one is out**, with the date and its size. **Replace mine** downloads it and puts it in your file's place, under the same name, once it has all arrived and been checked against Hugging Face's fingerprint; your workflows need no change. **Keep both** does the same and keeps yours next to it, renamed `… (before 2026-11-11)` (the day's date), so you can go back; it needs the disk room for both. **Not now** keeps yours and stops offering that version (a later one is offered again; **🆕 newer one out** on the row brings it back). The bottom line says where things stand, and **↻ Check for updates** asks afresh; a file that has the same size as the newer one is read once to tell them apart, which takes up to a minute for a big one. The **⬇ Model files** buttons show **🆕** and how many when something is out (asked a few times a day while ComfyUI runs). ComfyUI uses a replaced file the next time it loads the model. Files you got elsewhere than Hugging Face, and links to one fixed version on Hugging Face, aren't checked this way; a model that lives on Civitai has its own check (next point).
- **🆕 A newer version of a model on Civitai.** A model that lives on Civitai (Dirty-Moss) gets a new version as new files under new names, next to the old ones. When its maker has put one out, the model says so under its name: **🆕 Dirty-Moss V3 is out**, with the date and a link to its page. **✨ Set it up** does the rest in one click: it downloads the new model file of the kind you have now (the 8-bit one if that's what you use) and adds a workflow for it, copied from the one you have, named after the version (*Dirty-Moss · V3 8-bit: text to image*) and listed above the older ones. The version you had stays, so you can render the same prompt and seed with both. A line at the top then says what was made, and **Use it on Create** takes you there with the new workflow picked. **Not now** stops offering that version (a later one is offered again). It needs your Civitai account connected to download; without it, the workflows are added and the file waits with ⬇ Get. [See it](screenshots/model-update.png).
- **✨ Set it up: a model file you downloaded yourself.** Put the file in ComfyUI's `models/diffusion_models` (or `checkpoints`) folder and open **⬇ Model files**: it is listed under **📦 Not used by any workflow here** with **✨ Set it up**. Prompt Maker reads the file once to recognise it (a minute for a big one; only a fingerprint of it is sent to Civitai, never the file). When Civitai knows it as a version of a model you have, it gets a workflow of its own, copied from that model's, and is ready to render. When Civitai doesn't know it, or it is a version of nothing here, a small question asks **which model it works like**: pick the model it is a version of or was made from, and the copy loads your file in place of that workflow's model, with the same text encoder, VAE and settings. [See the question](screenshots/model-setup.png). A model that works differently from every model here (its own text encoder, its own way of prompting) needs a workflow and a model card of its own: see [Attach a workflow to a model](#1-attach-a-workflow-to-a-model) and [Adding or updating a model](#adding-or-updating-a-model).

ComfyUI has to be running for the list to say what's there; when it's off, the dialog offers **▶ Start ComfyUI**.

### Making room: deleting model files

Model files are big: one model is often 20 to 60 GB, and a dozen fill a disk. **⬇ Model files** is also where the ones you no longer need go. Each file that's here says **what it takes on your disk**, and the bottom line adds it up and says how much room is left on that disk.

<img src="screenshots/model-delete.png" alt="Delete Dirty-Moss's files? The model's own four files are ticked, with their sizes; the text encoders and the VAE that MOSS Image loads too are not" width="620">

- **🗑 Delete (31.2 GB)** on a model lists its files before anything goes, each with what it is and its size. The model's own files are ticked; the button says how many files and how many GB go. **Keep them** closes it with nothing deleted.
- **A file another model loads too is not ticked.** Dirty-Moss and MOSS Image read your prompt with the same text encoder; MiniMax H3's models share one, and a model and its Edit version share nearly everything. Such a file says who else loads it (*MOSS Image loads it too*) and stays, unless you tick it because that model can go as well. The line under the list always names every model that can't render afterwards.
- **🗑 on one file** deletes just that one, a variant you don't render with (the Full file when you use the 8-bit one), after the same question.
- **📦 Not used by any workflow here**, at the end of the list, shows the model files in ComfyUI's models folder that no workflow in Prompt Maker loads: most often what's left of a model, a version or a workflow you stopped using. Each has **🗑**, and **🗑 Delete…** lists them all, ticked, to untick the ones to keep. Prompt Maker has no download link for these, and a workflow you run in ComfyUI itself may still need one, so look before you delete. It lists the parts of a model (models, text encoders, VAEs, vision encoders, upscalers, ControlNets); your LoRAs are yours to pick from and aren't listed there, and what a node pack keeps for itself is left alone.
- **The model stays in your list.** Only the files go (to take the model off the list too, see [below](#deleting-a-model-with-its-files)). Its workflows are marked **⚠** and its files show **⬇ Get** again, so the day you want it back it's one click (and one download) away. A file with no download link says so in red before you delete it: Prompt Maker can't get that one back for you.
- **A LoRA you added to a workflow** is listed with the model's files too. Deleting it takes it off the workflows that use it, so they go on rendering without it. The LoRAs in the model's folder that no workflow uses are listed as well, not ticked, since the model stays. Every LoRA also has its own **🗑** in [⬇ Get more → Yours](#getting-more-loras--get-more).
- **There is no undo**, and no bin: the room is free at once. That's why this asks with a list instead of **Sure?**.
- **A render that's running or waiting keeps its files.** A file such a render loads isn't deleted, and the toast says so; delete it once the render is done. A file ComfyUI holds in memory is released first.
- **A shortcut** (a symlink to a file on another disk, as some set-ups share models between programs) only loses the shortcut: the file it points to stays where it is, and the toast says so.

#### Deleting a model with its files

**Models & workflows → a model → Delete** takes the model off your list, with its guide and its workflows, and offers to clear its files off the disk in the same go. It asks first, with the list:

- **Its own model files**, ticked. A file another model loads too is not.
- **The LoRAs in its LoRA folder that no workflow uses**, ticked (the folder you picked for it, and the one named after it). When another model has the same LoRA folder (Krea 2 RAW and Krea 2 Character share one), they start unticked and the line says who shares it, since they may be that model's. A LoRA that another model's workflow uses is never in the list.
- A folder that ends up empty goes too.

Untick what you want to keep; **Keep it** closes the question with nothing deleted. Your pictures and videos stay. With ComfyUI off, or on another computer, its files can't be found: then only the model and its workflows go, and the dialog says so. A model that came with Prompt Maker can be listed again with **↺ Bring back**; its files you'd download again.
- **Only on this computer**, only model files, and only inside ComfyUI's model folders. With ComfyUI on another computer, the sizes and **🗑** aren't shown.
- **Brains are big too.** The LM Studio models that write your prompts have their own **🗑**, on each row of the [Brain menu](#choosing-a-brain).
- **With the [🛡 DoD wipe](#deleting-for-good) on**, the dialog shows how many times Prompt Maker will write over each file. For a 60 GB file, three passes write about 180 GB and seven write about 420 GB. While it works, a [progress bar](#deleting-for-good) in the dialog shows how far it is, which file and pass it is on, and about how long is left. Untick the box for an ordinary delete of these files only. Your setting stays the same.

### The first start on Windows: everything in one go

<img src="screenshots/first-start.png" alt="The Setting up Prompt Maker screen over the app: ComfyUI, LM Studio and a Brain that can see, each with its state and a bar" width="600">

The first time Prompt Maker opens on Windows (from the installer or a git copy) it checks for four things and, if any is missing, puts a **Setting up Prompt Maker** screen over everything and gets them, one after the other, each with a bar:

1. **ComfyUI**, as above: its own Python, PyTorch for the card, its packages; then it starts, and Settings → ComfyUI points at it.
2. **LM Studio**: its official installer is downloaded from lmstudio.ai and run quietly for your user (no password). LM Studio is opened once (that is what puts its `lms` tool in your home folder) and closed again; from then on `lms` runs LM Studio's service in the background with no window, and Prompt Maker talks to that. Open LM Studio yourself any time to browse models.
3. **A Brain that can see**: Qwen3-VL 8B (about 6 GB; the 4B on a computer with less than 20 GB of memory), fetched by LM Studio's own downloader, which picks the quant for your hardware. Any vision model already in LM Studio counts, and this step is skipped.
4. **Video tools (ffmpeg)**, as in [Setting up ffmpeg](#setting-up-ffmpeg-video-tools): a ready-made build into the data folder. An ffmpeg already on the computer counts.

ComfyUI counts as done only once it answers; its output goes to `comfyui.log` in the data folder, so a ComfyUI that stops at once says why there. One cause is handled on its own: Windows' **Smart App Control** (on by default on new Windows 11 PCs) refuses a freshly written program file the first time it's loaded when its cloud verdict hasn't arrived, and lets the same file through a moment later; the screen says so, waits, and starts ComfyUI again. Nothing behind the screen can be used until all four are in; **Start creating →** opens the app. A part that fails says why and offers **↻ Try again**, which carries on from where it was (what's downloaded stays). **Start creating →** opens the app with **⬇ Model files** already open, so the files each model needs come next (see [Getting the model files](#getting-the-model-files--model-files)). The screen never shows again once the four are there; remove one (uninstall LM Studio, delete the ComfyUI folder) and it comes back for that part. `PM_NO_FIRST_SETUP=1` keeps it off (the test suite and the installer's check set it). Linux has the two dialogs above instead, one for ComfyUI and one for LM Studio, each offered where the missing program is noticed.

### Missing models

A workflow can load a model file your ComfyUI doesn't have yet: a checkpoint, a LoRA, a CLIP vision model… ComfyUI would refuse it. To get everything up front, model by model, see [Getting the model files](#getting-the-model-files--model-files). Prompt Maker also checks before every render, so nothing is half-done:

- **Fine-tune → Rendering says which files are missing** for the picked workflow, and the ComfyUI folder each goes in (`models/clip_vision`, say). A render started anyway stops with a short note in plain words (*This workflow needs 4 files that aren't in ComfyUI yet: the model, its VAE, its text encoder and a LoRA*) and **⬇ Get the files**, which opens [⬇ Model files](#getting-the-model-files--model-files) at that model.
- **⬇ Download** gets one (or **⬇ Download all**) straight into that folder, with a progress bar. It uses the link the workflow carries: ComfyUI's templates and most shared workflows list a download link for each model. It runs in Prompt Maker's server, so it goes on through a reload; **✕** stops it. As soon as it's done, the notice goes and the workflow renders.
- **Only from Hugging Face** (and Civitai, for a model that lives there only: its file asks for your free Civitai account, which ⬇ Model files connects), and only when you click. A link to another site is shown for you to open yourself, and a workflow with no link for a file says so: get it there (or where the workflow came from) and put it in that folder.
- **A file in a subfolder** (the workflow says `sam3.1.safetensors`, your ComfyUI has `wan-2.1/sam3.1.safetensors`) is found there, with nothing to do.
- **ComfyUI skipping part of a workflow** (an output that fails its checks) also stops the render, with ComfyUI's reasons in short. Before, the render ran without its result.

**Missing nodes.** A workflow can also use a node your ComfyUI doesn't offer right now. Most often the node's pack *is* installed but didn't load when ComfyUI started (a Python package broke, a ComfyUI update changed something it needs), and ComfyUI only says so in its log, so a render would just say "Node 'Image Save' not found". Prompt Maker reads that log: Fine-tune → Rendering names the node, the pack it comes from and why it didn't load ("the pack was-node-suite-comfyui didn't load when ComfyUI started: cannot import name 'ThreadpoolController'…"), with **↻ Restart ComfyUI** for once you've fixed the pack in ComfyUI (Manager → Try fix, or install what it says is missing) and **↻ Check again**. A node no loaded pack has is reported too. When a workflow Prompt Maker ships says the node came with a newer ComfyUI, the notice says *needs a newer ComfyUI* with **⬆ Update ComfyUI**; when it names the node pack, **⬇ Install** adds it (see [Keeping ComfyUI up to date](#keeping-comfyui-up-to-date)). Otherwise install the pack (ComfyUI Manager → Install Missing Custom Nodes), or update ComfyUI if it's one of ComfyUI's own nodes, then restart ComfyUI.

**Checked at start, for every workflow.** When Prompt Maker starts (and whenever ComfyUI comes back, and every ten minutes while it runs), every workflow of every model is checked against ComfyUI in the background: nodes it lacks, model files it lacks. A workflow that can't render is marked **⚠** in Fine-tune → Rendering's workflow list and the notice says why, before you pick it; a toast says so once. **Settings → ComfyUI** lists them all, with **↻ Check again**.

### Seed

Fine-tune → Rendering has a **🎲 Seed** row for the picked workflow, with ComfyUI's four modes:

| Mode | What each render gets |
|---|---|
| 🎲 **Random** | A new random seed. The row shows the last one, and **🔒 Keep it** switches to Fixed with it. |
| 🔒 **Fixed** | The same seed every time. (×2 renders in one go use the seed and the seed + 1.) The same take rendered again with the same seed comes out the same: you get it as a new render in a moment, because ComfyUI remembers the picture and only saves it again. |
| **＋1** | The seed, then one higher each render. |
| **−1** | The seed, then one lower each render. |

- **Type any seed** in the box. **↶** puts back the last render's seed, and **🎲** rolls a new one.
- **The hint says what comes next,** e.g. *Next render: 1000, then 1001…*
- **Each take's render bar shows the mode** (e.g. 🔒 Seed 4211). Click it to jump to the row.
- **In the lightbox,** **🔒 Use this seed** fixes the seed of a render you liked, and **🎲 Render again** always uses a new one.
- **Seeds are saved per workflow,** and renders started together never share one.

### Denoise (image-to-image)

When the picked workflow takes an image and has a **denoise** setting, Add an image shows a **🎚️ How much to change your picture** slider under your image, inside **Picture settings**. Only on picture models: a video model follows your picture as its first frame (or its character) rather than repainting it, so there denoise could only make it render less (at 0 nothing at all: a flat grey clip). Not on Krea 2 Character either: there your picture is the person to keep. It goes down to 0.05, never 0, and a 0 saved earlier renders at the workflow's own value instead. Lower keeps more of your image, higher changes more, and a hint says which. **↺** puts the workflow's value back. It's saved with the workflow, like its other sampler settings.

### LoRAs

Fine-tune → Rendering shows the **🧬 LoRAs** of the picked workflow:

- **The workflow's own LoRAs** (LoRA loader nodes, and rgthree's Power Lora Loader) are listed with a switch and a strength slider, −5 to 5. For a LoRA made for more (some go up to 100), type the strength in the box next to the slider: any value goes.
  - **Switching one off** leaves it out of the render entirely, so its file isn't even loaded.
  - **Strength 0 isn't off**: a LoRA left on at 0 still goes in at 0, because some LoRAs change the render even there. Use the switch to leave one out.
  - **↺** puts the workflow's strength back.
- **＋ Add LoRA** lists only the LoRAs for the selected model. Prompt Maker matches the model to its folder in ComfyUI's `models/loras` (e.g. `krea2/` for Krea 2 RAW, `LTX_2.3/` for LTX 2.3). If the match is wrong, pick the folder in the list. Search narrows it down, and the LoRA goes in at strength 1. It asks ComfyUI for the list each time you open it, so a LoRA you copy into the folder yourself shows up at once (if it still doesn't, check it's in the model's folder, or choose *All folders*).
- **Added LoRAs go in right after the workflow's model loader,** so there's nothing to wire up in ComfyUI.
- **⬇ Get more** finds LoRAs made for the selected model and downloads them into that folder: see [Getting more LoRAs](#getting-more-loras--get-more) below.
- **A workflow that renders in pieces** (like SCAIL 2, where each piece loads its own copy of the same LoRAs) shows each LoRA once, marked *×2 pieces*: its switch and strength set every piece.

- **🆕 A newer version is offered.** When your LoRA folder has a newer release of a LoRA in use (`film_grain` → `film_grain_v2`, `v1.1` → `v2`), its row shows **🆕 v2**: one click uses it, with the same switch and strength (**Undo** in the message; on the workflow's own LoRAs, **↺** goes back to its file). A later training step (`-000800` after `-000600`) is offered the same way, though later isn't always better: compare. **✕** keeps the one you have and stops suggesting that file.
- **A LoRA file that's gone** (you deleted v1 when v2 came out): Fine-tune → Rendering's missing-files notice offers **Use v2**, the newest version you have, instead of a dead end.

- **The assistant swaps versions too:** *"use the newest film grain"*. When it changes a LoRA, it says if a newer version is in the folder.

Your LoRA choices are saved with the workflow in your data folder. Every render records the LoRAs it used, shown in its lightbox, and each file's size and date (read from the file with ComfyUI on this computer, else from ComfyUI's model list). **A LoRA file replaced under the same name** since a render (you downloaded v2 over v1) is marked *⚠️ file changed since* in that render's lightbox, and opening it from Saved prompts says so: a render now may look different.

#### Getting more LoRAs (⬇ Get more)

<img src="screenshots/loras.png" alt="The LoRAs dialog: LoRAs made for the selected model, each with a preview, its maker, its version and a Get button" width="760">

A LoRA is made for one model: a Krea 2 LoRA does nothing good on LTX 2.3. **⬇ Get more** (next to ＋ Add LoRA, and at the bottom of its list) opens **🧬 LoRAs for** the model you have selected, with two tabs:

**Find more** lists the LoRAs on [Civitai](https://civitai.com) (the site where most makers share theirs) that were made for this model, and nothing else. Civitai files MiniMax H3's picture and video LoRAs under the same name, so for MiniMax H3 Prompt Maker tells them apart by their previews: MiniMax H3 Image and Image Edit list the ones shown with pictures, the video models the ones shown with videos (a LoRA shown with both is in both lists). Picking another **Made for** under ⚙ turns that off.

- **Each card** shows a preview, the LoRA's name and maker, how many people downloaded it, its version, and **its words**: some LoRAs only switch on when one of those words is in your idea. Click the preview or the name to open the LoRA right there, inside Prompt Maker: more pictures, the words that switch it on, what its maker wrote about it and about this version, a **Version** list when there are several, and **⬇ Get**. **← Back to the list** returns to where you were. Nothing opens in your browser unless you click the *on Civitai* link at the bottom (for the comments; adult LoRAs' pages are on civitai.red, where Civitai keeps them).
- **⬇ Get** downloads it straight into the model's folder in ComfyUI (`models/loras/krea2` for the Krea 2 models; a folder is made when the model has none yet). A bar shows how far it is; a download that stops carries on where it was. Then the card says **✓ Here**, and **＋ Use it** adds it to the workflow at strength 1. It is in ＋ Add LoRA from then on.
- **Search** and the order (**Most downloaded**, **Best rated**, **Newest**) narrow it down. **Show more** brings the next ones.
- **⚙** holds the rest: **Made for** (what Civitai calls this model: Prompt Maker picks it for the models that come with the app; for a model you added yourself, pick it here once), and **Show adult LoRAs**. Civitai has many adult LoRAs and their previews show as they are; untick it to leave them out.
- **A LoRA whose maker asks for an account.** Many makers (most of the popular Krea 2 ones, for example) let only signed-in Civitai accounts download their LoRA, and Civitai doesn't say which until you try. Until you connect, a short note at the top says so. A LoRA that turns out to need it shows 🔒 and **Connect Civitai** on its card, which walks you through it, once: sign in to Civitai (free), make an API key in your account settings, paste it. Once connected, the LoRAs it refused download on their own.
- **A LoRA its maker sells for Buzz** (Civitai's points) says so on its card: 💎 *Its maker asks for Buzz*. Civitai lets outside apps neither see the price nor spend Buzz, so **💎 Unlock on Civitai ↗** opens its page in your browser, where Civitai shows the price and your Buzz and unlocks it for your account. Then **⬇ Get** here downloads it (with your Civitai account connected). Until it's unlocked, ⬇ Get says so.
- **Only `.safetensors` files** are downloaded (a format that can't carry a program), and each is checked against the fingerprint Civitai lists for it before it gets its name.
- ComfyUI has to run on this computer, since the files go into its folders.

**Yours** lists the LoRAs in the model's folder, with what each takes on your disk (and the folder in all), and tells you when one has a newer version.

- **A LoRA you got here** is known: its name, its version and its page.
- **🗑** deletes a LoRA from your disk, after one question that says what follows: it comes off the workflows you added it to (they go on rendering without it), a workflow that loads it by itself is named in red, and a LoRA that isn't on Civitai is one you'd have to find again yourself. There is no undo. A render that's running or waiting keeps the LoRA it uses.
- **↻ Check for updates** asks Civitai about each of them. A LoRA you put in the folder yourself is read once to recognise it (that can take a minute the first time; only a fingerprint of the file is sent, never the file). One Civitai doesn't know says *Not on Civitai*.
- **🆕 v2 is out** appears on a LoRA whose maker has published a newer version for the same model, with two choices:
  - **Replace mine**: the new version takes the old file's place and keeps its file name, so every workflow and saved prompt that uses it gets the new one, with the same switch and strength. The old version is gone. (Renders made with the old one are marked *⚠️ file changed since*, as with any file replaced under the same name.)
  - **Keep both**: the new version is downloaded next to the old one, and you pick either in ＋ Add LoRA.
  - **✕** keeps yours and stops offering that version (**Show the newer one** brings it back).
- **Fine-tune → Rendering shows 🆕 1 update** next to ⬇ Get more when a LoRA of the selected model has one. It looks a few times a day at most, and only for LoRAs it already knows.

### 3. Turn a still into a video

Hover any still you rendered and click **🎬 Animate** (it's also in the lightbox):

- **The still becomes the first frame.** Create switches to your video model (the one you used last) and picks 🎬 *Animate*. The theme box asks **what happens**. Leave it empty and the Brain picks fitting motion.
- **It stays consistent.** The Brain sees the frame and also gets the still's prompt, so people, clothes and places are described the same way.
- **Full quality.** ComfyUI gets the original render file as the first frame, not a re-compressed copy.
- **It remembers where it came from.** The video's results, Saved prompts card and lightbox link back with **⬑ from Krea 2 RAW · take 1 · seed …**.

You'll need an image-to-video workflow (one with a *Load Image* node) on the video model. Fine-tune → Rendering warns you if the picked workflow can't take the frame.

### 4. Chains: build your own pipelines

A chain runs several steps in a row, each one continuing from the renders of the step before, like a still that becomes a video. Build it on the **Chains** page in the sidebar. Its first step uses the current Create idea and model:

1. Set up step 1 as usual (model, theme, dials, and a workflow in Fine-tune → Rendering).
2. Click **＋ Then…** to add a step. Pick its model, how it uses the image (🎬 *first frame*, *reference* or *recreate*; 🧍 *character* on Wan Animate 2, which also uses the motion video in Add an image), **what happens** (optional; empty lets the Brain choose), its workflow, takes and renders, and for a video step its **duration** (seconds, 1 to 300; a line says so when it's longer than the model is made for).
3. **☐ Let AI choose** at the top of the chains section is the one-click version: on, the AI picks the best render at every step (a still becomes the video's first frame) and for steps you add later; off, the chain waits for you to pick. Or, between steps, choose each on its own: **⏸️ Let me pick** (the chain waits while you pick the best renders), **🧠 Brain picks** (the Brain looks at every render and only the best one goes on, so 16 stills and a video step with 2 takes make 2 videos, not 32) or **⚡ Auto** (every render goes on). Brain picks needs a Brain that can see images (👁); if it can't pick, the chain waits for you instead.
4. Return to **Create** and click **Run all steps**. The line above it says what you'll get, e.g. *2 stills → you pick → videos*.

While a chain runs, the **Pipeline** tab on Create shows every step. Click any thumbnail to see that step's takes.

- **At a ⏸️ step,** tick **☐ Pick** on the renders you like and click **Continue ▶**. Pick several to make one video from each.
- **Change a step while you pick,** for example what happens next. Continue uses the chain as you see it.
- **Stop (■ or Esc)** ends the chain. Finished steps are kept.
- **Reopen a run any time from Saved prompts.** Its cards are marked ⛓. You can send more stills on from it later.

**💾 Save as a chain** keeps your steps, so you can run them again with a new idea. Saved chains show up under the steps, next to the starter chains *Still → Video* and *One still, 3 motions*. **⤒** exports one to share, and **⤓ Import** adds one from a file. A chain from someone else picks your matching workflows by name, or asks you to choose.

> Chains continue from images for now: a video can't feed the next step yet. Extending a clip from its last frame is coming next.

### 5. Your renders and the Library

Folders group your results inside Prompt Maker; the files on disk do not move. They sit in a row above your pictures, in the **Library** and in **Your renders** on Create, each with its newest picture, its name and how much is in it.

<img src="screenshots/library-folders.jpg" alt="The Library with its row of folders: All, No folder, two folders with a cover picture, and New folder" width="900">

Click **＋ New folder**, type a name and save it. Click a folder to see what's in it, **All** to see everything (also what is in a folder), or **No folder** to see what you haven't put away yet. Each file of a result counts. The open folder is remembered.

**A folder works as a project: everything you make goes into the folder that is open**, pictures and videos, joined videos too. Create says so above the button, **Save in**, and you can choose another folder there, or **No folder** (the Library then shows **All**). It is the same choice as the open folder in the Library, so changing one changes the other. **＋ New folder…** in that menu makes one right there and opens it. Each goes into the folder that was open when you asked for it: open another while it is still being made, or while it waits in line, and it still lands in the first. A chain, a job or a request to the assistant keeps the folder it started with to the end. With **All** or **No folder** open, new pictures go in no folder, as before.

<img src="screenshots/into-folder.png" alt="The bottom of Create: Save in, with a folder chosen, above the Make image button" width="400">

Drag a picture up to a folder, **No folder**, or **＋ New folder** (then name it): the places that take it get a dashed edge, and the one you're over lights up. Select pictures first to drag them together, or use **Move to…** in the selection bar for mouse, keyboard or touch. A result with several files moves together. After a move nothing stays selected, **📁 Open folder** shows you where they went, and **↶ Undo** puts each result back where it was (in **No folder**, if its folder was deleted meanwhile). A picture deleted meanwhile, in another window, doesn't stop the others from moving. Open a folder to rename or delete it; deleting the folder leaves its pictures in the Library. A render made with **Render again**, or by changing the pose, sketch or scene behind a picture, joins the original's folder, and shows there while drawing.

<img src="screenshots/gallery.jpg" alt="The Library: every rated render in one grid, with stars, filters and a size slider" width="900">

**🎞 Your renders** is a tab beside the takes on Create. It holds a card for every render you've ever made, from every run and batch, all in one grid, newest first, each with a caption: the first words of the idea it was made from, the model (with the version its workflow loads, like *V3 8-bit*) and **🧠 the Brain** that wrote the prompt, or **✍️ your own prompt** (small pictures keep it for the hover; a render from before Brains were recorded has no Brain line). It keeps them when you reload the page or restart Prompt Maker.

- **Create from the Library.** The line under **Your library** previews what’s loaded on Create. Click it to edit. Choose the image or video **Model** beside **Create**, or change the writing **Brain** in the top bar. Click **Create** to run with the same inputs and settings, including **Review prompt first**. If a prompt is already being written, **Line up another** saves your choices for the next run. Tick **Take me back to Create** to switch pages when your run starts or joins the line. It starts unticked and remembers your choice. Browsing a picture or video leaves your idea alone.
- **Find your place.** Close the viewer and look for the gold outline and **Last viewed** label. They follow the last picture or video you browsed to, even if you opened a different one. The same file stays marked when you switch between Library and Your renders, as long as the filters show it.
- **Live.** A render shows up the moment it starts, with its preview, progress and **✕ Cancel**, in the shape of the size it renders at (a take's own size counts, not the one its prompt was written for), and stays when it's done. With several renders on a take (×2–×4), each one appears the moment it lands, here, on its take and in the Library, while the next is still going.
- **Filters**, behind the one **Filters** button over the grid (it counts the ones that are on): Images or Videos, **🕘 This session** (only what you made since Prompt Maker last started), the rating (**💀**, **★**, **★★**, **★★★**, **💎** and **Not rated yet**: each is its own switch, so pick one, two or all of them to see those ratings together, like ★ and ★★★ without the ★★ ones), the **models** (pick one or several), **📅 Today / This week / This month / Older**, the shape (**▯ Portrait**, **▭ Landscape**, **▢ Square**), **🎙 Spoken line** (videos made with one), and, once there's a choice, the **workflow**, the **LoRA** and the **look** they were made with. **Find…** searches the words of the prompt, the model, the workflow, the look, the LoRAs, the seed and the size (type *1920×1080* or a seed number). The count says how many show (*12 of 183*). The filters are remembered, except Find.
- **Sort by model** groups pictures and videos by the model that rendered them, A to Z. Click it again to return to the previous order. The menu beside it also offers **Best rated first** (your 💎 ones on top, then ★★★, ★★, ★ and 💀, then the ones you haven't rated yet; the newest first within each), **By Brain** for the model that wrote the prompt, **By workflow**, newest or oldest first, and **Your order**. The order you choose is the same in the Library and in Your renders, and is remembered. While it's on (and whenever **Filters** is open), a row shows a button per model: click one to see only its renders, click more to add theirs, click one again to drop it, or **All models** to see everything. The row stays while a model is picked.
- **Arrange them your way.** Drag a card where you want it and the others slide aside to make room: over a card's left half it goes before it, over its right half after it. On a touch screen, hold it a moment first; with the keyboard, **Shift + ←** or **→** moves the card you're on. Your order is saved in your data folder, so it stays. New renders come in first, ahead of the ones you've placed. **↺ Newest first** goes back to newest first.
- **As big as you want.** On a wide window the grid fills the stage beside the steps; on a narrow one, drag the box's bottom edge to make it taller or shorter. **🔍** makes the pictures bigger or smaller, up to one picture as tall as the box. **⛶ Full screen** gives the box the whole window (**Esc** goes back). All of this is remembered.
- **Download or delete several at once.** **Ctrl**-click (**⌘** on a Mac) the cards you want (or click **Select** in the Library, then the cards), **Shift**-click to take every card up to the one you click, or drag a box across them from an empty spot (or with **Ctrl** held, from a card; with **Select** on, a drag from any card draws the box, so a full grid needs no empty spot, and it adds to what's picked). Picked cards get a ✓. The bar at the bottom says how many. **⬇ Download** asks where to save them, starting in your download folder, and puts each file there as it is (see [Where downloads go](#where-downloads-go)). **Delete** (click twice: *Sure?*) or the **Delete** key deletes them. They dim for 8 seconds first, with one **↶ Undo** for them all, then wait in [Recently deleted](#recently-deleted) for up to 30 days. **Esc**, **✕** or a click on an empty spot lets go of the selection; **Select all** (beside **Select**) or **Ctrl + A** picks every card shown, filters included, with no click into the grid first. Once one card is picked, a drag from any card draws the box and adds to the pick (it doesn't move the card), so a full grid needs no empty spot.
- **🎨 Render several again.** Pick the pictures or videos you want more of and click **🎨 Render again** in the bar at the bottom. A box opens with the same controls as **Render selected takes** on Create: the workflow, **×1–×4**, the shape, size and seed, steps, CFG, sampler, scheduler and denoise, and a switch and a strength for each LoRA. Each one starts **the way it was made** (its own prompt, workflow, size, sampler settings and LoRAs) with a new seed, so **▶ Render** right away gives you a new version of each. A change in the box applies to all of them; what you leave alone stays as each one had it. A field marked **≠ not the same for all** shows the first one's value, because the others were made with something else there: change it to make it the same for all. **↺ Use today’s settings** forgets how they were made and uses the workflow as it is set now. The button says how many renders you are about to start (*▶ Render 5 × 2 = 10*). Before anything starts, the box says what can't be done the way it was: a video joined in the Video editor is left out (it has no prompt), a workflow you no longer have needs another one chosen, a prompt edited since (or whose earlier version is gone) renders as it reads now, a LoRA file that is no longer on this computer is named, with **Switch it off** right there (for every picture that has it on), and a picture whose take lacks the input image the workflow needs is left out. The new renders show in the grid while they draw, beside the originals: on the take each came from, and in the same Library folder. One that doesn't work leaves a card at the front saying why (**✕** closes it). A new **Size** keeps each one's own shape (a portrait stays a portrait, at the nearest size the model offers in that shape) unless you change **Shape** too. Every LoRA any of them was made with has its switch, also one the workflow no longer lists. Choosing another workflow uses that workflow's settings; choosing the one a picture was made with brings back how it was made. If a take was deleted meanwhile (in another window), each picture is still made again from its own take, never from a neighbour's prompt. A render made before version 1.107 kept only the size it came out at. If that is another shape than its prompt was written for, it is made again in that shape; if it is the same shape at quite another size, the box says so and asks you to check **Shape** and **Size**, because what was asked for back then wasn't kept. If a take is deleted while its new render waits in line, the render is thrown away, never saved on another take. If you delete only the original picture meanwhile, the new one is kept on its take.
- **📁 Save to…** Open a picture or video in the viewer, or select several cards. Click **📁 Save to…** beside **⬇ Download**, choose a folder and click **Save 2 here** (the number follows your selection). Each picture or video gets its own file. The originals stay in the Library. If *Lake.png* already exists, the new copy becomes *Lake (2).png*, then *Lake (3).png* and so on.
  - Click a folder to open it, or use **↑ / ↓** and **Enter**. Click any part of the path to go back up. **New folder here** makes a folder and opens it. **Esc** closes the chooser. While saving, click **Cancel** or press **Esc** to stop after the current file. You’ll see how many copies were saved.
  - The chooser opens where you last saved. If you unplug the drive, the folder stays hidden until you reconnect it and reopen the chooser. **Settings → Data & updates → Forget** clears the choice even while the drive is unplugged and leaves your copies alone.
  - If some copies fail, you’ll see how many failed, the first few file names and what went wrong.
  - Save to… doesn't use Prompt Maker's own folders or ComfyUI's (its output, input and temp folders). When you delete a render in the Library, ComfyUI's copies of it are cleared from those folders too, so a copy saved there would go with it. Any other folder is yours: Prompt Maker never touches a copy once it's saved.
  - Save to… works only on the computer running Prompt Maker. On another device, use **⬇ Download** as usual. Your browser saves one file or a single .zip for several.

  <img src="screenshots/render-again.png" alt="Render again: three pictures picked in the Library, and the box with the settings they were made with" width="900">

- **A dragged card is never left hanging.** Let go outside the window, or switch to another program mid-drag, and the card drops where it was.
- **In the Library, a hidden one is marked** (dimmed, with **👁 Show** on it), so you can tell it from the others and bring it back there too.
- **Hide from Create** at a picture's top right tidies this grid (**↶ Undo** brings it back). Nothing is deleted; it stays in Saved prompts, Library and its take. **Hidden (n)** in the filters shows the ones you hid; **Show in Create** puts one back.
- Hover a card for its prompt, model, take, seed and when it was made. Click it to see it full screen: **← →** browse what the filters show, and **Open original prompt** puts its take back on the stage (see below). To close it, click ✕, press **Esc**, or click anywhere in the dark around the picture.

**See how you made it.** The **Render settings** panel below the prompt shows the Look even when folded. Open it to see the model, workflow, Brain, writing choices, seed, size and each pass’s settings. Click an input picture or a sheet of motion frames to see it larger. Press **Esc** to return to the render. For video, check the frame rate, length and motion or voice inputs. The panel stays open or folded as you browse. Older renders show the details they kept. Photos and videos you brought in have **File details** instead.

<img src="screenshots/ratings.png" alt="The open Render settings panel showing the saved Documentary Look and the controls used for a picture" width="900">

#### Recently deleted

Deleted the wrong one? Click **🗑 Recently deleted** in the **Library**, beside **Your renders**, or in **Saved prompts**. What you deleted waits there, newest first: a whole idea with its prompts and renders, one prompt, one picture or video, a folder, or a person.

- **Bring back** puts it where it was: in its place, in its folder, with its stars, and with any change to the prompt you hadn't saved yet. Then **Show me** takes you straight to it.
- Several prompts of one idea have the same title. The words under it tell them apart.
- **Delete for good** removes one now, and what you deleted from it earlier. **Delete all of these for good** empties the list.
- After 30 days it goes by itself. When the deleted ones take more than 2 GB together, the oldest go first. Videos and photos you brought from your computer have 10 GB of their own.
- **With the 🛡 DoD wipe on, nothing waits here:** a delete is for good, as you asked for with that setting.

<img src="screenshots/recently-deleted.png" alt="Recently deleted: three deleted pictures and a folder, each with Bring back and Delete for good" width="900">

**Rate your renders** to find them again. Choose **💀 Total shit** (0), **★ Pretty good** (1), **★★ Very good** (2), **★★★ Excellent** (3) or **💎 REALLY Excellent** (4). A skull is a saved rating. It leaves the render visible and keeps it out of **Not rated yet**.

- In the full-screen view, the side panel starts with **▸ Your idea**: the idea the render was made from, folded to two lines; click to read it all (it stays open for the next renders until you fold it again).
- Hover over a render in **Your renders** or **Library** and click a rating. In the full-screen viewer, use the rating buttons in the side panel or press **0–4**. Click the same rating or press the same key again to clear it. Browsing with a rating filter on (say **★★★**) and you rate one lower, however you rate it (the side panel, the keys, or the icons under the one you browse in **⇆ Compare**): it leaves what you browse and the next one comes up, with **↶ Undo** in case. The one pinned on the left in Compare stays.
- Renders you marked ♥ favorite before ratings count as ★★★ Excellent.

Every render also appears in the **Library** tab. It *is* 🎞 Your renders, given the whole page: the same cards, stars, filters, 🔍 size, ⛶ full screen and drag to arrange, with one order shared by both (move a card in the Library and it's moved on Create too). The Library always shows everything, the renders you 🙈 hid included. The newest render becomes the thumbnail of its Saved prompts card.

- After you close the lightbox, Your renders (on Create and in the Library) rings the render you looked at last (a glowing ring around its tile), so you don't lose your place.
- **Select → choose two → Compare 2** opens those exact pictures or videos side by side. **Select → choose any → ⬇ Download** saves them all at once. **Pin on the left** changes the comparison reference; stars rate the work.
- **Open original prompt** returns to its saved prompt on Create with just the take this render came from, on the version it was rendered from, and the render ringed on its take (the same glowing ring as in the Library). A line above the take says *Showing take 2 of 4*; **Show all takes** brings the others back. Tick **Open all takes** under the button and it opens every take instead, scrolled to this one, the render still ringed. **Use its Brain**, ticked to start with, also makes the Brain that wrote the prompt your Brain again (the menu at the top right), so what you write next comes from the same one; untick it to keep the Brain you have now. It shows when the prompt was written by a Brain you still have. Both ticks are remembered in this browser.
- Search stays visible on narrow screens. **Filters** opens the remaining choices and counts active filters; **Clear filters** resets them and the search together.
- Video tiles show a still of their first frame and play while you hover them. Closing the viewer leaves the tile you opened it from still, even with the pointer on it, until you move to another one: a video you closed or paused doesn't seem to play on.
- **✍️ Writing** appears in the top bar while the Brain writes or refines a prompt and nothing is rendering. For several takes, **2/4** means it’s writing the second of four. Click to see the takes on Create. If a render is running too, **🎨 Rendering** keeps its place until it finishes.
- **🎨 Rendering** in the top bar shows while anything renders, with how many are left. Click it for every render still going, from any take (also ones you moved off the stage, started in another tab, or before a reload): its live preview and progress, **Open** to bring its take back with live tiles, **✕ Cancel**, and **Cancel all**.
- **If ComfyUI crashes mid-render** (it ran out of memory, say, or was closed), the render stops within seconds and says so: *ComfyUI stopped before this render finished*, instead of staying stuck at 0% · Starting… Close other big programs (games especially) and render again. A ComfyUI that is only too busy to answer (a heavy step can do that for minutes) is waited for: the render is given up only after 15 minutes without an answer.
- **Many renders at once don't slow the page.** However many are going, Stop, Cancel, the main button and saving settings answer right away. **✕ Cancel** on a ×2–×4 render also stops the ones that hadn't started yet, whenever you click it.
- **Renders survive a page reload.** A render keeps going in Prompt Maker's server if you reload or close the page; when the page comes back it shows the take again with the render still live. Only **✕ Cancel** on a running tile (or **■ Stop**) stops it. A chain or batch run is steered by the page, though: after a reload, the step that was rendering finishes, but the next ones don't start.
- **And a restart of Prompt Maker.** Restart it (↻ Restart, ⬆ Update, a crash, the computer's service) while ComfyUI renders, and when it's back it picks up every render ComfyUI still has, running or finished meanwhile, and puts each on its take as usual, with its tile and 🎨 Rendering showing it again. What it keeps for that is a short note per render in `rendering.json` (ids and settings, never your prompt), gone once the render is kept. Renders of a ×2–×4 that hadn't been sent to ComfyUI yet aren't sent; render those again.
- **Moved a render out of the renders folder?** (to sort your favorites into a folder of your own, say) It leaves the Library, Saved prompts, the takes and the pickers, with no blank tile, even if it's on screen when you move it. Put the file back and it shows again.

> **Tip:** if a workflow runs its own prompt-writing node (an LLM inside the workflow; some LTX workflows have one), Prompt Maker warns you during setup. Its prompt is already written for the model, so you may want that node off.

#### Where downloads go

On the computer running Prompt Maker, every **⬇ Download** (renders, sketches, poses, 3D scenes, exported models, chains and workflows) opens a chooser at your download folder: click **Save 1 here** (the number is how many files), or pick another folder for this one. **Settings → Data & updates → ⬇ Downloads** sets it up:

- **Change…** picks the folder downloads go to. It starts as the *Downloads* folder in your home folder; **Use the usual folder** goes back to it.
- **Ask me where to save each time** is on at first. Untick it and downloads go straight to that folder, with a message saying so.
- Nothing is ever overwritten: a second *Lake.png* becomes *Lake (2).png*. If the folder is gone (a drive you unplugged), the chooser opens so you can pick another.
- On another device, such as your phone, your browser saves the file its own way, and several come as one .zip.

## Target models

Twenty-one models come with ready-made playbooks, researched from their official prompting guides (September to December 2026). More are on the way, and you can [add your own](#adding-or-updating-a-model) any time:

| Model | Type | Prompt style |
|---|---|---|
| **Krea 2 RAW** | Image | Dense, literal natural-language captions. Medium and shot first; skin texture and restrained color to avoid the "airbrushed" look. Its example prompts each frame and light the shot differently (from high above, from the floor, through a telephoto lens, film noir), so the Brain doesn't copy one camera into every prompt. |
| **Krea 2 RAW Edit** | Image (image-to-image) | Krea 2 RAW changing a picture you give it: the caption describes the picture as it is, then states the one change you want and what stays. Its workflow (12 steps with Krea's turbo LoRA) comes with the app. Add an image's **🎚️ How much to change your picture** slider sets how far it goes ([Denoise](#denoise-image-to-image)). |
| **Krea 2 Character** | Image (same person) | Krea 2 with the Identity Edit LoRA: an instruction (*"Create a photo of this woman…"*), every trait of the [character sheet](#same-person-every-render), the new clothes, pose, camera and light, then "Preserve the exact facial identity and body". Its workflow comes with the app. |
| **Z-Image Turbo** | Image | Tongyi-MAI's fast 6B model, 8 steps: one caption paragraph with the medium first, skin texture for realism, and the exact words of any sign or label in quotes, which it renders correctly in English and Chinese. |
| **Z-Image** | Image | The full model Turbo was made from, written for the same way. It is slower, and its pictures differ much more from one render to the next: other faces, other layouts, other light. Use it to explore an idea, and Turbo to try one quickly. |
| **Qwen Image Edit** | Image (editing) | Qwen-Image-Edit-2509: one short instruction, not a caption: the change, then what must stay ("keep her face and the background"). The person, the product and the layout stay as they are; edited text keeps its font. Its workflow (4 steps with the Lightning LoRA) comes with the app. |
| **LTX 2.3** | Video + audio (from a picture) | One chronological paragraph: shot, subject, action beats, explicit camera, and ambience, sound effects and dialogue woven in. |
| **LTX 2.3: video from words** | Video + audio (from words) | The same prompt style, for a clip that starts from your words alone: Add an image takes no picture. Under **Make a video** in What would you like to make?. |
| **MiniMax H3 (Hailuo 03)** | Video + audio (from a picture) | MiniMax's structured shooting-script format (`integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`) with `[Shot N]` cuts and `(S1)` dialogue tags. |
| **MiniMax H3: video from words** | Video + audio (from words) | The same shooting-script format, for a clip from your words alone: Add an image takes no picture. Under **Make a video** in What would you like to make?. |
| **MiniMax H3 Reference** | Video + audio (same person) | MiniMax's full-reference format (`subject_definitions` / `summary` / `retention_analysis` / `detailed_description` / `overall_soundscape` / `non_diegetic_music`): your picture is `<Subject 1>`, defined once with every trait of the [character sheet](#same-person-every-render). Its workflow comes with the app. |
| **MiniMax H3 360 Orbit** | Video (from a picture) | No prompt to write: its LoRA was trained on one prompt (*"One frozen instant. Only the camera moves. In a continuous 360 orbit…"*), and every take is that prompt, word for word, with no Brain asked. The take says **🔒 MiniMax H3 360 Orbit's own prompt**. Under **Animate a picture**. |
| **MiniMax H3 Image** | Image | One long English caption that starts *"The image is…"*, the way MiniMax's own prompt enhancer writes: a scene gets its subject, pose, orientation to the camera, setting, light and lens; a designed piece (poster, packaging, infographic, product sheet) gets its whole layout in reading order, every text in quotes with its place and lettering. |
| **MiniMax H3 Image Edit** | Image (editing) | MiniMax's three-part edit description: each kept element named as `<Subject N>` from its `<Picture N>`, a *"The target image…"* overview with one relationship per Subject (*fully preserved*, partially preserved, attribute transfer, weak reference), then only what changes or is new. |
| **FLUX 3 Klein Base** | Image | One complete scene caption: medium and framing first, subject and background placed clearly, materials, colors and light, requested text quoted with its position and lettering. |
| **Nemotron Image** | Image | Detailed English prose, the way NVIDIA's own sample prompts read: the kind of picture and medium first, then the subject with every visible attribute and exact counts, the setting, light and camera. Every word that must appear goes in quotes with its place and lettering; a poster or menu is laid out part by part in reading order. |
| **MOSS Image Pose** | Image | The same long caption as MOSS Image, with the pose said in one or two plain sentences that agree with the stick figure from [Pose](#pose): which way the person faces, where the arms and hands are, which knees are bent. The figure sets the body position and the size of the picture; your words set who it is, what they wear and where they are. |
| **MOSS Image** | Image | The long caption OpenMOSS's own prompt enhancer writes: the medium and the subject first (*"Screen-printed concert poster of…"*), then subject, action, space, setting, framing, light and tone in flowing prose. Every word that must appear is in double quotes, in its own language (English or Chinese), with what carries it, where it sits and its lettering; text on several lines gets a real line break. |
| **Dirty-Moss** | Image | The same caption style, written as an ordinary photograph: *"Candid smartphone photo of…"*, *"Flash snapshot of…"*, with skin as a camera sees it, an unposed moment, a lived-in place, the light the place gives and the camera's own flaws (noise, a tilt, something cropped). Words that pull toward a polished look are left out. |
| **Wan Animate 2** | Video (character animation) | Wan-AI's official caption format: `Character appearance description:` (looks only) and `Background description:` (place, light, camera angle), plus a `Motion:` line for the pose prompt. Takes a character image and a motion video ([more](#character-animation-wan-animate-2)). |

> **Good to know**
> - Krea recommends *Krea 2 Turbo* for everyday generation. RAW is the undistilled base model, mainly meant for training.
> - If you run MiniMax H3 through a host that rewrites prompts (for example fal.ai's prompt expansion), turn that off so the structured format arrives intact.
> - Wan Animate 2 was trained on Chinese captions; the playbook writes English, like ComfyUI's own templates, which its text encoder (UMT5) reads well. It makes no sound: ComfyUI's templates keep the motion video's audio.
> - Each model's sources are listed in its editor.

### Adding or updating a model

<img src="screenshots/models.png" alt="The Models chooser: what each model makes, what it needs, local readiness and a Use this model action" width="900">

The **Models** tab first shows what each model makes, what input it needs and whether its rendering setup is ready locally. **Use this model** returns to Create. **Customize** opens its playbook and workflows; **Customize models** opens the full editor. From there:

- **＋ New model** (or **Duplicate** a similar one), then fill in:

  | Field | What it's for |
  |---|---|
  | **Instructions** | The playbook: prompt structure, vocabulary that works, things to avoid, how to use an attached image. Markdown. |
  | **Example prompts** | 2–4 gold-standard prompts. The Brain copies their *style*, never their content. |
  | **Aspect ratios / resolutions / durations** | The options shown on the Create page. Durations: the first is where Add an image's Duration box starts (the box takes any whole number of seconds, 1 to 300); a video model with none, like Wan Animate 2, shows no box: its clip is as long as the motion video. |
  | **Defaults** | Starting aspect, resolution, duration, length and temperature. |
  | **Length guide** | What *short / medium / long* mean for this model, e.g. `≈70–120 words`. |
  | **Color** | Its accent color in the app. |

- **✨ Draft the instructions from pasted docs:** paste the model's official prompting guide (or a good community write-up) and your Brain turns it into a playbook in the standard format. Review it, then click **Use this draft**.
- **Import / Export:** share models as `.json`. Importing a model with an existing ID updates it, which is handy when someone publishes an improved playbook.

- **Built-in vs. yours:** the playbooks that ship with the app live in `playbooks/` and are never modified. When you edit one, your copy is saved in your [data folder](#your-data) and used instead. **↺ Reset to built-in** drops your copy. If you delete a built-in, a **↺ Bring back** button appears under the model list.

Each model is a single `.json` file (built-ins in `playbooks/<id>.json`, yours in `models/<id>.json` inside your data folder):

```jsonc
{
  "id": "ltx-2-3",
  "name": "LTX 2.3",
  "kind": "video",                       // "image" or "video"
  "description": "One line shown under the model picker",
  "guide": {                             // optional: 📖 How to use this model, in plain words
    "bestFor": "What it's good for",
    "youNeed": "What to give it (a picture? a video? nothing?)",
    "steps": ["Step one", "Step two"],
    "tryThese": ["a theme to try, one click puts it in Your idea"]
  },
  "color": "#22d3ee",
  "instructions": "## Prompt format\n- Write ONE flowing paragraph…",
  "examples": ["A complete example prompt…"],
  "aspectRatios": ["16:9", "9:16", "1:1"],
  "resolutions": ["1920×1080", "1080×1920", "1024×1024"],
  "durations": ["6s", "8s", "10s"],
  "defaults": { "aspectRatio": "16:9", "resolution": "1920×1080", "duration": "6s", "temperature": 0.7, "length": "medium" },
  "lengthGuide": { "short": "≈50–90 words", "medium": "≈100–170 words", "long": "≈170–250 words" },
  "sources": ["https://…"]
  // Optional:
  // "imageRoles": ["character"],         the ways the image can be used (reference, recreate, animate, character)
  // "motionVideo": true,                 character animation: step 3 takes a motion video too
  // "comfyTemplates": [{ "name": "video_wan_animate2", "title": "…", "note": "…" }]   ComfyUI templates offered first
  // "maker": "OpenMOSS",                 who made the model, when they publish the sizes they recommend: Size then
  //                                      uses the range to suggest a starting size for the shape
  // "megapixels": [1, 2],                those sizes, from and to, in megapixels (1024×1024 is one; from 0: none is
  //                                      too small). Without it, the span of "resolutions" counts as recommended
  // "anySize": true                      its own workflow draws a small size at a recommended one and shrinks it
}
```

## Choosing a Brain

The **Brain** is the AI model in LM Studio that writes your prompts. Pick it from the **Brain** menu at the top right. Type a few letters to narrow the list (words in any order: `qwen 27` finds *Qwen3.8 27B…*), use ↑ ↓ and Enter, and sort it by **Recommended** (suggestions first), use, name, **Size** (the file on your computer, biggest first; cloud Brains go last) or your star rating. The button beside the sort menu reverses the order: newest / oldest, A–Z / Z–A, biggest / smallest, or highest / lowest rating. Search and filters combine with the chosen order. The picker keeps your search when you close and reopen it. Provider and capability badges keep those details out of the Brain's name, and the selected row has a clear check. Each Brain has four faces on its row: click one to rate that Brain right there, without picking it, handy when you compare Brains on the same idea: 😞 Poor, 😐 OK, 🙂 Good, 🤩 Wow. Poor is a rating of its own, so a Brain you tried and didn't like stays apart from the ones you haven't rated yet. Click the same face again to take the rating off. The row stays put; the list reorders the next time the menu opens. (Renders are rated with stars; Brains with faces.)

- **👁 Sees pictures** or **🙈 Words only** is marked on every Brain: in the bar at the top, in the menu, on the **Brains** page and wherever you tick Brains for a test. A Brain that sees pictures looks at the one you add. One with words only writes from **Your idea** alone; if there is a picture too, a note says so, and its button puts a Brain in its place that can see it (one on this computer first). On a phone, the bar at the top shows only the 🙈. With no Brain that can see, the **Brains** page offers **⬇ Get a Brain that can see** (Qwen3-VL, through LM Studio's own downloader; see [Setting up LM Studio](#setting-up-lm-studio-and-a-brain-that-can-see)).
- **📌 Your picks.** Found the Brain that writes best for a model? Click the **📌** on its row. It is kept for the model you have on Create (say, Krea 2 RAW), and from then on it leads the Brain menu under **📌 Your picks for Krea 2 RAW** whenever you make something with that model, ahead of what Prompt Maker suggests from your runs. Keeping a Brain doesn't switch to it. Keep as many as you like for a model, and the same Brain for several models. A pick belongs to the model, so it covers every workflow you render that model with. Click a lit 📌 again to let the pick go. To see only them, in any sort order, click the **📌 My picks** filter above the list.
  - **One click back to it.** When the model on Create has a pick and another Brain is in use, **📌 Your pick** appears beside the Brain menu: click it to use your pick (with several picks, it opens the menu on them). The Brain in use shows 📌 before its name when it is one of your picks for that model.

  <img src="screenshots/your-picks.png" alt="The Brain menu with a Brain kept for the model on Create under Your picks, and a pin on every row" width="900">
- **📝 Your notes.** On the **Brains** page, each card has **Your note**: what the Brain is good at, what to avoid. It saves when you leave the box, shows on the Brain's row in the menu, and the search there finds its words. Workflows have a note and a rating too ([more](#your-rating-and-note-on-a-workflow)).
- **Hide a Brain from the picker.** Click **Hide** on its row. It stays on the **Brains** page, with its files, rating and pins intact. The picker skips it in search, suggestions and **My picks** until you bring it back. If you hide the Brain in use, it keeps writing until you switch. To bring a Brain back to the menu, open **Hidden** beside the search box and click **Show** on its row. You can also search the hidden list and press Enter to restore the highlighted Brain.
- **🗑 Delete a Brain you no longer need.** A Brain is a big file (a 27B one is 16 to 55 GB), and LM Studio keeps every one you ever downloaded. Click **🗑 Delete** on the Brain's card on the **Brains** page, or **🗑** on its row in the Brain menu. First it asks, with the file and its size: **The Brain**, every part of one that comes in several files, and **What lets it see pictures** (the small *mmproj* file beside a 👁 Brain), ticked when no other Brain in that folder uses it. The last Brain in a folder also lists **The rest of its folder** (small settings files), so the folder goes as well. **🗑 Delete it · 16.7 GB** deletes them; **Keep it** closes the question. LM Studio lets go of the Brain first if it's loaded, and forgets it a few seconds later; the toast says how much room came back. There is no undo: to have it again, download it again in LM Studio. A Brain you were using gives way to **Automatic**, so pick another one in the menu. What Prompt Maker learned about the Brain (your rating, your note, its speed, your 📌 picks) stays, in case you download it again. Only for an LM Studio on this computer, only files in LM Studio's models folder (a model that came with LM Studio is left alone), and not while that Brain is writing. With the [🛡 DoD wipe](#deleting-for-good) on, the dialog shows the same pass count and option to skip the wipe as [model files](#making-room-deleting-model-files).
- **Filters** above the list narrow it to Brains with a trait: **📌 My picks** (in the Brain menu, the Brains you keep for the model on Create; on the Brains page, the ones you keep for any model; it shows once you have a pick), **🧠 Thinking**, **👁 Vision**, **⚡ Loaded**, and **🎬 Dark scenes** for Brains tuned to write horror, war and crime scenes without balking (a general-purpose Brain may refuse a violent prompt or soften it), including any whose name says NSFW. Pick any combination, and any provider.
- **Bigger follows the playbooks better,** especially exact length and structured formats like MiniMax's. Smaller is faster.

| Your hardware | Good starting point |
|---|---|
| 6–8 GB VRAM, or a 16 GB Mac | Qwen3-VL 4B–8B |
| 12–24 GB VRAM, or a 32 GB+ Mac | Qwen3-VL 8B, Gemma 3/4 12B–27B, Qwen 3.5/3.6 (vision variants) |
| 24 GB+ VRAM | 27B–35B vision models for the best playbook-following |

> **Reasoning ("thinking") models** such as Qwen 3.5/3.6 can spend thousands of tokens thinking before they write. Prompt Maker turns thinking **off** by default (**Settings → 🧠 How the Brain thinks**), which makes them answer in seconds instead of minutes.
>
> LM Studio can only switch thinking off for models it recognizes, mostly the official releases. Many community fine-tunes ignore the switch. Prompt Maker handles those itself: if a Brain starts thinking when Thinking is Off, it stops it right away and asks again with the thinking already marked as finished. It remembers which Brains need this, and hovering over the Brain in the top bar shows it.
>
> **Muse Glimmer** Brains have no Off at all: they take their thinking level as a line in their instructions, and left alone they think as hard as they can. Prompt Maker writes that line for them. With Thinking **Off** they think a few words and answer in seconds; **Low**, **Medium** and **High** let them think more.

### Brain profiles (Brains)

Open **Models** and switch to **🧠 Brains** to see every model in LM Studio. Prompt Maker fills in each card on its own as you work:

- **LM Studio's facts:** size, quantization, 👁 vision, 🛠 tool calling (which ✦ Ask uses), and the room it was loaded with (its context length), which ✦ Ask uses to know when to fold a long chat.
- **One Brain at a time.** Whenever Prompt Maker asks a Brain to write (a take, a refine, ✦ Ask, the Quick check), every other model loaded in LM Studio is unloaded first, and the Brain is loaded if it isn't: one Brain on your GPU, never two sharing its memory. A Brain comes back with the room it had last. The take's status line says *Loading …* while that happens.
- **Context length** sets how many tokens the Brain can handle at once, including instructions, examples, your idea and its answer. Choose a size or use **Custom…** to enter a number and click **Save**. The Brain uses that size next time, even after a restart. Saving leaves any running models alone. A smaller size uses less graphics memory. A larger size leaves more space for examples, pictures and longer chats. **Automatic** lets Prompt Maker adjust it again.
- **Thinking:** how *Thinking: Off* works on it (LM Studio's switch, Prompt Maker's workaround, turned down to a few words, or it thinks anyway). You can give a Brain **its own Thinking level**, which wins over Settings, e.g. Off for one that rambles and Low for one you like thinking a little.
- **Speed:** seconds per prompt on your machine, from your own runs, plus how often it ran out of room, came back empty or refused.
- **Record:** takes it wrote for image and video models, and how many you rendered or starred.
- **⚡ Quick check:** about 20 seconds. It writes one image prompt and one video prompt and, for vision models, names the colors in a test image. You see the time, word count and whether the prompt needed tidying. It loads the Brain in LM Studio, unloading the models there now, so it only runs when you click it.

Search the cards by name and sort them by **Best fit**, use, name, **Size** or **Your rating**. Click the active use, name, size or rating sort again to reverse it; unrated Brains stay after rated ones in either rating direction. **Best for** ranks the Brains for any of your models. Renders and ⭐ count most, then refines, then the Quick check, and failures count against a Brain. The same ranking puts a **Suggested for …** group at the top of the Brain menu on Create, with the reason ("3 rendered"). Your own word comes before the ranking: each card has one line for your picks: **📌 Your pick for** and a chip per model you keep that Brain for (✕ on a chip lets that pick go), with a menu beside it, **📌 Keep for a model…**, to add one. Your picks lead Best fit (after the Brain in use) and the Brain menu ([📌 Your picks](#choosing-a-brain)). A line that starts **✓ From your renders** is the app's own reading of your results, apart from your picks. There are no built-in opinions about model families: suggestions come only from your runs. A newly downloaded model shows up on its own under *Brains you haven't used or checked yet*.

The full-screen render viewer shows the Brain’s current rating (its face) beside its name. Change the rating there, or click the Brain name to open that Brain’s card. Like what it wrote? **📌 Keep for …** beside it keeps that Brain for the model the prompt was written for.

## Settings

### Appearance

Use **Choose UI theme** (the half-circle icon in the header) or **Settings → Appearance** to choose **Sage**, **Sand**, **Ocean**, or **Midnight**. **Follow system** uses Sage when your device is in light mode and Midnight in dark mode, and follows changes automatically. Sage is the default.

The colors change immediately; controls, drafts, selection and layout stay where they are. Your choice is remembered in this browser without clicking **Save settings**. If browser storage is blocked, switching still works for the current page; the next visit starts in Sage. Everything loads locally. The picker also works in the app’s saved offline copy.

<img src="screenshots/themes.png" alt="The theme picker in Midnight, with previews of Sage, Sand, Ocean, Midnight, and Follow system" width="900">

<details>
<summary><b>Optional collections</b></summary>

In **Settings → Appearance**, scroll below the last theme, **Follow system**. Open **More options**, then **Optional collections**. Check **I’m 18 or older. Show adult poses** to add the **Adult poses…** button to **Pose** and **3D scene**. It starts off and changes immediately in this browser. The settings for looks and LoRAs are separate.

<img src="screenshots/optional-collections.png" alt="Appearance settings with both sections open and the adult poses checkbox still off, below Follow system" width="900">

**Adult poses** opens a gallery of 40 mannequin poses. Filter by **Intimate**, **Erotic** or **Sex**, or search by name. In **Pose**, choosing one opens a new pose and keeps the previous one. A pair comes with both people in place. Pick either person to adjust them.

In **3D scene**, pick a person first to replace their pose and add a partner for a pair. Without a person picked, a choice adds everyone in the pose. You can move the pair together, pick one person in the list, or use **Undo** to take back the whole choice.

Turn the setting off to hide the gallery, poses you saved from it, and their figures in sketches and 3D scenes. Enabling it again brings them back. The rest of your drawings and scenes, pictures sent to Create, renders and downloads stay visible.

</details>

### Loaded models

**Settings → Loaded models** shows what is taking up memory right now: the Brains loaded in LM Studio, and the render models ComfyUI holds on the graphics card, one box per workflow, with how much each holds. Click **Release** beside one to free its memory. Its files stay on disk, and it loads again the next time you use it. **Refresh list** picks up what changed in LM Studio or ComfyUI since you opened the page. While a prompt is being written or a render is running, nothing is released: the page says the graphics card is busy, and you try again once that work is done.

ComfyUI holds one render model in parts: they show as one box, named after the workflow that loads them (*MiniMax H3 Image: a picture from your words*), with the number of parts and what they take in all. The box's **Release** frees all of it. Inside, each part has its file name and what it does: **Main model**, **Reads your prompt** (the text encoder, often the biggest), or **Finishes the picture or video** (the VAE, small); a part can be released on its own with the small **Release** beside it, and only that part loads again at the next render. Parts load one after another as a render goes, so a box can grow while you watch. Two workflows that load the same files (a model and its Edit version) show as the one you rendered with last; a part two loaded workflows share is listed with the one used last. Anything ComfyUI holds that none of your workflows loads comes last, as **Other models**.

<img src="screenshots/loaded-models.png" alt="Settings, Loaded models: the loaded Brains, and the render model as one box named after its workflow, with its parts inside and a Release button" width="900">

ComfyUI lists its models through a small extension that Prompt Maker adds when it starts ComfyUI. So a ComfyUI that was already running when you updated Prompt Maker, or that you started yourself, can't list them yet. The page then says **ComfyUI needs one restart** and has a **↻ Restart ComfyUI** button: click it, then click again to confirm (a restart clears the render queue and frees everything ComfyUI holds). When Prompt Maker can't restart that ComfyUI, close it and start it from **Settings → Services**. For a ComfyUI on another computer, copy the folder `lib/comfy-memory/custom_nodes/prompt_maker_memory` from the app folder into that ComfyUI's `custom_nodes` folder and restart it there.

### Other settings

Choose a section at the left: **Appearance**, **Services**, **Loaded models**, **Brain & prompting**, **Master instructions**, **Rendering**, **Cloud Brains**, **Assistant**, or **Data & updates**. Edits stay in the form when you switch sections or pages; **Save** keeps them.

Settings is a page of cards: **🖥️ Services**, **⬆ Updates**, **⬇ Downloads**, **🗑 Delete everything**, **🔌 LM Studio**, **☁️ Cloud Brains**, **🎨 ComfyUI**, **🧠 How the Brain thinks**, **📜 Master instructions** and **✦ Assistant**. Choosing a section opens its controls; you can fold individual cards by clicking their headers. Settings also shows your data folder and the **version** you run (with the exact commit when installed with git); mention it when you report a problem.

| Setting | Default | What it does |
|---|---|---|
| **Start Prompt Maker with my computer** (Services) | On after the first start with the launcher | Keeps Prompt Maker running in the background and turns on LM Studio's server. See [Start it](#4-start-it). |
| **Start ComfyUI along with it** (Services) | Off | ComfyUI comes up with Prompt Maker. |
| **Connect the second graphics card along with it** (Services) | On | Shown when a link to a second computer's graphics card is set up here. The link comes up with Prompt Maker. |
| **⬇ Downloads** (its own card, in Data & updates) | Your *Downloads* folder, asking each time | The folder downloads go to, and whether to ask first. See [Where downloads go](#where-downloads-go). |
| **↻ Restart** (Services, on the Prompt Maker row) | — | Stops Prompt Maker and starts it again; the page waits and comes back on its own. Whatever needs a restart to take effect offers it right there: **↻ Restart Prompt Maker** in Updates after an update. |
| **⬆ Updates** (its own card) | — | Says which version you have and how it was installed. **Check for a newer version** asks GitHub (only when you click: nothing phones home on its own). If there's a newer one, **⬆ Update to x.y.z** gets it in one click: a copy from GitHub pulls it, a .deb or .rpm install downloads the new package, checks that it arrived whole, and installs it behind the system's own password prompt; then **↻ Restart Prompt Maker**. Updated by hand (a `git pull`, a replaced folder) while Prompt Maker was running? The card says the new version is installed but the old one still runs, with the same **↻ Restart Prompt Maker**, and a message says so when the page opens: until then the old code is what answers, and a setting it doesn't know (like prompt sets saved from a newer page) wouldn't be kept. A Windows install downloads the new installer and runs it quietly (no password): Prompt Maker stops, the new one goes in and starts, and the page comes back on its own. A copy downloaded as a folder can't update itself, so the card opens the downloads page instead. |
| **🗑 Delete everything** (its own card, in Data & updates) | — | Deletes all your sketches and poses and clears the Library by removing saved prompts and everything made from them (renders, the pictures and videos you dropped in, spoken lines), the assistant chat and the jobs, here and in ComfyUI. Renders still in the making are stopped, and Create forgets the idea, picture and chain it was holding. It also takes anything else that isn't your setup in the data folder (a folder or zip of sorted renders, say; the dialog names them first) and every other copy on this computer that Prompt Maker can reach: its own backups of those files, LM Studio's log of what the Brain was asked, the small previews your desktop made of the pictures, and what Prompt Maker's window remembers of what you typed. That last one can only be cleared while the window is closed, so a last step offers **Close Prompt Maker**; open it again and it starts fresh, with the page's own settings (what's folded, sorted, picked) back in place. The dialog says how many saved prompts and renders go; tick *Yes, delete all of it* to unlock **Delete everything**. Your settings, Brains, workflows, LoRAs, chains, batches, looks and voices stay. What it reaches and what it can't: [Deleting for good](#deleting-for-good). |
| **🛡 DoD wipe** (in the Delete everything card and its dialog) | Off | Choose **3 passes** (default) or **7 passes**. Prompt Maker checks the last pass. If a write or check fails, the file stays for another wipe attempt. The switch saves immediately. Deleting takes longer, especially with large videos, and a progress bar shows how far it is. [How the wipe works](#deleting-for-good). |
| **LM Studio URL** | `http://127.0.0.1:1234` | Where LM Studio's server lives. Only this computer or local-network addresses are allowed. |
| **ComfyUI URL** | `http://127.0.0.1:8188` | Where ComfyUI lives (optional, for rendering). Local addresses only. |
| **Clean up ComfyUI's output folder** | Off | After copying a render into your data folder, delete it from ComfyUI's output folder. Only the exact file just copied is deleted, and only when ComfyUI runs on this computer. The output folder is found automatically, from how ComfyUI runs (`--output-directory`) or next to its custom_nodes; set it here only if neither is right. Deleting from Saved prompts removes ComfyUI's copies whether this is on or not, so set the folder in that case even with this off. |
| **ComfyUI folder** and **Start options** | found automatically | Where **▶ Start** in Services starts ComfyUI from, and with which options (live previews are on: `--preview-method auto`). |
| **Thinking** | Off | Reasoning effort for "thinking" models: off, low, medium, high, or the model's default. It's the default for every Brain; a Brain can have its own level on **Brains**. |
| **Top P** | 0.95 | Lower is more focused. *Writing creativity* (the temperature) is set for each run on the Create page. |
| **Max tokens** | 4096 | The cap on each answer. Raise it if you turn thinking on. |
| **⚙ More** (How the Brain thinks: **Top K**, **Min P**, **Repeat penalty**, **Seed**) | empty (LM Studio's own) | For LM Studio Brains only; cloud Brains ignore them, and an empty one isn't sent. **Top K** picks each word from only that many likely ones (20–40 reins in a Brain that wanders off). **Min P** drops words much less likely than the best one (0.05–0.1 keeps small Brains on track). **Repeat penalty** above 1 stops a Brain repeating itself (1.05–1.15 is plenty). **Seed** makes the same idea and settings give the same prompt again, to compare Brains fairly; every take of a run then comes out alike, so leave it empty to create. The fold opens by itself when one is set. |
| **✓ Check each prompt against your idea** (How the Brain thinks) | On | One more short Brain call per take compares it with your idea and puts back any detail the Brain changed; the take says what was put back. |
| **Master instructions** | built-in | Shared rules sent before every model's playbook (output format, faithfulness to your theme…). There's a **Reset to default** button. Until you edit them, you always get the built-in ones of the version you run. |
| **Your prompt sets** (Instructions) | None | Add, rename, edit or remove your own collections of example prompts. Select sets with checkboxes in Create → Prompt options or Fine-tune → Writing.|
| **💻 Let the assistant use my computer** (Assistant) | Off | The assistant may run programs and commands and read and write files outside Prompt Maker (see [The assistant](#-the-assistant)). Only you can switch it. |
| **☁️ Cloud Brains** | none | Optional providers you add with your own API key (see [Offline](#offline)). |

**Environment variables** (optional):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `5317` | Port for the web app. |
| `HOST` | `127.0.0.1` | Interface to bind. ⚠️ There's no login, so don't expose it to a network you don't trust. |
| `PROMPT_MAKER_DATA` | [per-user data folder](#your-data) | Where your settings, history, images, renders, workflows and playbooks are stored. |
| `LMS_BIN` | `~/.lmstudio/bin/lms` | Path to LM Studio's `lms` tool, used by the **▶ Start it** button; where **⬇ Set up LM Studio** puts it. |
| `FFMPEG_BIN` / `FFPROBE_BIN` | the copy in the data folder, else `ffmpeg` / `ffprobe` | Optional, for motion videos: previews of videos the browser can't play, 24 fps copies, cutting and joining. **⬇ Set up ffmpeg** puts a copy in `ffmpeg/bin` in the data folder, which is looked at before the system's. |

## Offline

- **It runs on your computer.** Out of the box, the app talks only to your own LM Studio, and to your own ComfyUI if you render. No cloud provider is switched on when you get it.
- **Cloud Brains are your choice.** If you add a provider in **Settings → ☁️ Cloud Brains** (OpenRouter, Anthropic, OpenAI, Google Gemini, xAI Grok, Kimi, DeepSeek, Mistral, Groq, or any OpenAI-compatible service), its models show up in the Brain menu marked ☁️. Before you switch to one, Prompt Maker asks, because what you write with it (your description, any image, the playbook and the instructions) goes to that provider. You can tell it not to ask again for a provider, and bring the questions back any time. Your API keys stay in your data folder, readable by you only, and never come back to the page. The provider list comes with the app; each provider's model list is fetched from the provider only once you've added your key.
- **ElevenLabs is your choice too.** If you connect it in **Voices & sound**, the words you ask to be made and the voice go to ElevenLabs, when you click. Your key stays in your data folder, readable by you only, and never comes back to the page. If you don't connect it, nothing goes there.
- **It refuses anything else.** The LM Studio and ComfyUI URLs must be this computer or a local-network address; internet URLs are rejected.
- **Nothing external loads.** The page's Content-Security-Policy blocks external scripts, fonts and trackers, and the fonts are bundled.
- **Nothing else is sent anywhere.** No accounts, no telemetry.
- **Model downloads only when you click.** **⬇ Download** (for a model file a workflow needs, see [Missing models](#missing-models)) and **⬇ Get** in **⬇ Model files** fetch that file from Hugging Face into ComfyUI's models folder. Opening **⬇ Model files** asks Hugging Face how big the files you don't have are (a HEAD request per file, no download) and whether the ones you have changed since (one request per model page, naming those files; your files themselves are never sent, and the same question is asked a few times a day while ComfyUI runs). A Hugging Face token you connect there is checked once with huggingface.co (who it belongs to) and sent with those requests to huggingface.co only; it stays in `huggingface.json` in the data folder, readable by you only, and never reaches the page. **⬇ Get more** (LoRAs) asks civitai.com which LoRAs exist for the selected model when you open or search it, shows their previews through Prompt Maker (the page itself loads nothing from elsewhere), asks it about one LoRA when you open it, and downloads a LoRA only when you click ⬇ Get; **↻ Check for updates** sends Civitai a fingerprint (SHA-256) of each LoRA it doesn't know yet, never the file, and Fine-tune → Rendering asks about the LoRAs it already knows a few times a day. A Civitai API key you connect is checked once with civitai.com and sent with downloads to civitai.com only; it stays in `civitai.json` in the data folder, readable by you only. The set-ups you start yourself fetch from GitHub and PyPI (ComfyUI), lmstudio.ai (LM Studio), GitHub (ffmpeg) and, through LM Studio's own downloader, Hugging Face (the Brain). Nothing is downloaded otherwise, and no other site.
- **Your renders belong to this app.** Another website open in your browser can't fetch your renders, pictures or videos from Prompt Maker, just as it can't use the rest of the app.
- **Its own window.** The launcher opens Prompt Maker as an app window with its own browser profile in the data folder, like a desktop app.
- **Renders keep their recipe.** ComfyUI writes its job into every file it saves (the prompt, model, LoRAs, seed and settings), and Prompt Maker's copy keeps it, so a render you share can be made again, and **📜 Recipe inside** reads it back.
- **Localhost only by default.** The web server binds to `127.0.0.1`, so other devices can't reach it.
- **Protected from websites you visit.** Requests from other websites (cross-site requests) and DNS-rebinding tricks are rejected, so a web page can't quietly drive your local Prompt Maker.

## Your data

Everything personal lives in a per-user data folder, **outside the app folder**, so none of it can end up in git, and updating or re-cloning the app never touches it:

| System | Data folder |
|---|---|
| Linux | `~/.local/share/prompt-maker` (or `$XDG_DATA_HOME/prompt-maker`) |
| macOS | `~/Library/Application Support/Prompt Maker` |
| Windows | `%APPDATA%\Prompt Maker` |

Set `PROMPT_MAKER_DATA` to use another folder. **Settings** shows the folder in use.

```
<data folder>/
├── settings.json   # your settings, including your master instructions
├── history.json    # every generation, its versions and its renders (each .json keeps a .bak copy from before its last save)
├── recently-deleted.json # what you deleted in the last 30 days, to bring it back (its files stay in renders/ and images/ until then)
├── sketches.json   # editable sketches, their labels and the last sketch you opened
├── sketch-pictures/  # pictures you brought into a sketch (removed 30 days after the last sketch or picture that used them is gone)
├── scene-models/  # 3D models you brought into a 3D scene (removed 30 days after the last scene or picture that used them is gone)
├── stories.json    # your stories: the script, the scenes, and which picture and clip you picked for each
├── story-work.json # what your stories are still having made, so Stop and a restart lose nothing
├── films.json      # the films in the Video editor: which part of which video, in which order, and the sounds under them
├── finish/         # your repairs in Finish a picture: your paint, each try and the larger picture (goes with its picture; unfinished work after 30 days)
├── page-versions/ # earlier versions of your sketches, poses, 3D scenes, stories and films, and the deleted ones (30 days)
├── poses.json      # the poses you made in Pose and the last one you opened
├── images/         # images you've used (deduplicated), and the frames the Brain saw of each motion video
├── image-sources/  # the pose, sketch or 3D scene behind a picture you sent to Create (goes when the picture goes)
├── videos/         # motion videos for character animation (deduplicated), and browser previews of H.265 ones
├── renders/        # images and videos rendered with ComfyUI (move one out and it leaves the app; put it back and it returns)
├── workflows/      # ComfyUI workflows you've attached, with their setup
├── chains/         # chains you saved or edited
├── providers.json  # cloud providers you added, with your API keys (readable by you only)
├── huggingface.json # your Hugging Face token, for the model files behind an account (readable by you only)
├── civitai.json    # your Civitai API key, for the LoRAs and models Civitai hands to an account only (readable by you only)
├── elevenlabs.json # your ElevenLabs key, if you connected it (readable by you only)
├── people.json     # the people you keep: their names, what they look like, and whose voice is whose
├── people/         # your copies of their photos
├── sounds.json     # the speech, sound effects and music you made: their words, settings and stars
├── sounds/         # their files
├── model-files.json # the fingerprint of a model file that was read to check for a newer version, and the versions you said "not now" to
├── loras.json      # what each LoRA file is (its name and version on Civitai), to tell you when a newer one is out
├── brains.json     # what the app learned about each Brain: thinking, speed, Quick check, its own Thinking level, your rating and 📌 picks
├── assistant.json  # the assistant conversation
├── jobs.json       # the assistant's jobs: their plan, progress and log (the newest 30)
├── render-order.json # the order you dragged 🎞 Your renders into
├── library-folders.json # your Library folders and which render is in which (the files themselves don't move)
├── holds.json      # the pictures and videos your Create page still holds (so tidying up leaves them alone)
├── looks.json      # looks you made (Your idea → ＋ Your own look…)
├── sizes.json      # sizes you typed (Make it yours → ✎ Type your own size…), per model
├── dials.json      # Make it yours as you left it, per model (shape, size, duration, length, how imaginative)
├── rendering.json  # renders sent to ComfyUI and not yet kept (ids and settings only), so a restart picks them up
├── window-prefs.json # the page's own settings, held while 🗑 Delete everything wipes the window's storage (gone once the page has them back)
├── *.json.bak      # each file as it was before its last save (a save that deletes something keeps none)
├── browser/        # Prompt Maker's window: its own browser profile, apart from your everyday browser
└── models/         # playbooks you added or edited
```

- **The app folder is read-only to the app.** The only playbooks in it are the built-ins in `playbooks/`.
- **Back up the data folder** to keep everything.
- **3D scene** keeps up to 200 scenes with up to 100 things in each, about 8 MB together. Imported 3D models are stored separately. Earlier versions stay for up to 30 days.
- **Pose** keeps up to 100 poses, and earlier versions of them for 30 days. **Use on Create** saves a separate PNG in `images/`, and a copy of the pose in `image-sources/`. **Delete everything** clears all of it.
- **Sketch** keeps up to 100 drawings with up to 5,000 marks each, about 16 MB together (pictures in them don't count), and earlier versions of them for 30 days. **Use on Create** saves a separate PNG in `images/`, and a copy of the sketch in `image-sources/`. **Delete everything** clears all of it. Files you downloaded outside the data folder stay where you put them.
- **A damaged file doesn't stop the app.** If a file can't be read (a power cut at the wrong moment, a full disk), Prompt Maker uses the copy from before its last save (`.bak`), so at most your last change is lost. The damaged file is kept next to it as `….damaged-…`, and nothing is tidied away while a damaged Saved prompts is set aside.
- **Upgrading from an older version?** Older versions kept data in `./data` inside the app folder. It moves to the data folder automatically the first time you start the new version; if the data folder already has a Saved prompts, the old one is added to it.

### Deleting for good

**What you delete waits for 30 days** in [Recently deleted](#recently-deleted), so you can bring it back. To remove it at once, choose **Delete for good** there, or switch the DoD wipe on: then every delete is for good.

**What deleting for good does.** For a render, a take or a card it removes its files from the data folder and from ComfyUI's folders, takes its words out of the assistant chat and the jobs, and keeps no backup copy (`.bak`) with it still inside. Where your desktop keeps small previews of pictures by file (Linux), the preview goes too. A single delete doesn't touch LM Studio's log or what the window remembers: 🗑 Delete everything does.

A **sketch, pose, 3D scene, story or film in the Video editor** you delete can be brought back for up to 30 days. To remove it at once, open **🕘 Earlier versions** there and choose **Delete for good**.

**An ordinary delete** removes the file's name. A recovery tool may still be able to find its contents.

**🛡 DoD wipe** is off by default. Switch it on under **Settings → Data & updates → 🗑 Delete everything**. It also applies when you delete just one render or card (which then skips Recently deleted), and when Prompt Maker removes an older backup during a save. [See the setting](screenshots/wipe.png).

Choose **3 passes** or **7 passes** in Settings or in the confirmation dialog. Either control saves the same preference immediately. Turning the wipe off keeps your choice for next time. A deletion already underway keeps the count it started with.

1. With **3 passes**, Prompt Maker writes zeros, then ones, then random data. With **7 passes**, it runs that sequence, adds a fresh pass of random data, then repeats the three-pass sequence with new random data at the end. Prompt Maker asks the system to save each pass to disk before continuing.
2. It reads the entire last pass back and compares each chunk with what it wrote. On Linux, if system Python is available, it first asks the system to discard cached data for that file. The system may decline. The check runs either way.
3. After the check passes, Prompt Maker empties the file, gives it three progressively shorter random names and deletes it. It asks the system to save the folder changes after renaming and after deletion where supported.

**While a wipe runs, a progress bar shows how far it is.** It appears whenever you delete something with the DoD wipe on: in the dialog you started from for [model files](#making-room-deleting-model-files), Brains and **🗑 Delete everything**, and in the bottom left corner of the page for renders, takes and cards. It names the file being written over and the pass (*Writing over … · pass 2 of 3*, then *Checking the last pass*), counts the files, shows a percentage and, for a long one, about how long is left. Leave your computer on until it says **✓ DoD wipe done**, with how many files were written over, checked and deleted. Deleting your own work also takes its backup copies and previews, so that count can be higher than what you picked. If some files could not be written over, the bar turns red and says they are still on the disk. [See the bar](screenshots/wipe-progress.png).

**If a write or check fails**, the file stays in place. Close any program using it, check disk space and permissions, and try deleting it again. The contents may already be partly or completely overwritten. Other files in the same operation may already be gone. If another name points to the same file (a hard link), Prompt Maker removes only the selected name while any other name remains. A shortcut's target also stays.

Both options work on the files being deleted. Neither fills the free space on your drive. Larger files take longer. For [model files](#making-room-deleting-model-files) and [Brains](#choosing-a-brain), you can untick the wipe for that one delete.

**🗑 Delete everything** also looks for copies in these places.

- every backup and set-aside copy of your saved prompts, chat and jobs (`.bak`, `.damaged-…`);
- **anything else in the data folder that isn't your setup**: folders inside `renders`, `images` and `videos`, a folder of renders sorted by rating, a zip of them, an old export. The dialog names them and says how many files each holds, so move out what you want to keep. In a data folder you picked yourself (`PROMPT_MAKER_DATA`), only what is named after your work goes (`renders…`, `images…`, `videos…`, `history…`, `prompts…`);
- **everything the ComfyUI that Prompt Maker set up made or was given**: its `output`, `temp` and `input` folders. In a ComfyUI you installed yourself, only the copies of Prompt Maker's renders and pictures go: what you made there directly stays;
- **LM Studio's server log**, which quotes every idea you typed and every prompt the Brain wrote. All of it goes, since the log doesn't say which app asked;
- **the desktop's previews** of your pictures and videos (Linux), also of ones you deleted earlier;
- **what Prompt Maker's window remembers**: the browser it runs in keeps text you typed, the pages it opened and the names of files it downloaded in its own files, and they can only be cleared while the window is closed. So the last step offers **Close Prompt Maker** (on Windows, close the window yourself when it asks). Choose **Later** and they go the next time the window closes.

If something can't be deleted, the message at the end starts with **Cleanup incomplete** and says what is still there.

**What a file wipe cannot reach**

- files you saved, exported or shared somewhere else, and anything you sent to a **Cloud Brain** (it stays with that service);
- LM Studio or ComfyUI running on **another computer**: Prompt Maker says so when it couldn't reach a copy;
- **your everyday browser**, if you open Prompt Maker there instead of in its own window: clear that browser's data for the site;
- on Windows and macOS, the system's own previews of pictures (they sit in one database Prompt Maker can't edit);
- files deleted **before** the DoD wipe was switched on: nothing is left to write over, the disk has to reuse or clear that space;
- an **SSD** can keep older data in other storage cells. Snapshots, backups and filesystems that write changes to a new location can also retain older copies. A successful check only confirms the contents readable through the current file.

## Troubleshooting

Inside the app, **Help → Something isn't working** opens this list, and the search at the top of Help finds the words of a message you see on screen.

<details>
<summary><b>"Prompt Maker's server isn't running" banner</b></summary>

The page is open but the app behind it stopped. Click **▶ Start Prompt Maker** in the banner (the first time, allow your browser to open Prompt Maker), or open Prompt Maker from your app menu. The page reconnects on its own. If neither is there, run `./start.sh` in the app folder once: it sets both up. To keep it running from now on, switch on *Start Prompt Maker with my computer* in **Settings → Services**.
</details>

<details>
<summary><b>"LM Studio's server is off" banner</b></summary>

Nothing is answering on the LM Studio URL. Click **▶ Start it** in the banner; it runs `lms server start`, which works whether the LM Studio app is open or not. The app reconnects on its own as soon as the server is back. When LM Studio isn't on this computer at all, the banner says so and offers **⬇ Set up LM Studio** instead (see [Setting up LM Studio](#setting-up-lm-studio-and-a-brain-that-can-see)).

Keep in mind that **opening** the LM Studio app doesn't turn its server on, unless "start server on launch" is enabled in its Developer tab. **Quitting** the app turns the server off.
</details>

<details>
<summary><b>"… can't see pictures, only words"</b></summary>

The Brain you picked can't see pictures. Pick one marked **👁 Sees pictures** in the **Brain** menu (the note under your picture has a button that does it), or remove the picture.
</details>

<details>
<summary><b>"The brain ran out of room" / empty prompt</b></summary>

The model used up all its tokens, usually by thinking. Set **Thinking** to *Off* under **Settings → 🧠 How the Brain thinks**, or raise **Max tokens** there. If the message says the Brain *kept thinking even with Thinking: Off*, that model can't be stopped from thinking: raise **Max tokens**, or pick another Brain.
</details>

<details>
<summary><b>The assistant answers "LM Studio error: The number of tokens to keep … is greater than the context length"</b></summary>

The Brain was loaded in LM Studio with too little room for the assistant, which sends more along than writing a prompt does (about 14,000 tokens, plus the chat and the answer; small models often load with 8,192). With **Automatic** context length, Prompt Maker loads the Brain with enough room by itself, so this happens only with a size you saved yourself, a model that can't take more, or a graphics card without the memory for it. The assistant folds earlier steps into a note before this happens, and once more when LM Studio reports it; if the message still shows, the Brain has too little room even for one turn. On **Brains**, set **Context length** to **Automatic** or 32,768 tokens, or pick another Brain, then try again.
</details>

<details>
<summary><b>"LM Studio error (400): Failed to load model …" and nothing more</b></summary>

LM Studio couldn't open that Brain's file, and it doesn't say why. Most often the file is newer than the engine LM Studio loads it with (a Brain made or downloaded in the last few days, with an engine from weeks ago). In the LM Studio app, open **Settings → Runtime**, update the **llama.cpp** engine and pick the newest one for your graphics card (on an NVIDIA card, the one with *CUDA* in its name; the plain one runs on the processor only and is very slow). Without the app, `lms runtime update` and `lms runtime select` do the same. Then load the Brain again. The exact reason is in LM Studio's log (**Developer → Logs**).
</details>

<details>
<summary><b>"LM Studio error (400): Failed to load model … ENOENT … mkdtemp '…/.internal/temp/…'"</b></summary>

LM Studio keeps a scratch folder inside its own data and writes a small file there each time it loads a model. The folder goes missing when LM Studio's background server is closed while the LM Studio app is open: the app then can't load any model until it is restarted. Prompt Maker puts the folder back on its own and asks LM Studio once more, so you shouldn't see this; if you still do, restart LM Studio.
</details>

<details>
<summary><b>"This request needs about … tokens and … has room for …"</b></summary>

With **Automatic** context length, Prompt Maker normally starts at 16,384 tokens if the Brain and graphics card allow it. For a larger request it tries to load the Brain with more room. A Brain that was loaded in LM Studio with far more (some models allow over a million tokens, which takes many gigabytes of the graphics card away from your renders) is loaded with 131,072 at most the next time Prompt Maker loads it. A size you saved on **Brains** stays fixed. If the request is too big, Prompt Maker sends fewer examples while keeping your instructions. If even that fails, choose a larger **Context length** or a Brain with more room. **Give it room for … and write again** saves the larger size and retries right away. If loading fails for lack of graphics memory, choose a smaller size or a smaller Brain.
</details>

<details>
<summary><b>The Brain menu is empty right after starting LM Studio</b></summary>

LM Studio takes a few seconds to index your models after its server starts. Prompt Maker keeps checking and fills the menu in on its own.
</details>

<details>
<summary><b>Prompts come out too long or too short</b></summary>

Check the model’s **length guide** in Models. A range like 70–120 words gives Prompt Maker a limit it can enforce while the Brain writes. If the answer is too short, try a longer target or another Brain.
</details>

<details>
<summary><b>The first prompt is slow</b></summary>

LM Studio is loading the model into memory; the take shows "Loading … into memory". After that, runs are fast. With an 8B model on a GPU, expect a few seconds per take.
</details>

<details>
<summary><b>Port 5317 is already in use</b></summary>

Another copy is probably running. Open http://127.0.0.1:5317, or start on another port with `PORT=5400 npm start` (Windows PowerShell: `$env:PORT=5400; npm start`).
</details>

<details>
<summary><b>"Can't reach ComfyUI"</b></summary>

Click **▶ Start ComfyUI** on the message itself, **▶ Start it** next to *ComfyUI offline*, or **▶ Start** in **Settings → Services**. The message goes away on its own as soon as ComfyUI answers, however it was started. If Prompt Maker can't find ComfyUI, enter its folder under **Settings → ComfyUI**. Also check the URL with **Test connection**. The render bar reconnects on its own once ComfyUI answers.
</details>

<details>
<summary><b>"Your ComfyUI doesn't have a model this workflow needs"</b></summary>

The workflow loads a model file that isn't in ComfyUI's models folders. Click **⬇ Download** in Fine-tune → Rendering (see [Missing models](#missing-models)). Without a download link, get the file where the workflow came from and put it in the folder Fine-tune → Rendering names; the notice goes on its own.
</details>

<details>
<summary><b>The disk is full, or a download stops for lack of room</b></summary>

Model files are what takes the room: often 20 to 60 GB a model. Open **⬇ Model files** (Models page, or Settings → Services): it says what each file takes and how much is free, and **🗑 Delete** takes the files of a model you no longer use off the disk (see [Making room](#making-room-deleting-model-files)). Start with **📦 Not used by any workflow here** at the end of the list: nothing in Prompt Maker loads those. LM Studio's Brains take room too: the **🗑** on a row of the [Brain menu](#choosing-a-brain) deletes one you no longer use. A download that stopped carries on from where it was once there is room.
</details>

<details>
<summary><b>"ComfyUI would skip part of this workflow"</b></summary>

ComfyUI checked the workflow and found a part it can't run (it names the node and why, often a missing model or a value it doesn't accept). It would have run the rest without the result, so Prompt Maker stopped the render instead. Fix what it names (in ComfyUI if it's in the workflow itself), then **↻ Update** the workflow in Fine-tune → Rendering.
</details>

<details>
<summary><b>"This workflow uses nodes your ComfyUI doesn't have"</b> (adding a workflow)</summary>

The workflow needs custom nodes that aren't installed. In ComfyUI, open **Manager → Install Missing Custom Nodes**, restart, then add the workflow again.
</details>

<details>
<summary><b>"This workflow uses a node your ComfyUI doesn't have right now"</b> / <b>"Node 'X' not found"</b></summary>

A node the workflow uses isn't in ComfyUI at the moment. Fine-tune → Rendering says which, and when the node's pack is installed but didn't load when ComfyUI started, which pack and why (from ComfyUI's log: usually a Python package that broke or an update the pack hasn't caught up with). Fix the pack in ComfyUI (**Manager → Try fix**, or install what the reason names), then **↻ Restart ComfyUI** in the notice and **↻ Check again**. *Needs a newer ComfyUI*: click **⬆ Update ComfyUI** (the node comes with ComfyUI itself, so no node pack has it). A notice that names a node pack offers **⬇ Install** for it. Otherwise, install the pack that has the node (**Manager → Install Missing Custom Nodes**) and restart. See [Keeping ComfyUI up to date](#keeping-comfyui-up-to-date). See [Missing models](#missing-models).
</details>

<details>
<summary><b>"This browser can't play that video"</b> (motion video)</summary>

Prompt Maker reads the motion video in your browser to show it and to take frames for the Brain. MP4 (H.264) and WebM always play; H.265 (HEVC) phone videos and ProRes often don't. With [ffmpeg](https://ffmpeg.org) installed (**⬇ Set up ffmpeg** in Settings → Services, or under the video, does it in one click; see [Setting up ffmpeg](#setting-up-ffmpeg-video-tools)), Prompt Maker makes a preview the browser can play, on its own. Without it, the video is still used for rendering, but the Brain can't see the moves: describe them in the theme, or convert the video to MP4 (H.264).
</details>

<details>
<summary><b>"This workflow needs a motion video"</b></summary>

The workflow has a *Load Video* node mapped as the motion video, but the take has none. On Create, add a motion video in Add an image (Wan Animate 2), then create again: the motion video is kept with each take.
</details>

<details>
<summary><b>A workflow doesn't convert or render quite right</b></summary>

Prompt Maker converts saved workflows itself. It handles bypassed nodes, reroutes, primitives, subgraphs and so on, and was checked against ComfyUI's own conversion on real workflows. A few exotic custom widgets can still differ. If one misbehaves, export it from ComfyUI with **Workflow → Export (API)** and upload that file instead.
</details>

<details>
<summary><b>"This workflow needs an image"</b></summary>

The workflow has a Load Image node mapped as the image input, but the take has no image. Add an image on the Create page, or pick a text-to-image/video workflow.
</details>

## Platform support

| | Linux | macOS | Windows |
|---|---|---|---|
| The app (`npm start`) | ✅ tested | ✅ should work | ✅ tried on one PC |
| One-click install (bundled Node, app menu, start with the computer, updates from Settings) | ✅ the .deb and the .rpm | — | ✅ the installer |
| Everything else set up on first start (ComfyUI with its own Python and PyTorch, LM Studio, a Brain that sees, ffmpeg) | ✅ from Settings, the banner and Create, each in its own dialog (LM Studio as its headless service) | — | ✅ tried on one PC (Intel Arc); ffmpeg's part not yet |
| Launcher and setup (app menu, start with the computer) | ✅ `./start.sh` | ⚠️ needs `open` instead of `xdg-open` | ✅ `start.bat`, tried on one PC |
| **■ Stop** ComfyUI, and **■ Stop everything** | ✅ | ⚠️ only a ComfyUI that Prompt Maker started | ⚠️ written; Prompt Maker's own stop tried, ComfyUI's not yet |
| **▶ Start it** (LM Studio server) | ✅ | ✅ should work | ⚠️ written, not yet tried with LM Studio installed |
| Test suite | ✅ | ⚠️ expects Chrome as `google-chrome` | ⚠️ same (the installer has its own check, `packaging\windows\check.ps1`) |

Developed and tested on Linux with Chrome; the Windows installer and launcher were tried on one Windows 11 PC (2026-10-20). Reports from macOS, Windows, Firefox and Safari are welcome.

## Development

No build step: edit a file and refresh the browser (restart the server after changing `server.js` or `lib/`).

**How the assistant is built.** It is an agent harness around a local Brain, and the app, not the Brain, owns the structure of what runs. A request about scenes becomes a `shot_list` tool call: the Brain fills in a fixed shape (`T('shot_list', …)` in `public/app.js`), `checkShots()` validates every slot against the user's words and throws the reason back to the Brain as the tool's error (a validation loop: the Brain fixes that slot and sends the whole list again), `compileShots()` writes the steps deterministically, the draft waits on 🗂 Jobs for approval, and the jobs engine (`runJobs`, `runJob`, `jobStep`) runs the steps as a durable job saved after every step (`jobs.json` in the data folder), paused and resumable after a reload. Where the list asks for the best still, `brainPicks()` has a vision Brain judge the renders. Other jobs (a folder of pictures, a settings sweep) go through `start_job`, a sheet of free steps the app checks the same way. The test suite (`tests/ui.test.mjs`) runs the whole path in a headless browser against a scripted Brain (`tests/mock-lmstudio.mjs`) and a mock ComfyUI (`tests/mock-comfyui.mjs`), so a change to a check or the compiler is caught without a GPU. The Brains themselves are tried with `node tests/brain-eval.mjs`: it starts the app in a throwaway folder against your real LM Studio (with the test suite's stand-in voice engine, so a list that makes a voice goes through), types a handful of shot-list requests into ✦ Ask the way you would, and scores each Brain on how often its list is right the first time (models, counts, seconds, the person, the line and its voice, the join), how often it's right after the app sent the list back, and how long a request takes; the table lands in the data folder's `brain-eval/`, written again after every Brain, so a run stopped early keeps what it had. Every call to its browser has a deadline and a tab that stops answering is replaced (a wedged tab once held a run all night), and a Brain that doesn't answer in time is marked and the next one tried. Run it when the shot list's tool text changes, or to choose a Brain for the night's jobs (not while a job is using LM Studio: it switches the loaded model).

```
prompt-maker/
├── server.js               # HTTP server: API, streaming, static files
├── lib/
│   ├── lmstudio.js         # LM Studio client: model list, streaming chat, start server, a Brain's files (🗑)
│   ├── cloud.js            # cloud Brains: providers you add yourself, with your own key
│   ├── brains.js           # what the app knows about each Brain: its record, and the Quick check
│   ├── prompt.js           # builds the messages sent to the Brain (master rules + playbook + request)
│   ├── assistant.js        # the assistant: its instructions, and a guide it searches, made from this README
│   ├── computer.js         # the assistant using this computer (opt-in): commands, programs, files
│   ├── folders.js          # folders of pictures on this computer, for the assistant's jobs (read-only)
│   ├── store.js            # file storage in your data folder: models, settings, history, images, renders
│   ├── wipe.js             # deleting for good: every delete goes through here; the 🛡 DoD wipe (three or seven passes over a file) and how far it is (the progress bar asks GET /api/wipe), the desktop's previews
│   ├── comfy.js            # ComfyUI client: status, saved workflows, queue, live progress, downloads
│   ├── comfy-convert.js    # saved (editor) workflows → API format, incl. subgraphs & bypass
│   ├── workflows.js        # attached workflows: auto-mapping and building the prompt to queue
│   ├── models.js           # the model files a workflow loads: missing ones, ones in a subfolder, downloads, what they take on the disk, deleting them
│   ├── videotools.js       # optional ffmpeg help for motion videos: what's in one, browser previews, steady, smooth and cropped copies
│   ├── services.js         # starting and stopping LM Studio's server, ComfyUI and Prompt Maker (Settings → Services)
│   ├── autostart.js        # setting up the computer: app-menu entry, Start button link, starting with the computer
│   ├── launch.js           # Windows: starts the server in the background (no window) and opens the app window, for start.bat
│   ├── browser-profile.js  # the window's own browser profile: its title bar, and clearing what it remembers of what you typed
│   ├── comfy-setup.js      # one-click ComfyUI set-up: its own Python (uv/venv on Linux, embedded on Windows), PyTorch for the card, its packages
│   ├── ffmpeg-setup.js     # one-click ffmpeg set-up: a ready-made build into ffmpeg/ in the data folder
│   └── setup.js            # LM Studio's set-up (its headless service on Linux, its installer on Windows) with a Brain that sees; Windows' first-start screen
├── public/                 # the web app (plain HTML/CSS/JS, bundled fonts; sw.js keeps a copy so the page opens while the server is off)
├── playbooks/              # the built-in model playbooks (read-only to the app)
├── chains/                 # the starter chains (read-only to the app)
├── workflows/              # the workflows that come with the app, one folder per model id, added to each model by itself (read-only to the app; no prompts, seeds or pictures in them)
├── tests/
│   ├── mock-lmstudio.mjs   # fake LM Studio for tests
│   ├── mock-comfyui.mjs    # fake ComfyUI (HTTP + WebSocket progress) for tests
│   └── ui.test.mjs         # end-to-end suite (headless Chrome)
├── scripts/
│   └── launch_branch       # runs Prompt Maker from a git branch in place of what runs now (scripts/launch_branch main goes back)
├── packaging/
│   ├── linux/              # the .deb and the .rpm: build.sh builds them with a bundled Node, check-install.sh tries them on a throwaway computer
│   └── windows/            # the Windows installer: build.ps1 (Inno Setup, prompt-maker.iss), check.ps1 tries it, ico.mjs makes the icon
├── start.sh                # Linux launcher
└── start.bat               # Windows launcher (double-click): lib/launch.js starts the server hidden and opens the app window
```

### Tests

```bash
npm run test:ui
```

The suite runs the real app against a mock LM Studio and a mock ComfyUI in headless Chrome, and uses a temporary data folder so your models and history are never touched:

- **Real clicks:** it uses real mouse events, so a button hidden under something else fails.
- **Coverage:** generating, refining, versions, images, a dropped file's recipe, errors, stopping, Saved prompts, Models, Settings, keyboard use, ComfyUI workflows, rendering, the Library and security checks.
- **Strict:** it fails on any console error.
- **Layout:** it checks for sideways scrolling at six screen sizes, from 360px phones to 1920px desktops.

Screenshots go to `/tmp/prompt-maker-ui/` (or `$SHOTS`). The suite needs Node 22+ and Chrome installed as `google-chrome`.

`node --test tests/wipe.test.mjs` checks deleting for good on a throwaway folder: both overwrite sequences, verification failures, retries, renaming, folder cleanup, backup rotation, desktop previews and what the progress bar is told. `node --test tests/help.test.mjs` checks the Help page's reading of this guide: every link leads to a heading or a picture that exists, nothing in the guide comes out as live HTML, and the search finds what's there. `node --test tests/model-versions.test.mjs` starts the app with the mock ComfyUI and its fake Civitai and checks a newer version of a model being offered and set up, and ✨ Set it up on a file downloaded by hand. `node --test tests/model-files.test.mjs` checks 🗑 Delete in ⬇ Model files on a throwaway ComfyUI folder: what's listed as not used, that nothing outside ComfyUI's model folders can be deleted, a file a render is using, a shortcut, and the wipe. `node --test tests/brain-delete.test.mjs` checks 🗑 in the Brain menu with a stand-in for LM Studio's lms tool: which files are a Brain (its parts, the file that lets it see), what's left alone, and the folders it leaves empty.

`node --test tests/gpu-lines.test.mjs` checks who gets a graphics card: one piece of work at a time on this computer's card, and a render going to a second card only when this one is taken. It needs no ComfyUI, LM Studio or graphics card.

To retake the guide's screenshots, run `node tests/demo-shots.mjs wipe wipe-progress model-update model-setup help create fine-tune loras shape-menu batch-tests gallery render-again ratings sketch models voices comfy-setup lms-setup model-files model-delete ask themes prompt-sets desktop-shortcut optional-collections system-prompt brain-picker your-picks brains hugging-face workflow-help place-and-person video-editor loaded-models shared-render moss-pose flux-edit live-thinking finish`. It builds two demo copies of the app using mock services and the sample renders in `docs/renders/`. It saves the pictures in `/tmp/promptmaker-demo/shots/` and stops both copies. Review the screenshots before copying them into the guide. Keep prompts and personal data out of the pictures.

For the 1.63 changes, including parameter cycles, Brain ratings/thinking, voice storage, and GPU coordination, see the [24-item update log](prompt-maker-updates.md).
