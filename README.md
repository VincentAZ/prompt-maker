<div align="center">

# ✦ Prompt Maker

**Say what you want to see, in plain words, and get pictures and videos made on your own computer.**
Start from an idea, a photo, or both. It writes for each model the way that model likes, keeps the same person from shot to shot and gives them a voice. Keep the ones you love, compare them side by side, find them again later. Twenty-one models are ready to go, and you can add your own. Prompt Maker is free and **runs on your own computer**. You choose whether to connect an account or cloud service.

![Node 20.11+](https://img.shields.io/badge/node-%E2%89%A520.11-339933?logo=node.js&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Runs locally](https://img.shields.io/badge/runs-on%20your%20computer-8b5cf6)
![Powered by LM Studio](https://img.shields.io/badge/Brain-LM%20Studio-ff4d8d)
![Renders with ComfyUI](https://img.shields.io/badge/renders-ComfyUI-22d3ee)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<a href="docs/renders/film-fisherman.mp4"><img src="docs/renders/film-fisherman.webp" alt="A fisherman's story in four scenes: mending his net at dawn, laughing over cards in a harbor bar, steering through a storm, walking home at night" width="760"></a>

**One man, four scenes, 22 seconds.** Made here, on one computer. [Watch it with sound](docs/renders/film-fisherman.mp4).

### [⬇ Download for Windows or Linux](https://github.com/VincentAZ/prompt-maker/releases/latest)

Free. Open the file, and the first start helps you get the rest. [On a Mac, or from the source](#get-it)

</div>

---

## Made with Prompt Maker

Every picture and clip below was made on one home computer with Prompt Maker, ComfyUI and free models. No retouching.

<table>
<tr>
<td><img src="docs/renders/fisherman-dock.webp" alt="A fisherman mending an orange net on a misty dock at dawn" width="300"></td>
<td><img src="docs/renders/woman-cafe.webp" alt="A woman reading in a café by the window" width="300"></td>
<td><img src="docs/renders/lighthouse-storm.webp" alt="A lighthouse in a storm, a wave breaking against its rock" width="300"></td>
</tr>
<tr>
<td><img src="docs/renders/street-musician.webp" alt="A street musician playing guitar at night" width="300"></td>
<td><img src="docs/renders/mountain-lake.webp" alt="A mountain lake at dawn, the peaks reflected in still water" width="300"></td>
<td><img src="docs/renders/woman-bicycle-rain.webp" alt="A woman in a yellow raincoat cycling through a rainy street" width="300"></td>
</tr>
<tr>
<td><img src="docs/renders/old-man-dog.webp" alt="An old man and his dog on a bench above a misty valley" width="300"></td>
<td><img src="docs/renders/surfer-sunset.webp" alt="A surfer carrying his board out of the waves at sunset" width="300"></td>
<td><img src="docs/renders/hands-dough.webp" alt="A chef's hands kneading dough" width="300"></td>
</tr>
</table>

You don't write the long, technical prompts these models want. You type a few words and the **Brain** (an AI model, normally one running on your own computer) writes the prompt for you, in the way each model likes best.

## What you get

- **Pictures and videos from a few words, or from your own photo.** Choose a task from the icon row—make or edit a picture, keep the same person, animate a picture, copy movement, or make a video—then describe your idea. Hover or focus an icon for its full name. The app picks a suitable model and remembers your choices; its model menu stays folded unless you want to change that choice. Write up to four prompt variations, or make images and videos directly. Every detail you typed stays in the prompt: each take is checked against your idea, and what the Brain changed is put back.
- **[Pose](docs/guide.md#pose) one person or several.** Drag hands, feet, knees and hips, turn your view, zoom in for a close-up, and send what you see to Create. Try the same pose with MOSS SFT, MOSS Base or three versions of Dirty-Moss.
- **[Sketch](docs/guide.md#sketch) the layout.** Draw with pens and brushes on layers, drag shapes and people onto the paper, or turn a photo into lines. Use the sketch as a reference on Create or download it as a PNG.
- **[3D scene](docs/guide.md#3d-scene).** Start with any of 103 ready scenes, arrange people and objects, and choose your view. Send the picture to Create as a reference or send just the people’s poses.
- **The same person in every shot.** Keep someone once, with one photo and a name, and pick their face whenever you make a picture or a clip: new places, new light, new scenes, and they speak in their own voice. [How it works](docs/guide.md#people).
- **Make it again from a file.** Drop in a picture or video made with ComfyUI, A1111, Forge or Civitai and **📜 Recipe inside** puts its prompt, model, LoRAs, seed and size back in one click.
- **From a script to a film.** Paste a script or an idea and **Story** makes scenes of it that you can play right away. Then it says the lines in your voices, draws a picture for every scene, brings them to life and puts them in the Video editor. Change one scene and the rest stays. [How it works](docs/guide.md#story).
- **Finish a picture.** Paint over a hand, a face or a stranger in the back, and just that spot is drawn again, taken out or replaced. Then make it 2 or 4 times larger for print. Your original always stays. [How it works](docs/guide.md#finish-a-picture).
- **Make more of your best.** Pick several pictures or videos in the Library and **🎨 Render again**: each is drawn again the way it was made, with a new seed, and one box changes the settings for all of them. **Folders** keep them sorted, and **📁 Save to…** copies them where you want.
- **LoRAs that fit your model, one click away.** **⬇ Get more** lists the LoRAs made for the model you picked, downloads them into the right folder, and tells you when a newer version is out.
- **Clips that carry on.** Turn any still into a video, then the next scene from the next still, and put them together in the [Video editor](docs/guide.md#the-video-editor), with titles, subtitles, voices, effects and music. The film above is four of these.
- **A voice for your character, and sound for your video.** Describe a voice in plain words, hear it, keep it by name and have your character say a line in a video. Connect your ElevenLabs account for studio voices, sound effects and music.
- **Your best work stays findable.** Library folders group your artwork without moving files on disk; drag pictures into them or use Move to. Library also lets you rate it from 💀 to 💎, choose **Select → two pictures → Compare 2**, or pick any number and **⬇ Download** them together (one .zip on another device). On the computer running Prompt Maker, **📁 Save to…** copies them as separate files into a folder you choose. **Saved prompts** holds the automatically saved prompts and sessions: bookmark the ones you want to reuse. **Hide from Create** tidies your workspace while keeping the artwork in Library.
- **A creative partner when you need one.** Open **Ask** for an Assistant that looks at your renders, helps you choose, plans a task of several steps and ticks it off, can run a batch, and turns a script of scenes into a shot list you check on the Jobs page, then makes the stills, the clips and the film while you do other things. It starts closed and remembers your preference. On small screens, **Create / Results** keeps your work one click away, including beside Ask on a laptop.
- **Several pictures at once.** A workflow that takes more than one picture (a person and a place with Krea 2 Character, pictures to combine with Qwen Image Edit, two views of the same person for MiniMax H3 Reference) gives **Add an image** a named slot per picture.
- **Runs on your own computer.** No account, no telemetry. It talks only to your own LM Studio and ComfyUI, so your client's unreleased work stays on your machine. The only exceptions are the ones you add yourself, with your own key: a Cloud Brain, which asks before it is used, and ElevenLabs for voices, sound effects and music, which gets only the words you ask to be made.

<div align="center">

<img src="docs/screenshots/gallery.jpg" alt="The Library: every render in one grid, to rate, put side by side, hide and find again" width="900">

</div>

## What's new

**1.129.0 — See how a render was made.** Open a picture or video in **Your renders** or the **Library**. Its Look appears beside [**Render settings**](docs/screenshots/ratings.png). Expand the panel below the prompt to see the model, Brain, workflow, inputs, writing choices, size, seed, and the settings used for each pass. It stays open as you browse. Older renders show the details they saved.

**Take a photo or record a video.** Choose [**Camera**](docs/screenshots/camera.png) on **Create**, in the **Library**, or in the **Video editor**. Sound starts off. Review the shot, retake it, download it, or save it to your Library. On Create you can also use a photo as an input or a recording as your character’s motion video.

**1.128.2 — Check your second graphics card.** [Settings → Services](docs/screenshots/desktop-shortcut.png) now distinguishes a connected cable, a reply from the second computer and **Ready to render**. The row updates as the link recovers. Changing whether it connects at startup keeps your choice even during a refresh.

**1.128.1 — More space for 3D scenes.** Keep up to 200 scenes, enough for all 103 ready scenes and your own versions. Opening a ready scene always makes a separate copy.

**1.128.0 — 100 new places to set a scene.** In [3D scene](docs/guide.md#3d-scene), choose **Browse scenes** to explore 50 new interiors and 50 new exteriors. Preview a fireside reading room, a marina, a jazz café or a castle gate. Search by place or by an object you want in the shot. Each choice opens a new copy with people, props, lighting and a camera you can change. The three original shortcuts are still there. Kneeling figures now keep their feet above the floor. At night, street lamps and campfires cast warm light on nearby people and objects.

<img src="docs/screenshots/ready-scenes.png" alt="Ready scenes gallery with interiors and exteriors, collection filters and search" width="900">

**Compare Pose models in one run.** In [Batches → Ready-made tests](docs/guide.md#ready-made-tests), tick **MOSS Image Pose** under **The models you choose**. Pick any of the ten versions to compare them with the same pose and seed. The same choices are under **Every image model**. Each test remembers its own picks and leaves your choice on Create alone.

<details>
<summary>Optional pose collection</summary>

There are 40 optional adult poses, off by default. Under **Settings → Appearance**, scroll below the themes. Open **More options → Optional collections** and check **I’m 18 or older. Show adult poses**. The choice takes effect immediately in this browser. Look for **Adult poses…** in **Pose** and **3D scene**.

[See the checkbox](docs/screenshots/optional-collections.png) · [How the collection works](docs/guide.md#appearance)

</details>

**1.127.0 — Story: a script becomes a film.** Paste a script, or write an idea in a few sentences, and the new [Story](docs/guide.md#story) page splits it into scenes: what you see, who is there, what is said, word for word. Press ▶ to see how it runs before anything is drawn. Then one button takes you from step to step: voices, places, a picture for every scene, clips, and a film in the Video editor. Draw more of a picture you don't like, take one from your Library, split a scene, or change the script and read it again: only what you changed is made anew. **Storyboard on paper** prints it for your client. Restart Prompt Maker once after updating.

**1.126.0 — Installers for Windows and Linux.** One file to download and open: for Windows, for Ubuntu, Mint, Pop!_OS and Debian, and for Fedora, Nobara and openSUSE. It brings everything Prompt Maker runs on, and the first start helps you get the rest. Each one is installed, opened, updated and removed on a clean computer before it goes on the [download page](https://github.com/VincentAZ/prompt-maker/releases/latest). Updates are checked before they are installed, and an update on Windows leaves **start with my computer** the way you had it. Restart Prompt Maker once after updating.

**1.125.0 — Your own footage, and your logo.** The [Video editor](docs/guide.md#the-video-editor) now takes what you filmed and photographed yourself: press **＋ From your computer**, or drop your files on the timeline, beside the clips you made here. Videos from a phone or a camera just work, also HDR, and so do an iPhone's HEIC photos. **◩ Add logo** keeps your logo in a corner of the film, crisp, in every shape you export. When you make a wide clip tall, faces now stay in view far more often. Restart Prompt Maker once after updating.

<img src="docs/screenshots/video-editor.png" alt="The Video editor: a film with a logo, a title and a subtitle on the picture, and a timeline with clips, blends, titles, voices, effects and music" width="900">

**1.124.0 — Finished films.** The [Video editor](docs/guide.md#the-video-editor) now takes a film all the way. Let clips **melt into each other**, put a **title** on the picture and drag it where you want it, and switch on **subtitles**: they come from the lines you had spoken. **▭ Shape** makes the same film tall for Reels and TikTok, square or wide, and keeps the people in view; drag the picture if you want it otherwise. **Pictures** can go in too, so a slide show with music is a few clicks: pick them in the Library and press **🎬 Make a film of these**. Before you export it says what to look at, like a voice that is cut off or a title under a phone's buttons. Colours and loudness come out right for the web, and you see how far it is. Restart Prompt Maker once after updating.

**1.123.0 — The same person, everywhere.** The new **People** page keeps someone with one photo and a name. On Create, click their face under **Who is in it?** and say what happens. They come back in pictures and in clips, and can say a line in their own voice. Want other hair, just this once? Leave that one trait out for this picture. In the Library, show one person's work, and say whether it really is them with their photo beside it. You can also open any picture you made and choose **👤 Keep this person**. [How it works](docs/guide.md#people). Restart Prompt Maker once after updating.

<img src="docs/screenshots/people.png" alt="The People page: one person with their photo, name, voice and what they look like" width="900">

**1.122.0 — Finish a picture.** Nearly right, but the hand isn't? Open it in the Library, choose **✨ Fix or enlarge** and paint over the spot. **Fix** draws it better, **Remove** takes it out, **Replace** puts something else there, and the rest of the picture stays as it is. Ask for three tries and pick the best, then **make it larger** for print. It is drawn by a model that edits pictures (Qwen Image Edit, free), so light and style fit, and your original is never changed. Pictures from your computer work too. [How it works](docs/guide.md#finish-a-picture). Restart Prompt Maker once after updating.

Every Brain now says whether it can look at your picture: **👁 Sees pictures** or **🙈 Words only**, in the bar at the top, in the Brain menu and where you tick Brains for a test. If you add a picture and the Brain can't see it, one click puts one in its place that can. And **Z-Image** joins Z-Image Turbo: slower, but every render comes out differently, so you have more to choose from.

<img src="docs/screenshots/finish.png" alt="Finish a picture: a painted spot, Fix, Remove and Replace beside it, and Make it larger" width="900">

**1.121.1 — Every model you tick runs.** With a picture on Create and a Brain that can't see pictures, a model test quietly dropped most of the models you had ticked. Now they all run: that Brain writes from **Your idea** alone, and the page says so before you start. [How the tests work](docs/guide.md#ready-made-tests). Restart Prompt Maker once after updating.

**1.121.0 — Voices, effects and music in the Video editor.** Your film now has a real timeline: drag clips and their ends, and lay **speech**, **sound effects** and **music** under them. The music makes room when somebody speaks, a voice stays with its picture when you move a clip, and what you hear while you work is what you get. Use the sounds you made in **Voices & sound** or a file of your own. Split a clip, step through it picture by picture, and **Export video** when it's right. [How it works](docs/guide.md#the-video-editor). Restart Prompt Maker once after updating.

**1.120.2 — One prompt, every model.** In **Batches → Ready-made tests**, a Brain can now write your idea **once** and have every model you ticked render that same prompt, word for word, so you compare the models and nothing else. Pick **🔁 A Brain: one prompt, used on every model**. [How the tests work](docs/guide.md#ready-made-tests). Restart Prompt Maker once after updating.

**1.120.1 — An open window says when it's old.** After an update, a window that was still open went on showing the old version without a word. Now it says that the new one is in, with **↻ Reload**. (The first time: press **Ctrl+R** in the window yourself.)

**1.120.0 — Voices & sound, with ElevenLabs.** Connect your ElevenLabs account and make **speech** in thousands of studio voices, **sound effects** from a description, and **music** as long as you need it. You see about what it costs before you click. Make a few takes, listen, and star the best; everything stays in **Your sounds**. The free voices on your own computer are still there, on the same page. [How it works](docs/guide.md#voices). Restart Prompt Maker once after updating.

**1.119.0 — Deleted the wrong one? Bring it back.** Pictures, videos, prompts and folders you delete now wait in **🗑 Recently deleted** for 30 days, and come back to where they were. An **edit to a prompt** is kept too, when a save fails or the page reloads before you saved it. In the **Library** the pictures fill each row from side to side, whatever their shape. [How it works](docs/guide.md#recently-deleted). Restart Prompt Maker once after updating.

**1.118.0 — Folders you can see, and Brains in the model tests.** A **folder** now shows its newest picture, its name and how much is in it, in the **Library** and beside your renders on **Create**. Drag pictures onto it, then click **📁 Open folder** to see them there; or make one from **Save in** on Create. [See the folders](docs/screenshots/library-folders.jpg). In **Batches → Ready-made tests**, choose **who writes the prompt**: your exact words, one Brain for all the models you tick, or several Brains to compare on every one of them. [How the tests work](docs/guide.md#ready-made-tests).

**1.117.0 — Your sketches, poses, 3D scenes and films don't get lost.** Deleted one, or liked it better an hour ago? **🕘 Earlier versions** brings it back, for 30 days. **Undo** goes on after a reload, a change that couldn't be saved is still there the next time, and two open windows keep each other's work. The **Video editor** now keeps the films you are working on, and **✂ Edit this film** in the Library opens a finished one again with its clips and trims. Restart Prompt Maker once after updating. [How it works](docs/guide.md#bring-back-a-sketch-pose-scene-story-or-film).

**1.116.0 — A folder is now a project.** Open a folder in your Library and everything you make from then on goes into it. Create shows which one, above the button, and you can change it there. Restart Prompt Maker once after updating. [How it works](docs/guide.md#5-your-renders-and-the-library).

**1.115.0 — Love the picture, but not the pose? Change just that.** Open a picture in your Library and choose **Change the pose**, **Change the sketch** or **Change the scene**. The page it was drawn from opens as it was. Change it, choose **Make the new picture**, and the old and new one show side by side: same words, same settings, same seed. It works for pictures you make from now on. [How it works](docs/guide.md#change-the-pose-sketch-or-scene-of-a-finished-picture). Restart Prompt Maker once after this update (**Settings → Updates**).

**1.114.0 — Drop in a photo and get a sketch, a pose or a 3D scene. Sketch is a real drawing tool now, and Pose moves only what you pick.**

- **From a photo:** drop, paste or choose one. [Sketch](docs/guide.md#sketch) turns it into pen lines you can change, [Pose](docs/guide.md#pose) gives you everyone in it as figures in the same pose, and [3D scene](docs/guide.md#3d-scene) places the people and the furniture it recognises, seen from where the camera was. Your photo stays on your computer. Pose and 3D scene need one free download the first time (3.6 GB).
- **[Sketch](docs/guide.md#sketch):** pencil, marker and soft brush beside the pen, pen pressure, any color, an eraser, fill, layers, pictures on the paper, picking and lining up several marks, a grid, and 200 undo steps.
- **[Pose](docs/guide.md#pose):** click a body part to pick it, then drag. Nothing you didn't pick moves. Colored rings turn it, **Properties** takes exact numbers and sums, and **Keep in place** holds a hand or a foot still.
- **[3D scene](docs/guide.md#3d-scene):** pick several things, group, hide, lock and snap them, set exact numbers in the same **Properties**, and import your own 3D models (GLB).

Restart Prompt Maker once after this update (**Settings → Updates**). Furniture from a photo is a rough start: expect to move some of it.

**1.113.0 — Choose exactly which part goes into the picture, in Sketch, Pose and 3D scene.** All three have the same bar above the picture: a zoom slider, small **−** and **＋** steps, an exact percentage you can type, **Slide** to move the picture under your hand, and **Fit** to see everything again. What you see is what is sent, at full size; the rest of your sketch, pose or scene is kept. See [Sketch](docs/guide.md#sketch), [Pose](docs/guide.md#pose) and [3D scene](docs/guide.md#3d-scene).

Restart Prompt Maker once after this update (**Settings → Updates**), so it can save how you zoomed.

**1.112.0 — Choose where downloads go, turn a 3D scene with ease, and connect a second graphics card from Settings.**

- **[Downloads](docs/guide.md#where-downloads-go):** pick the folder in **Settings → Data & updates → ⬇ Downloads**. Prompt Maker asks where to save each time; untick that and downloads go straight there.
- **[3D scene](docs/guide.md#3d-scene):** **Turn view** lets you drag anywhere to turn the whole scene. **Turn** lets you drag a person or an object left or right to turn it where it stands, and **Facing** has quarter turns.
- **[Second graphics card](docs/guide.md#4-start-it):** if a link to a second computer's card is set up here, **Settings → Services** shows it, connects it, and can bring it up along with Prompt Maker.
- **Sharper MOSS pictures:** MOSS Image Pose does best with stick figures, so Create now tells you when the picture under **Pose** isn’t one. Also, the Brain is now told to keep haze, glow, bokeh and film grain out of prompts for MOSS Image and MOSS Image Pose unless you ask for them. In our tests those words blurred the whole picture.

Restart Prompt Maker once after this update (**Settings → Updates**).

**1.111.0 — Pose several people and make close-ups, add people to Sketch, or arrange a 3D scene.**

- **[Pose](docs/guide.md#pose):** up to six people in one pose. **＋ Add** or **Copy** a person, drag the diamond on the floor to move them, and give each their own height (50 to 150%, a child beside an adult). Zoom in up to 12× where you point: a face or a hand can fill the picture. **What is in the picture is exactly what is sent**, so a close-up sends the close-up. **Add a setting in Sketch →** takes your people to Sketch.
- **[Sketch](docs/guide.md#sketch):** drag people onto the paper, from the starting poses or your saved poses, and draw the room or the street around them. Choose **Change pose** for a picked person, or **Send to back** and **Bring to front** for any picked mark.
- **[3D scene](docs/guide.md#3d-scene):** a new tab. Drag people and any of 100 objects (chairs, tables, lamps, walls, cars, instruments…) into a room or a street, or start from **Café table**, **Living room** or **Street**. Move, turn and size things by dragging or with the numbers under **Properties**, pose each person, choose the lens and the light, then send your view to Create: as the scene picture, or as only the people's poses.

Restart Prompt Maker once after this update (**Settings → Updates**), so it can save the new poses, sketches and scenes. Pictures of more than two people and close-ups have not been test-rendered yet.

<img src="docs/screenshots/3d-scene.png" alt="3D scene: two people at a café table in a room, objects to add on the left and the picked person's properties on the right" width="900">

**1.110.0 — Choose the image model for a pose.** In **MOSS Image Pose**, open **Fine-tune → Rendering → Image model**. Pick **8-bit** or **Full** for **MOSS SFT**, **MOSS Base**, **Dirty-Moss V3**, **V2** or **V1**. Start with **MOSS SFT 8-bit** for pose matching. Base and Dirty-Moss are experimental with the pose guide. Switch models without losing your pose, seed settings or LoRAs. A **↓** marks a choice that needs a download. [See all ten choices](docs/screenshots/moss-pose.png).

Restarting Prompt Maker now keeps your fixed seed and custom picture labels in built-in workflows.

**1.109.0 — Pose a figure.** The new **Pose** tab has a figure you pose by dragging: a hand or a foot and the elbow or knee follows, the hips to sit or crouch, the background to look from another side. Start from Standing, Sitting, Legs crossed, Kneeling, Walking, Reaching, Hands on hips or Waving. **Use on Create** sends it to the new **MOSS Image Pose** model, which makes a picture of someone in that pose; you say who, wearing what, and where. Your poses are kept, to open again or copy. [Pose](docs/guide.md#pose).

**1.108.0 — Sketch what goes where.** The new **Sketch** tab is a sheet of paper in the shape you pick. Draw with a pen, drag boxes, ovals, triangles, lines and arrows onto it, label them (*window*, *dog*) and add text, then **Use on Create** puts the sketch in **Add an image** as a reference. Your sketches are kept, to open again, copy or download. [Sketch](docs/guide.md#sketch).

**1.107.0 — Make more of your best pictures, sort them into folders, save copies where you want.** In the **Library**, pick several pictures or videos and click **🎨 Render again**: each is drawn again the way it was made, with a new seed, and one box changes the settings for all of them. **Folders** group your work: drag pictures in, or use **Move to…**; the files on disk don't move. **📁 Save to…** copies the ones you picked, as separate files, into a folder you choose. And the order menu has **Best rated first**: your 💎 ones on top, the ones you haven't rated last. [Your renders and the Library](docs/guide.md#5-your-renders-and-the-library).

**1.106.0 — Runs that keep what you picked, and an assistant that says what's wrong.** Every take and tweak in line keeps its own **Brain**, picture, prompt sets and settings from the moment you clicked, and a Brain that can't load is reported instead of another one writing in its place. The **Assistant** loads its Brain with the room it needs, and tells you when something fails instead of going quiet.

Also: **drag a picture straight onto the Add an image box**, or anywhere on Create. In the **Library**, **Sort by model** now lets you pick one or more models to show ([see it](docs/screenshots/gallery.jpg)). **✕ Turn off the batch** sits right above the Create button. And Prompt Maker opens on the model you used last.

**1.105.0 — Try the standalone picture preview.** Write an idea, watch the local Brain turn it into a prompt, and see Z-Image Turbo draw it. Open the result in **Library** to repeat the recipe or change its prompt, size or seed. The preview has its own Library and runs without LM Studio or ComfyUI. The regular studio and its launchers keep working as before. [See setup](docs/screenshots/standalone-setup.png) · [See Create](docs/screenshots/standalone-create.png).

**1.104.0 — Start a run from the Library.** Choose a model and click **Create** to run the idea or exact prompt already loaded on Create. Keep browsing, or tick **Take me back to Create**. The top bar shows **✍️ Writing** with the current take when nothing is rendering. Click it to see the prompt as it comes in.

In **Library** and **Your renders**, a gold outline and **Last viewed** mark the picture or video you just closed. **Sort by model** groups the results in one click. Click again to restore your order, or choose **By Brain** in the order menu to group them by the model that wrote each prompt. [See the Library](docs/screenshots/gallery.jpg).

**1.103.0 — Compare the workflows of a model, and remember what each one is good at.** In the **Ready-made tests**, a model with several workflows lists them under its name: tick the ones to compare, such as the 8-bit and the full version of Dirty-Moss, and your exact prompt is rendered with each. [See the tests](docs/screenshots/batch-tests.png). Workflows now have faces like Brains (😞 😐 🙂 🤩), and both have a **note** of your own; you see them where you pick a workflow or a Brain. Each picture's caption also names the **Brain** that wrote its prompt, and the Library sorts **By model** or **By workflow**. The bar over your takes stays in sight while you scroll. **Delete** on a model now lists its files and the LoRAs in its folder that no workflow uses, so one click clears it all off your disk ([how](docs/guide.md#deleting-a-model-with-its-files)).

**1.102.0 — See every shape, make longer videos, and test your Brains and models.** Click **Shape** on Create and every shape opens as a tile drawn in that shape, with the same picture cropped into each one (your own picture when you added one) and the size it gets. [See the Shape tiles](docs/screenshots/shape-menu.png). **Duration** now takes up to 300 seconds on every video model; past the length a model is made for (20 seconds on LTX 2.3), a line under the box says what to expect. **Ready-made tests** on the Batches page compare one thing at a time: every Brain writes the same idea, or your exact prompt goes to every model, or to the ones you tick, all with the same workflow, settings and seed. [See the tests](docs/screenshots/batch-tests.png) · [how they work](docs/guide.md#ready-made-tests). And a run waiting in line keeps the Brain you had picked when you lined it up, along with its pictures, however fast you pick the next Brain and line up the next run.

**1.101.0 — Save a context length for each Brain and stop overlong takes.** On [Brains](docs/screenshots/brains.png), choose **Context length** or enter a **Custom** token count. It takes effect next time you use that Brain and stays set across restarts. Choose fewer tokens if loading runs out of graphics memory, more if your request won’t fit, or **Automatic** to let Prompt Maker adjust it. Both [system prompts](docs/screenshots/system-prompt.png) guide the Brain. The image or video workflow receives the finished prompt. When the Brain writes past a word range, Prompt Maker stops the response and keeps the last complete sentence in range when possible. Prompts you paste yourself stay intact.

**1.100.0 — 44 new looks, from G to X.** **Fine-tune → Look** now has 55 ways to set the camera and the light, grouped the way films are rated so you find the kind you want quickly: **G** Everyday (Cheerful, Cozy, Golden hour, Selfie…), **PG** Story (Romantic, Neon, Western, Paparazzi…), **PG-13** Bold (Glamour, Moody, Fitness…), **R** Mature (Sensual, Boudoir, Art nude…) and **X** Adult. The X group stays hidden until you tick **Show adult looks** under the looks. Click a group's heading to fold it away, and Prompt Maker remembers which ones you folded. Hover over a look to read what it does. A look only sets the camera and the light; what is in the picture is still up to your idea. Your own looks sit at the end, under **Yours**.

**1.99.1 — Delete from Brains and keep your Brain search.** Click **🗑 Delete** on a local Brain’s card to review its files before deleting them. The Brain picker keeps your search when you close and reopen it. [See the Brains page](docs/screenshots/brains.png).

**1.99.0 — Two new render ratings.** Choose **💀 Total shit** (0) or **💎 REALLY Excellent** (4) alongside the usual one to three stars. In the full-screen viewer, press **0–4** to rate a render. Click the same rating or press the same key again to clear it. You can filter for either icon in **Your renders** and **Library**. **Not rated yet** stays separate. [See the ratings](docs/screenshots/ratings.png).

**Hide a Brain from the picker.** Click **Hide** below a Brain’s rating to take it out of the menu. To bring it back, click **Hidden** beside the search box and choose **Show**. Your files, ratings, pins and current Brain stay as they are. [See the Brain picker](docs/screenshots/brain-picker.png).

**1.98.0 — A second graphics card takes the next render.** If your ComfyUI has GPU Routing (a second computer's graphics card, set up apart from Prompt Maker), a render you line up while this computer's card is busy no longer waits: when the other card can make it by itself, it starts there right away and its tile says which card is rendering it. Renders the other card can't make (a big video model, or one that starts from your picture) wait their turn as before, and without GPU Routing nothing changes.

**1.97.0 — Line up renders with different models, and pick any mix of ratings.** Trying a prompt on several models? Pick a workflow, click **Render**, pick the next one and click again, without waiting. Each render gets its own tile with the workflow's name: the one rendering shows its progress, the others say **⏳ In line** and start by themselves, and **Render selected takes** counts them beside its button (before, a second render hid the first one's tile until it was done). In the Library and 🎞 Your renders, the rating filters are now **★**, **★★** and **★★★**, each its own switch: pick one, two or all three, also together with **Not rated yet**. [How rendering a take works](docs/guide.md#2-render).

**1.96.1 — Dirty-Moss workflows say which version they are.** The two workflows for Dirty-Moss V2 were called just *8-bit* and *Full*, next to *V1* ones whose files have no number in their name, so the list didn't match the files on your disk. They are now **V2 8-bit** and **V2 Full** (the ones you have are renamed, unless you gave them a name of your own), and a model's newest version is listed first.

**1.96.0 — Help, inside the app.** **Help**, at the bottom of the sidebar, is the whole guide in the app: the questions people come with on its first page, every topic in a list, a search that finds any word and marks it, the pictures, and what's new in each version. It works offline, and **✦ Ask the assistant** is one click away when you can't find something. [See it](docs/screenshots/help.png).

**1.95.0 — A new version of a model, set up in one click.** When the maker of a model that lives on Civitai, like Dirty-Moss, puts out a new version, **⬇ Model files** now says so under the model's name. **✨ Set it up** downloads the new file of the kind you have and adds its own workflow, copied from the one you use; your current version stays, so you can compare. [See it](docs/screenshots/model-update.png). Downloaded a model file yourself? It shows under *Not used by any workflow here* with **✨ Set it up**: Prompt Maker recognises it and makes its workflow, or asks which model it works like. [How it works](docs/guide.md#getting-the-model-files--model-files).

**1.94.0 — Every change you asked for, in one list.** Send a change in **Tweak it…** and the box empties at once, ready for the next one. Each take keeps what you asked for: click **🕘 3 changes** under its prompt for every change that take got, the latest first, each with the version it made. Click one to see that version again. [How refining works](docs/guide.md#refine-and-versions).

**1.93.0 — A progress bar for 🛡 DoD wipe, and Open original prompt brings back the Brain.** Deleting with the DoD wipe on now shows a progress bar: which file and pass it is on, how far it is, about how long is left, and a clear **✓ DoD wipe done** at the end. It sits in the dialog for model files, Brains and Delete everything, and in the corner of the page for renders and cards. [See the bar](docs/screenshots/wipe-progress.png). In the full-screen viewer, **Open original prompt** now also switches back to the Brain that wrote the prompt. Untick **Use its Brain** under the button to keep the Brain you have.

**1.92.1 — ⬆ Update ComfyUI no longer stops over a tidied models folder.** ComfyUI puts an empty note in each of its models folders (*put_loras_here*). Deleting one while sorting your files made the update pause with *Some installed ComfyUI files have been edited*. The update now carries on.

**1.92.0 — Choose 3 or 7 passes for 🛡 DoD wipe.** Turn it on under **Settings → Data & updates → Delete everything**, then choose the number of passes. Three is the default. Seven takes longer. You can also change the choice in the confirmation dialog, and Prompt Maker remembers it for future deletions. Both options verify the last pass. [See the setting](docs/screenshots/wipe.png) or [read how it works](docs/guide.md#deleting-for-good).

**1.91.1 — Stronger checks for 🛡 DoD wipe.** Prompt Maker checks every part of the final pass, then gives the file three random names in turn before removing it. If a write or check fails, the file stays in place for another wipe attempt. Its contents may already have changed. [See the setting](docs/screenshots/wipe.png) and [what it can and cannot erase](docs/guide.md#deleting-for-good).

**1.91.0 — 🗑 Delete a Brain you no longer need.** LM Studio keeps every Brain you ever downloaded, often 15 to 55 GB each. Each row of the Brain menu now ends in a **🗑**: it asks first, with the Brain's file and its size (and the file that lets it see, when no other Brain uses it), then takes it off your disk, and LM Studio forgets it. [Choosing a Brain](docs/guide.md#choosing-a-brain).

**1.90.0 — 🗑 Delete the models you no longer need.** Model files are big, and a dozen models fill a disk. **⬇ Model files** now says what each file takes on your disk, and **🗑 Delete** on a model lists its files with their sizes before anything goes: the model's own files are ticked, and a file another model loads too (a shared text encoder or VAE) stays unless you tick it. The model stays in your list, and **⬇ Get** brings its files back whenever you want it again. At the end of the list, **📦 Not used by any workflow here** shows the model files that are left from a model or a version you stopped using, and your LoRAs have a **🗑** each under **⬇ Get more → Yours**. [Making room](docs/guide.md#making-room-deleting-model-files).

**1.89.0 — More thorough cleanup and a 🛡 DoD wipe.** **Settings → Data & updates → 🗑 Delete everything** now also takes the copies that used to stay behind: Prompt Maker's own backups of your saved prompts, LM Studio's log of what the Brain was asked, the small previews your desktop made of your pictures, and what the window itself remembered of what you typed (it closes once at the end to clear that). The **🛡 DoD wipe** switch adds three overwrite passes and a read-back check to file deletion. Deleting a single card no longer leaves it in a backup either. [What it reaches, and what no app can](docs/guide.md#deleting-for-good).

**1.88.1 — the 4-step MiniMax H3 Image workflow is gone.** Four steps proved too few for the model: full-size pictures came out with grainy, cracked skin and broken hands. Its usual 6-step workflow stays, about 3 seconds slower per picture. A copy you already have stays until you delete it in **Models & workflows**; pick **MiniMax H3 Image: a picture from your words** in **Fine-tune → Rendering** to go back.

**1.88.0 — a faster FLUX 3 Klein.** **FLUX 3 Klein Base** has a **Fast** workflow: BFL's quick version of the model, 16 steps where Base takes 50, so a picture is ready in about a third of the time. Use it to try ideas, and Base when detail matters most. It has a model file of its own (5.8 GB): **⬇ Model files** gets it. Pick it in **Fine-tune → Rendering**, or from a take's 🎨 Render menu.

**1.87.0 — keep your best Brains for each model.** Found the Brain that writes best for Krea 2 RAW, and another for LTX? Click the **📌** on its row in the Brain menu: it is kept for the model you're making with, and from then on it leads the menu under **📌 Your picks** whenever that model is on Create. Switch to a model you have a pick for and **📌 Your pick** appears beside the Brain menu: one click uses it. You can also keep a Brain from its card on **Brains** and from the full-screen render viewer, right where you judge what it wrote. The **📌 My picks** filter above the list shows only them. [See your picks in the menu](docs/screenshots/your-picks.png).

Also: **the recommended size is easier to find.** In **Size** it has a heading of its own that names who recommends it (*MiniMax recommends*) and a star, **★ Recommended · 2720×1536**, which also shows while the menu is closed. With another size picked, **★ Use recommended** under Size is now a button. The size that was called Standard is now **Medium**, so only one word means "use this one". [See the Size picker](docs/screenshots/create.png).

**1.86.1 — find the recommended size.** Open **Size** and the first choice shows the recommended dimensions for your shape. For example, Dirty-Moss offers **Recommended · 1280×1280** for a square and **Recommended · 1152×1440** for a 4:5 portrait. If you pick another size, **Use recommended** switches back in one click. Models with published size guidance also show the recommendation in each take’s settings. [See the Size picker](docs/screenshots/create.png).

**1.85.0 — MOSS Image and Dirty-Moss, and renders that show as they land.** Two new picture models, under **Make a picture**. **MOSS Image** (OpenMOSS, free for paid work too) puts words on a picture spelled right, in English or Chinese: posters, covers, signs, menus, cards. **Dirty-Moss** is a fine-tune of it for photos that look taken, not generated: natural skin, ordinary light, unposed moments. Each starts with an **8-bit** workflow (13 GB of files, about 11 GB of graphics memory, a picture in about 8 seconds on an RTX PRO 6000) and has a **Full** one; both need ComfyUI 0.43.0 or newer (**⬆ Update ComfyUI**). Dirty-Moss lives on Civitai only, so **⬇ Model files** now gets a model from Civitai too: the file says it needs a free Civitai account, and a box at the top connects it once (the same account ⬇ Get more LoRAs uses).

Also: with several renders on a take, **each one now shows the moment it lands**, on its take, in Your renders and in the Library (when the prompt had been edited or tweaked around the render, they all appeared only once the last was done). **The tile with the percentage has the shape of the size being rendered**, also when a take renders at a size of its own, and a finished render keeps its own shape on its take instead of being cropped. And **Settings → Loaded models** shows ComfyUI's models as **one box per workflow**, named after the workflow, with its parts inside and one **Release** for all of it.

**1.84.0 — release a loaded model.** Open **Settings → Loaded models** to see the Brains in LM Studio and the render models on ComfyUI’s graphics card. Choose **Release** beside one model to free its memory. Its files stay on disk and it can load again when needed. **Refresh list** picks up changes made in either service. A ComfyUI that was already running when you updated needs one restart before its models show: the list says so and has a **↻ Restart ComfyUI** button, and each render row now says which part of the model it is, such as **Reads your prompt** (1.84.1). [See the loaded models](docs/screenshots/loaded-models.png).

For render model controls, launch ComfyUI from Prompt Maker. If it’s already running when you update, stop and start ComfyUI in **Settings → Services**. For a separately launched or remote ComfyUI, copy the bundled [prompt_maker_memory folder](lib/comfy-memory/custom_nodes/prompt_maker_memory) into its `custom_nodes` folder and restart ComfyUI. Individual Brain release needs LM Studio’s native v1 model API.

**1.83.0 — Nemotron Image.** NVIDIA's new picture model, under **Make a picture**. It draws a picture one row at a time, the way a language model writes, and you watch it appear. It reads long descriptions closely: words on posters, menus, signs and infographics come out spelled right, and the counts, colors and places you ask for are kept. The Brain writes the detailed prose NVIDIA's own sample prompts use. Pick the file for your graphics card in **Fine-tune → Rendering**: **4-bit** (22.7 GB, fits a 24 GB card), **8-bit** (35.5 GB, looks the same as the full model) or **Full** (65.3 GB, NVIDIA's own model, for cards with 80 GB or more). The first render says to **⬇ Install ComfyUI-Nemotron-Image** (its nodes, one click), and **⬇ Model files** gets the files. NVIDIA's license allows non-commercial use only: personal work, research and testing, not paid or client work. Also: installing a node pack now replaces a different pack that has the same folder name, and keeps the old one as `<name>.disabled`; and ComfyUI starts with the CUDA headers PyTorch brought along, so a pack's fast GPU code compiles on a computer with no CUDA toolkit (Nemotron Image's Full model: 24 s a picture instead of 100 s).

**1.83.1 — MiniMax H3 Image: scenes that hold together at any size.** Below its best size, MiniMax H3 Image loses track of space: a cook standing *inside* her table, a side table floating in the air. Every size you pick is now drawn at 16 megapixels, the model's best, and shrunk to your size, so a small picture is as whole and sharp as a big one. On a 96 GB card that costs about 4 seconds and 2 GB more per picture. Cards under 32 GB keep the 4-megapixel canvas. The Size menu no longer calls small sizes a **Small preview**.

**1.82.2 — watch the Brain think.** When your Brain shares its thinking, **Brain thinking** opens above the prompt and shows the words as they arrive. This works for new takes and tweaks. You can fold it at any time. When the Brain starts writing the prompt, the panel folds automatically. Open it again on the saved take to read it. If thinking is off, choose a level under **Settings → Brain & prompting → How the Brain thinks**. [See live thinking](docs/screenshots/live-thinking.png).

**1.82.1 — recover and update ComfyUI from Settings.** Open **Settings → Services**. If ComfyUI is open but its health check fails, **Restart ComfyUI** lets you clear its queue and start it again. For a copy installed by Prompt Maker, **Update ComfyUI** also works while it is starting or off. Finish or cancel queued renders before updating. If the update fails, Services shows the reason and keeps technical details available. [See the ComfyUI controls](docs/screenshots/desktop-shortcut.png).

**1.82.0 — system prompts for individual models and Brains.** On **Create**, open **Model → System prompt** to give the Brain extra instructions when it writes or refines a prompt for that image or video model. To give a Brain instructions across the app, open the **Brain** picker and choose **System prompt**, or use the same button on its card in **Brains**. The editor names the model you’re changing. Both prompts are saved on this computer and work together with the built-in instructions. Clear either field and save to restore its default. [See the editor](docs/screenshots/system-prompt.png).

**1.81.2 — MiniMax H3 Image and Image Edit.** Both starter workflows now read your prompt with the 8-bit Qwen3-VL encoder used by ComfyUI’s MiniMax image templates. The two workflows share one 27.1 GB download. To switch an existing starter, open it under **Models & workflows → Edit**, click **Update to this version’s**, then open **Model files** to download the encoder.

**1.81.0 — help for every workflow.** On Create, click **Workflow help** beside **Make**. The guide names the selected workflow, lists its required and optional inputs in order, and walks you through making the result. You can also open **Help** beside a workflow in Rendering, on a take, or in Models & workflows. Imported workflows use their saved input labels and descriptions. [See workflow help](docs/screenshots/workflow-help.png).

**MiniMax H3 Image sizes.** The Size menu marks the roughly four-megapixel starting sizes as **Recommended** and smaller sizes as **Small preview**. The bundled text-to-image workflow now renders small exports on a four-megapixel canvas and resizes them to the requested dimensions. Small exports therefore take about as much GPU work as a four-megapixel render. For a 3:4 portrait, try **1792 × 2368**. The workflow guide includes the original 6-step, CFG 1 settings for comparison.

**1.80.2 — put a person into a photographed place.** In Krea 2 Character’s **into your picture** workflow, add the background under **Place** and a clear photo under **Person**. Leave **Your idea** empty for a natural pose, or tell the person what to do. **Surprise me** looks at both photos and suggests an action for that person in that place. Each take asks for the first photo’s layout, camera angle and light. [See the two picture inputs](docs/screenshots/place-and-person.png).

**1.80.0 — edit with FLUX, and re-render with any model.** Choose **Edit → Model → FLUX 3 Klein Base Edit**, add your picture and say what should change. The Brain describes the finished picture; two optional picture slots can bring in a person, product or style. The result follows your first picture’s shape at about one megapixel. It reuses FLUX 3 Klein Base’s model files: INT8 by default, with BF16 and NVFP4 choices in **Fine-tune → Rendering** (NVFP4 needs Blackwell). Use a Brain that can see, and a current ComfyUI with FLUX 3 and Set Reference Multi Latent support. If writing your own prompt, describe the whole finished picture. Edits can also change details outside the requested area. Editing models now use your picture directly, without a Reference/Recreate choice; their Brain instructions keep unrelated framing and lighting consistent across takes. [See FLUX edit](docs/screenshots/flux-edit.png).

**Re-render with any model.** The Render dropdown on each take and in **Render selected takes** lists every model under Picture, Edit, Person, Animate, Movement or Video. Pick a model on one take to use it for that take alone. Its settings update immediately, and the finished render shows which model made it. Use **Render selected takes** to switch several takes together. Each model uses the same prompt except for 360 Orbit, which has its own trained wording. Models that need a missing picture or motion video stay visible with an explanation; models without a workflow say where to add one. Video choices show their duration controls even for a picture prompt. Create keeps its own model and workflow. [See the re-render controls](docs/screenshots/shared-render.png).

**1.79.2 — added LoRAs stay saved.** Fine-tune → Rendering now keeps every LoRA you add, including ones you trained locally. Previously, an unseen limit silently dropped additions after the first 12. They now remain available when adjusting takes and after restarting, with their switches and strengths preserved. Re-add any LoRA that disappeared before this fix.

**1.79.1 — see where your clips will land.** The Video editor has a clear **Drag to move** grip on each clip, a left-to-right film strip, and a green **Drop as clip…** line while you drag. The clip being moved fades so you can follow it. Drag near either edge to scroll a long film. Arrow buttons still work; with the grip focused, use the keyboard’s Left/Right arrows, Home or End. Your trims stay with their clips.

**1.79.0 — your video cutting room.** Open the new **Video editor** tab, or **Edit / join** above your renders. Pick only the videos you want, drag them into order (or use the arrows), and trim each clip with Start/End sliders, exact seconds, or **Start here / End here** on the preview. **Preview film** plays your trimmed sequence. Name it and **Save video** to keep a new film in the Library, with Watch and Download ready. A single trimmed clip can be saved too. Your original videos stay untouched. The renders button uses your selection when you have one; otherwise it brings in the videos shown. Clips keep their sound, and different sizes fit the first clip with padding. Up to 60 clips; saving needs ffmpeg, available in **Settings → Services**. Edits stay while you switch tabs; reloading the app starts a fresh edit. Brain sorting also wraps to fit a phone screen.

**1.78.2 — sort Brains by creator.** Pick **Creator** in the Brain menu or on the Brains page to see makers from A–Z; reverse it for Z–A. Models from the same creator sort by name, and models without a known creator stay at the end.

**1.78.1 — see who made your Brain.** The Brain picker and Brains page show **by [creator]** when LM Studio supplies the creator's name. Search by creator, model name, or both to tell similar models apart. [See the picker](docs/screenshots/brain-picker.png) · [See the Brains page](docs/screenshots/brains.png).

**1.78.0 — motion videos that skip, fixed.** A phone or screen recorder that can't keep up leaves frames out and sometimes flashes black, and Wan Animate 2 copied both: the moves sped up, slowed down and hitched. Now renders take such a video at the rate it keeps up all through (an even 15 fps for one that films 30 and drops frames), and its notes say so. When frames are missing or it flashes black, **✨ Smooth it** swaps in a steady 24 fps copy with the gaps filled and the black taken out, to watch before you render.

**1.75.0 — ⬇ Get more LoRAs, for the model you're on.** In **Fine-tune → Rendering**, **⬇ Get more** lists the LoRAs on Civitai made for the selected model and nothing else, with previews; **⬇ Get** puts one straight into that model's folder in ComfyUI and **＋ Use it** adds it to the workflow. The **Yours** tab says when a LoRA you have has a newer version out: **Replace mine** or **Keep both**. **⬇ Model files** does the same for the big model files, when their maker changes one on Hugging Face. [See it](docs/screenshots/loras.png).

**1.74.0 — ⬆ Update ComfyUI, in one click.** MiniMax H3 Image and Image Edit (1.73.0) need ComfyUI 0.45.0, and a render on an older one said to install a node pack that doesn't exist. Now a workflow that needs a newer ComfyUI says so, with **⬆ Update ComfyUI**: it stops ComfyUI, updates it, installs its packages and starts it again (also in **Settings → Services**). Krea 2 Character's node pack, which the ComfyUI Prompt Maker sets up never had, installs in one click too: **⬇ Install comfyui-krea2edit**. Both for the ComfyUI Prompt Maker set up; one you installed yourself is left alone.

**1.73.0 — MiniMax H3 Image, and a 360° orbit.** Three new models. **MiniMax H3 Image** makes large, detailed pictures from your words (4 megapixels to start, up to 16), posters and labels with text that reads right; **MiniMax H3 Image Edit** changes what you say in a picture and keeps the rest, with two more slots for pictures to bring in. Both need a ComfyUI from 10 November 2026 or newer. **MiniMax H3 360 Orbit** (under **Animate**) circles the camera once around your picture, frozen in time, and ends where it began so the clip loops: it uses the one prompt its LoRA was trained on, so there is nothing to write. The **Model** menu under the task buttons now lists only the models for the task you picked. And videos play smoothly in the full-screen viewer again: on GNOME since 1.72.6, a playing video crashed the browser's graphics process, and after three crashes the whole window was drawn without the graphics card. Videos are now decoded on the processor there. Close the Prompt Maker window and open it again to get the fix.

**1.72.9 — Free and open source under MIT.** Use the original application code, change it, share it, or build a business with it. Fonts, models, workflows adapted from upstream projects, and other third-party materials keep their own terms.

**1.72.8 — Hugging Face, in three plain steps.** The box in ⬇ Model files now spells out the whole thing: make a free account, click **Agree and access repository** on the exact page it links (FLUX 3 Klein's files live on `flux-3-image-klein-comfy`, not the model's main page), paste a Read token. Once connected, it says **One step left** with the page still to agree on, instead of the same line under every file.

**1.72.7 — Check again really checks again.** In ⬇ Model files, a file behind a Hugging Face account that said **Accept its terms first** kept saying it after you clicked Agree, until Prompt Maker was restarted: **↻ Check again** now asks Hugging Face afresh. The message also names the account it checked and the exact repo to agree on, since FLUX 3 Klein's files live in `flux-3-image-klein-comfy`, a different page from the model's own, with its own Agree.

**1.72.6 — the real GNOME title bar.** On GNOME (Ubuntu's desktop), 1.72.5 changed nothing: GNOME never lets a Wayland window ask for the desktop's title bar, so Chrome kept drawing its own 23-pixel bar with shrunken buttons. Prompt Maker's window now opens through XWayland on GNOME, and GNOME draws the title bar itself: the normal height and full-sized minimize, maximize and close. Graphics acceleration is the same either way; `PM_WAYLAND=1` opens a native Wayland window instead.

**1.72.5 — normal window controls.** On Linux, Prompt Maker now uses the desktop's normal title bar and borders instead of Chrome's compressed app frame. Minimize, maximize and close are full-sized again. This changes only Prompt Maker's private browser profile, not your regular Chrome windows.

**1.72.4 — a crisp title-bar icon.** The tiny icon beside “Prompt Maker · Create” now has its own 16-pixel artwork instead of shrinking a larger desktop icon into that space.

**1.72.3 — launcher icon refresh.** Prompt Maker now refreshes its window and sidebar artwork instead of reusing an old browser-profile copy, and a window opened from the desktop shortcut stays grouped under Prompt Maker's green icon in the system dock or sidebar.

**1.72.2 — Hugging Face tokens stay put.** **⬇ Model files → Connect Hugging Face** now has two short steps, a direct **Get a Read token** link, and a **Show** button. A pasted token no longer vanishes when the model list refreshes in the background; if Hugging Face rejects it, the token stays selected so the next paste replaces it.

[See the clearer Hugging Face connection](docs/screenshots/hugging-face.png).

**1.72.1 — the right icon everywhere.** Prompt Maker now uses a crisp small icon in its window and browser tab, and corrected app-icon sizes in the desktop, dock and window switcher. New Linux and Windows setups also put a launch shortcut on the desktop. **Settings → Services → Put a Prompt Maker shortcut on my desktop** adds or removes it in one click.

[See the desktop shortcut setting](docs/screenshots/desktop-shortcut.png).

**1.72 — set up everything from the app, on Linux too.** When LM Studio isn't on the computer, the banner, Settings → Services and the Brains page offer **⬇ Set up LM Studio**: on Linux it installs LM Studio's headless service (no window, nothing else touched; the desktop app can be added later), starts its server and fetches a Brain that can see (Qwen3-VL), each with a bar. A new **⬇ Model files** list (Settings → Services, the Models page, the end of the ComfyUI set-up) shows the big files each model needs in ComfyUI, in plain words (the model, its text encoder, its VAE, a LoRA), ✓ for the ones you have, the size of the rest, and **⬇ Get** for one, for a model, or for everything; a file behind a Hugging Face account (FLUX 3 Klein's) downloads too, once you connect your account with a token. **⬇ Set up ffmpeg** (Settings → Services, or under a motion video that needs it) fetches the video tools into the data folder, for phone videos, cutting and joining clips, and a voice on a video.

**1.70 — render settings for selected takes.** Above Prompt takes, expand **Render selected takes** and click the take numbers to select or deselect them. All start selected. Change size, seed, sampler settings, LoRA switches and strengths, or renders per take together, even when the takes have different settings. Each edit changes only that setting on the selected takes. **Render selected** uses their resulting settings; **Same as Fine-tune → Rendering** resets their custom settings. The panel starts collapsed. The workflow picker also affects only selected takes; if they use different workflows, choose a shared workflow before editing their detailed settings.

[See the shared render panel](docs/screenshots/shared-render.png).

**1.68.0 — 🎲 Surprise me looks at your picture.** With a picture in, the Brain looks at it and at the look you picked and suggests one idea that fits: what happens next when you animate a first frame, a new scene for the person you keep, where and from what angle for a motion video. Words you typed stay in and the idea is built around them, and each click gives something new. The picture is only looked at, never kept.

**1.67.0 — Windows, one installer.** `prompt-maker-<version>-setup.exe` installs Prompt Maker for your user with its own Node.js, and the first start gets everything else from one screen with progress bars: ComfyUI in its own folder with its own Python and the PyTorch for your graphics card (NVIDIA, Intel Arc, or the processor), LM Studio through its own installer, and a Brain that can see (Qwen3-VL). Settings → ⬆ Updates updates an installed copy in one click. Tried on one Windows 11 PC; the installer isn't signed, so Windows asks once (More info → Run anyway).

**1.66.4** replaces Create's task menu with a compact row of labeled icons. Each icon has a full tooltip and accessible name; picking one still chooses the remembered suitable model. The model menu now stays folded beneath the task row until you want it.

**1.69 — your own prompt sets.** In **Settings → Instructions → Your prompt sets**, give each category a name (for example, **ABC Branding Language**) and add example prompts separated by blank lines. Create as many sets as you need; edit or remove them there and click **Save settings**. In **Create → Prompt options** (or **Fine-tune → Writing**), check any combination to guide writing across all models; the take says "Writing with your … examples" while the Brain writes. Selections save immediately and survive a restart. Sets start unchecked and stay on this computer. Word-for-word prompts bypass them. Large requests may omit examples to fit the Brain’s available room.

[See the prompt-set editor](docs/screenshots/prompt-sets.png).

**1.64 — a shorter path from idea to result.** Create keeps task, idea, shape, size and takes together, with a wider workspace and a compact header. **Fine-tune** opens a roomy dialog: **Rendering** for workflow, sampler, seed and LoRAs; **Look** for camera and light; **Writing** for prompt length and creativity. LoRAs have readable rows instead of a long stack inside the setup column. **Shape** includes all supported ratios in one menu. **Prompt options** holds the word-for-word switch and your prompt-set checkboxes.

<img src="docs/screenshots/create.png" alt="Create: a compact setup panel beside your renders, with Fine-tune for detailed controls" width="900">

[See the wider rendering controls](docs/screenshots/fine-tune.png) · [Redesign work log](docs/ux-redesign-log.md).

**1.63.5** rates Brains with faces, 😞 Poor, 😐 OK, 🙂 Good, 🤩 Wow, right on each row of the Brain menu as well as on the Brains page and in the render viewer; Poor is a rating of its own, apart from the Brains you haven't tried. **1.63.3** makes the Brain picker easier to scan: each Brain is a full-width selection row with a clear check, provider and capability details are separated from its name, filters use one consistent style, and sorting is a familiar menu with a plain direction button. **1.63** folds Create's optional inputs away, brings **Takes** back, lets you rate Brains and sort or filter them by rating and thinking, and adds **Batches → Cycle settings** to vary seeds, samplers, size, duration and LoRAs in one go, up to 50 outputs. Local Brains, rendering and speech now take turns on the GPU instead of piling up. **1.59** brought the studio layout and the Sage, Sand, Ocean and Midnight themes. The full notes are in [What's new](docs/whats-new.md).

## The same person, every shot

One picture of a man on a dock. Prompt Maker writes down who he is, then every new picture and video keeps him: the same face, the same sweater, in a bar, in a storm, walking home.

<table>
<tr>
<td><img src="docs/renders/fisherman-dock.webp" alt="The starting picture: a fisherman on a dock" width="230"></td>
<td><img src="docs/renders/same-person-harbor-bar.webp" alt="The same man laughing at a card game in a harbor bar" width="230"></td>
<td><img src="docs/renders/same-person-storm.webp" alt="The same man steering a boat through a storm" width="230"></td>
</tr>
</table>

<img src="docs/renders/same-person-turnaround.webp" alt="The same man from the front, three-quarter, side and back, with a close-up of his face" width="760">

One click on **🪪 Turnaround** gives you the same person from every side, so later shots hold up from any angle.

## From a picture to a video

<table>
<tr>
<td><a href="docs/renders/ltx-woman-pier.mp4"><img src="docs/renders/ltx-woman-pier.webp" alt="A woman on a pier at sunset takes a sip and looks out at the sea" width="300"></a></td>
<td><a href="docs/renders/minimax-ramen-cook.mp4"><img src="docs/renders/minimax-ramen-cook.webp" alt="A ramen cook laughs, ladles broth and talks to a customer" width="300"></a></td>
<td><a href="docs/renders/wan-fisherman-moves.mp4"><img src="docs/renders/wan-fisherman-moves.webp" alt="The fisherman performs the moves of a plain silhouette video on his dock" width="300"></a></td>
</tr>
<tr>
<td align="center">A still comes to life</td>
<td align="center">A character speaks (his line is part of the clip)</td>
<td align="center">Moves copied from any video</td>
</tr>
</table>

These are short previews without sound; click one to watch the video (the first two have sound). Wan Animate 2 makes your character perform the moves of any video you give it; the clip above follows a ten-second silhouette video from start to end.

## Try the standalone preview

In the source folder, open **standalone.sh** on Linux or **standalone.bat** on Windows. With Node.js 20.11 or newer you can also run `npm run standalone` and open [the preview](http://127.0.0.1:5327). This is an opt-in source preview. The regular installers below still set up the full studio.

1. Choose **Download and set up**. Allow about 24 GB of free disk space for CPU setup or 30 GB for the experimental NVIDIA build. You can stop and resume. Linux needs `tar` and `unzip`. The preview needs no Python installation.
2. On **Create**, type an idea or select **Use my words exactly**. Click **Make picture** and leave the tab open while it works. CPU rendering can take several minutes. **Stop** cancels the current job.
3. Open **Library** and choose a picture. Expand [**Render settings**](docs/screenshots/standalone-details.png) to see the saved recipe, including the model version, sampler, size and seed. **Render again** uses the saved prompt, size and seed without rewriting. **Edit recipe** lets you change them. **Save PNG** and **Save recipe** both include your prompt. Use **Open a saved recipe** to read either file back.

The preview supports the built-in Z-Image Turbo model and its three `.safetensors` components. Other checkpoints, LoRAs, imported workflows, editing source images, video and speech still need the regular studio. Linux x64 CPU has a real offline render and replay test. NVIDIA and Windows still need hardware verification. [Test results and workflow checklist](docs/standalone.md)

## Get it

**1. Prompt Maker**

On the **[download page](https://github.com/VincentAZ/prompt-maker/releases/latest)**, take the file for your computer (64-bit, Intel or AMD) and open it:

- **Windows 10 or 11:** `prompt-maker-<version>-setup.exe`. It installs for you alone (no administrator password), puts **Prompt Maker** in your Start menu and on your desktop, and opens it as its own window. The first start then gets steps 2 and 3 below by itself (ComfyUI with its own Python and PyTorch for your card, LM Studio, and a Brain that can see), each with a progress bar. If Windows says it *protected your PC*, click **More info**, then **Run anyway**.
- **Ubuntu, Mint, Pop!_OS or Debian:** `prompt-maker_<version>_amd64.deb`. **Fedora, Nobara or openSUSE:** `prompt-maker-<version>.x86_64.rpm`. It puts **Prompt Maker** in your app menu and on your desktop; steps 2 and 3 are one click each.

Each brings its own Node.js, so there is nothing to install first.

- **Any other computer:** install [Node.js](https://nodejs.org) 20.11 or newer, then `git clone https://github.com/VincentAZ/prompt-maker.git`, go into the folder and run `npm start`. Details for each system are in the [guide](docs/guide.md#installation).
- **Staying current:** **Settings → Data & updates → ⬆ Updates** checks GitHub when you ask and gets the newer version, whichever of these you chose. (A folder you downloaded as a .zip you replace yourself.)

**2. LM Studio** (free, it runs the Brain). On Linux and Windows, Prompt Maker installs it for you: when it isn't there, the banner and **Settings → Services** offer **⬇ Set up LM Studio**, which also fetches a Brain that can see (Qwen3-VL); on Windows the first start does all that by itself. On macOS, install [LM Studio](https://lmstudio.ai), download a model, and Prompt Maker finds it. A vision model (marked 👁) lets you use your own pictures.

**3. ComfyUI** (free, it makes the pictures and videos). On Windows the first start installs it; on Linux, open **Settings → Services → ⬇ Set up ComfyUI** and Prompt Maker checks your graphics card, downloads and installs it, and starts it. Then **⬇ Model files** lists the big files each model needs and gets them for you. On macOS install [ComfyUI](https://github.com/comfyanonymous/ComfyUI) yourself; Prompt Maker hooks into it. Without ComfyUI you still get the prompts to use anywhere.

Once the app and your models are installed you can unplug the internet and keep creating with LM Studio and ComfyUI. Only downloads, update checks and a Cloud Brain you added yourself go online, and only when you ask. Every render keeps the recipe ComfyUI writes into it (prompt, model, seed, settings), so a file you share can be made again by anyone with the models.

You need a computer with a good graphics card. Linux is where it's tested every day. The Windows installer and launcher have been tried on one Windows 11 PC so far; if something doesn't work there, please tell us.

Twenty-one models are ready: **Krea 2 RAW** (text to image, image to image, and a Character version that keeps the same person), **Z-Image** and the fast **Z-Image Turbo**, **Qwen Image Edit**, **LTX 2.3** and **MiniMax H3** (each one model that animates your picture and one that makes the video from words alone, and MiniMax with a Reference version for your person and a 360° Orbit that circles your picture), **MiniMax H3 Image** (from words, and an Edit version), **Wan Animate 2**, **FLUX 3 Klein Base** (from words, and an **Edit** version; INT8 ConvRot, BF16, or NVFP4 workflows, and a **Fast** one), **Nemotron Image**, NVIDIA's picture model for posters, signs and labels with the words spelled right (non-commercial use only), **MOSS Image**, OpenMOSS's picture model for words on a picture in English or Chinese, **MOSS Image Pose**, which puts a person in the pose you set in the Pose tab, and **Dirty-Moss**, its fine-tune for photos that look taken. [Add your own](docs/guide.md#adding-or-updating-a-model).

## More

**[The full guide](docs/guide.md)** covers every page, setting and trick: Create, Voices, the Assistant, rendering with ComfyUI, chains, the Library, choosing a Brain, your data, troubleshooting and development.

**Under the hood**, for the technically minded: the assistant is a local-first agent harness. The Brain (a language model running in LM Studio on your computer) doesn't compose the steps of a job; it fills in a fixed shot-list shape, and the app checks every slot against your words and sends the list back to be fixed, compiles it into deterministic steps, shows it for your approval, runs it as a durable job that survives a reload and resumes, and asks a Brain to judge the renders where you asked for the best one. Its tests run the whole path against a scripted Brain and a mock ComfyUI. More in the guide: [the assistant](docs/guide.md#-the-assistant) and [development](docs/guide.md#development).

## Contributing

Issues and pull requests are welcome. The most valuable contributions are **model playbooks**: if you've dialed in prompting for a model, export its `.json` and share it. A workflow that ships in `workflows/` must carry nobody's data: empty prompts (positive and negative), seed 0, `example.png` as its picture, only ComfyUI's own nodes where possible, and a Hugging Face link for every model file (the test suite checks this). Please keep the app dependency-free and preserve fully offline use with local models, and run `npm run test:ui` before opening a PR. Contributions are accepted under the project's [license](#license). More in the [guide](docs/guide.md#development).

## Acknowledgements

- [LM Studio](https://lmstudio.ai), for making local AI models easy.
- [ComfyUI](https://github.com/comfyanonymous/ComfyUI), for being the best local rendering engine there is.
- The prompting guides from **Krea**, **Tongyi-MAI (Z-Image)**, **Qwen (Alibaba)**, **Lightricks (LTX)**, **MiniMax** and **Wan-AI** that the bundled playbooks are built on (sources are in each model's editor).
- Fonts: Ubuntu Sans under the Ubuntu Font Licence (`public/fonts/ubuntu-font-license.txt`); [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), both under the SIL Open Font License (`public/fonts/OFL.txt`).
- The silhouette motion video behind the Wan Animate 2 clip is from [Pixabay](https://pixabay.com).

## License

The original application code is free and open source under the [MIT License](LICENSE), copyright © 2026 Serpico Enterprises LLC.

Use it, change it, share it, sell it, or build a business with it. Keep the copyright and permission notice with copies or substantial portions of the code. This release has no restriction on competing products or services.

Third-party code, fonts, models, model weights, upstream workflow material, and other assets retain their own licenses and terms. Ubuntu Sans uses the [Ubuntu Font Licence](public/fonts/ubuntu-font-license.txt); Bricolage Grotesque and JetBrains Mono use the [SIL Open Font License](public/fonts/OFL.txt). The MIT grant does not override model or service terms, including any conditions on generated output.

Version 1.72.9 restores MIT for the current application code. Previously published releases retain the license included with their release; their history is unchanged.
