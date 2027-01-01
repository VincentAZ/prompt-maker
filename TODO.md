# To do

The backlog, in the order it's worth doing. Point a new Claude session at this file. Each item says why it matters
and what "done" looks like; done items go to docs/whats-new.md with the version that shipped them.

## Next

1. **The installers build themselves.** Push the tag of a version (`git tag v1.126.0 && git push origin v1.126.0`) and
   `.github/workflows/installers.yml` builds the Windows installer, the .deb and the .rpm, installs, opens and removes each
   on a clean machine, and puts them on the releases page with the README's news of that version. Started by hand
   (Actions → Installers → Run workflow) it only builds and checks.
2. **Windows, still to try** (the user's Windows testers do these): a render on the Intel Arc (needs a model file;
   the Krea 2 ones are 10+ GB) and on an NVIDIA card (the CUDA 13 / 12.6 choice by driver version is written, not
   tried); the Startup entry at a real sign-in; the first-start screen on a PC with less than 20 GB of memory
   (Qwen3-VL 4B) and on one with Smart App Control off (here it was on, and refused one scipy file once: the retry is
   written for that). The test suite doesn't run on Windows (its fakes are shell scripts and it wants
   `google-chrome`). Linux could get the same first-start screen (LM Studio through its AppImage or .deb, the Brain
   through lms).
3. **Two people signed in on one computer.** Prompt Maker has one address and no password. On Linux the launcher refuses to open
   somebody else's and says so, but who types the address in a browser gets there. A key that only the person's own window
   has, and an address for each person, would close that, on Windows too.
4. **App-name change**: decided 2026-10-20, the name stays Prompt Maker for now. If that changes, do it before more
   users: repo, package name, data folder, service unit names, the `promptmaker://` link, the installer's AppId
   stays (it's a GUID), the README.
5. **🎲 Surprise me on a real Brain** (1.68.0 ran only against the mock): the user tries it on the main Brain.

Decided, not to do: **signing the Windows installer** (the user said no, more than once; don't propose it). The guide's
"More info → Run anyway" stays.

## Ideas, not scheduled

- A Linux install USB (Ubuntu autoinstall) with Prompt Maker, LM Studio, ComfyUI and the NVIDIA driver installed on
  first boot: the "dedicated box" tier.

## Done

Shipped items are in [docs/whats-new.md](docs/whats-new.md) and the [releases](https://github.com/VincentAZ/prompt-maker/releases).
