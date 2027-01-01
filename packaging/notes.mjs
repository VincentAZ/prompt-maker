// The text beside the downloads on the releases page: what is new, from the README, and which file to take.
//   node packaging/notes.mjs <version> > notes.md
import fs from 'node:fs/promises';
import path from 'node:path';

const version = process.argv[2], root = path.resolve(import.meta.dirname, '..'), repo = 'https://github.com/VincentAZ/prompt-maker';
const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
const entry = readme.split('\n').find(l => l.startsWith(`**${version} `)) || '';
const news = entry.replace(/\]\((?!https?:)([^)]+)\)/g, (_, to) => `](${repo}/blob/v${version}/${to.startsWith('#') ? `README.md${to}` : to})`);
process.stdout.write(`${news ? `${news}\n\n` : ''}## Which file do I take?

| Your computer (64-bit, Intel or AMD) | File |
|---|---|
| **Windows 10 or 11** | \`prompt-maker-${version}-setup.exe\` |
| **Ubuntu, Mint, Pop!_OS, Debian** | \`prompt-maker_${version}_amd64.deb\` |
| **Fedora, Nobara, openSUSE** | \`prompt-maker-${version}.x86_64.rpm\` |

Open the file you downloaded, and then **Prompt Maker** from your Start menu or app menu. It brings everything it runs on; the first start helps you get the rest.

**Windows says "Windows protected your PC"?** Windows says that about installers it doesn't know. Click **More info**, then **Run anyway**. \`SHA256SUMS.txt\` has the fingerprint of every file, if you want to check yours.

You already have Prompt Maker? **Settings → Data & updates → ⬆ Updates** gets this version for you.
`);
