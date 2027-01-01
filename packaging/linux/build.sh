#!/usr/bin/env bash
# Builds the Linux packages: dist/prompt-maker_<version>_amd64.deb (Ubuntu, Debian, Mint, Pop!_OS) and, where rpmbuild is
# on this computer, dist/prompt-maker-<version>.x86_64.rpm (Fedora, Nobara, openSUSE)
#   packaging/linux/build.sh              fetches Node (the newest 22.x, kept in packaging/linux/cache) and builds
#   NODE_VERSION=v22.23.3 packaging/linux/build.sh    a pinned Node
#   VERSION_AS=1.100.0 OUT=old packaging/linux/build.sh   one that says it is an older version (to try an update with)
# What the package holds:
#   /opt/prompt-maker/app     the app, as in this repo (nothing from any data folder)
#   /opt/prompt-maker/node    Node.js, its own copy: nothing to install first, no version to get wrong
#   /usr/bin/prompt-maker     starts it (the app's own start.sh, with that Node); --install / --uninstall as there
#   app-menu and desktop launchers with the right icon, and the promptmaker:// link for the page's Start button
# Per-user setup (the background service, start with the computer) is done by the app on its first start, as
# always: a package can't do it, it runs as root. LM Studio and ComfyUI are separate installs (see the README).
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/../.."
ROOT="$PWD"
VERSION="${VERSION_AS:-$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' package.json | head -1)}"
ARCH=amd64
NODE_ARCH=linux-x64
CACHE="$ROOT/packaging/linux/cache"
OUT="$(realpath -m "${OUT:-dist}")"
mkdir -p "$CACHE" "$OUT"

# Node: the newest 22.x unless pinned.
NODE_VERSION="${NODE_VERSION:-$(curl -fsSL https://nodejs.org/dist/index.json | sed -n 's/.*"version":"\(v22\.[0-9.]*\)".*/\1/p' | head -1)}"
[ -n "$NODE_VERSION" ] || { echo "Couldn't find a Node 22 release to bundle."; exit 1; }
TARBALL="$CACHE/node-$NODE_VERSION-$NODE_ARCH.tar.xz"
if [ ! -f "$TARBALL" ]; then
  echo "Fetching Node $NODE_VERSION…"
  curl -fsSL -o "$TARBALL" "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-$NODE_ARCH.tar.xz"
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" | grep " node-$NODE_VERSION-$NODE_ARCH.tar.xz\$" > "$TARBALL.sha256"
  (cd "$CACHE" && sha256sum -c --quiet "$TARBALL.sha256") || { echo "Node download didn't match its checksum."; rm -f "$TARBALL"; exit 1; }
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
PKG="$STAGE/pkg"
APP="$PKG/opt/prompt-maker/app"
mkdir -p "$APP" "$PKG/opt/prompt-maker/node" "$PKG/usr/bin" "$PKG/usr/share/applications" "$PKG/usr/share/icons/hicolor/scalable/apps" "$PKG/DEBIAN"

# The app: what the repo ships, nothing else (no data folder, no tests).
for f in server.js package.json start.sh LICENSE README.md lib public playbooks chains workflows; do cp -r "$ROOT/$f" "$APP/"; done
mkdir -p "$APP/docs" && cp "$ROOT/docs/guide.md" "$APP/docs/" # the in-app assistant and Help read it
cp -r "$ROOT/docs/screenshots" "$APP/docs/" # Help shows the guide's pictures (no sample renders in the package)
find "$APP" \( -name '*.tmp' -o -name __pycache__ \) -prune -exec rm -rf {} +
rm -rf "$APP/lib/standalone" "$APP"/public/standalone.* # (the separate preview, which starts from the source folder)
sed -i "s/\"version\": \"[^\"]*\"/\"version\": \"$VERSION\"/" "$APP/package.json"
chmod 755 "$APP/start.sh"

install -D -m 755 "$ROOT/packaging/linux/install-update.sh" "$PKG/opt/prompt-maker/install-update"
install -D -m 644 "$ROOT/packaging/linux/prompt-maker.policy" "$PKG/usr/share/polkit-1/actions/io.github.vincentaz.prompt-maker.policy"
printf deb > "$PKG/opt/prompt-maker/kind" # (which package this copy is from: Settings → Updates gets the same kind)

# Node, without its docs and npm (the app has no dependencies).
tar -xJf "$TARBALL" -C "$PKG/opt/prompt-maker/node" --strip-components=1
rm -rf "$PKG/opt/prompt-maker/node/lib/node_modules" "$PKG/opt/prompt-maker/node/share" "$PKG/opt/prompt-maker/node/include" "$PKG/opt/prompt-maker/node/bin/npm" "$PKG/opt/prompt-maker/node/bin/npx" "$PKG/opt/prompt-maker/node/bin/corepack" "$PKG/opt/prompt-maker/node/CHANGELOG.md" "$PKG/opt/prompt-maker/node/README.md"

cat > "$PKG/usr/bin/prompt-maker" <<'SH'
#!/bin/sh
# Prompt Maker: starts it (or opens it if it's running), with the Node.js that came with it. --install / --uninstall
# set up or remove the app-menu entry and the background service for your user, as the app's start.sh does.
exec /opt/prompt-maker/app/start.sh "$@"
SH
chmod 755 "$PKG/usr/bin/prompt-maker"

cat > "$PKG/usr/share/applications/prompt-maker.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Prompt Maker
Comment=Say what you want to see and get pictures and videos made on your own computer
Exec=prompt-maker %u
Icon=prompt-maker
Terminal=false
Categories=Graphics;AudioVideo;
MimeType=x-scheme-handler/promptmaker;
Keywords=AI;image;video;prompt;ComfyUI;
StartupWMClass=prompt-maker
DESKTOP
cp "$ROOT/public/icon.svg" "$PKG/usr/share/icons/hicolor/scalable/apps/prompt-maker.svg"
# The PNG sizes too: the window switcher and the share-screen dialog want a bitmap at their size.
for n in 32 48 64 128 256 512; do
  mkdir -p "$PKG/usr/share/icons/hicolor/${n}x${n}/apps"
  cp "$ROOT/public/icons/prompt-maker-$n.png" "$PKG/usr/share/icons/hicolor/${n}x${n}/apps/prompt-maker.png"
done

SIZE_KB="$(du -sk "$PKG" | cut -f1)"
cat > "$PKG/DEBIAN/control" <<CONTROL
Package: prompt-maker
Version: $VERSION
Section: graphics
Priority: optional
Architecture: $ARCH
Depends: libc6 (>= 2.28), libstdc++6, curl, xdg-utils
Recommends: ffmpeg, git, python3-venv, python3-pip
Installed-Size: $SIZE_KB
Maintainer: Serpico Enterprises LLC <noreply@github.com>
Homepage: https://github.com/VincentAZ/prompt-maker
Description: Pictures and videos made on your own computer, from plain words
 Say what you want to see and get pictures and videos made on your own
 computer. It works on your own machine; online services are used only when
 you connect one yourself. Comes with its own Node.js; needs
 LM Studio (the Brain) and, to render, ComfyUI (both free). Settings sets up
 ComfyUI in one click. Open it from the app menu: the first start sets up the rest.
CONTROL
cat > "$PKG/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
# Over a version from before 1.69.1 that is running: it can't tell that its files are new, and the new page would lose settings
# through it. So it starts again in half a minute: not now, for it may be what runs this installation, which would stop with it.
# (Later versions say themselves that they want a restart, when you have a moment.)
if [ "${1:-}" = configure ] && [ -n "${2:-}" ] && dpkg --compare-versions "$2" lt 1.69.1; then
  for exe in /proc/[0-9]*/exe; do
    case "$(readlink "$exe" 2>/dev/null)" in /opt/prompt-maker/node/bin/node*) ;; *) continue ;; esac
    user="$(stat -c %U "${exe%/exe}" 2>/dev/null)" && systemd-run --quiet --on-active=30 systemctl --user -M "$user@" try-restart prompt-maker.service >/dev/null 2>&1 || true
  done
fi
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor 2>/dev/null || true
echo "Prompt Maker is installed. Open it from your app menu (or run: prompt-maker). The first start sets up the rest."
POST
# Removing (not upgrading): stop Prompt Maker for whoever is running it from here, and say what stays. The per-user
# setup in each home folder is left alone (a package doesn't touch homes); it checks for the app before it does
# anything, so after removal it stays quiet, and installing again brings it back as it was.
cat > "$PKG/DEBIAN/prerm" <<'PRE'
#!/bin/sh
set -e
[ "$1" = remove ] || [ "$1" = purge ] || exit 0
# Whoever has it running: the service first (it would come back), then what was started by hand.
running() { for exe in /proc/[0-9]*/exe; do case "$(readlink "$exe" 2>/dev/null)" in /opt/prompt-maker/node/bin/node*) p="${exe%/exe}"; echo "${p#/proc/}" ;; esac; done; }
for pid in $(running); do
  grep -q 'prompt-maker\.service' "/proc/$pid/cgroup" 2>/dev/null || continue # (somebody's service may run another copy)
  user="$(stat -c %U "/proc/$pid" 2>/dev/null)" || continue
  systemctl --user -M "$user@" stop prompt-maker.service >/dev/null 2>&1 || true
done
for pid in $(running); do kill "$pid" 2>/dev/null || true; done
cat <<'NOTE'
Removing Prompt Maker. Your pictures, videos, playbooks and settings stay in your data folder
(~/.local/share/prompt-maker unless you picked another); ComfyUI and LM Studio stay too.
Its start-with-your-computer entry stays but does nothing now; installing Prompt Maker again brings it back.
To remove that entry as well, run "prompt-maker --uninstall" before removing the package, or delete
~/.config/systemd/user/prompt-maker.service and ~/.local/share/applications/prompt-maker.desktop.
NOTE
PRE
cat > "$PKG/DEBIAN/postrm" <<'POST'
#!/bin/sh
set -e
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications || true
POST
chmod 755 "$PKG/DEBIAN/postinst" "$PKG/DEBIAN/prerm" "$PKG/DEBIAN/postrm"

DEB="$OUT/prompt-maker_${VERSION}_$ARCH.deb"
fakeroot dpkg-deb --build --root-owner-group -Zxz "$PKG" "$DEB" >/dev/null
echo "Built $DEB ($(du -h "$DEB" | cut -f1), Node $NODE_VERSION)"

# The same files as an .rpm.
command -v rpmbuild >/dev/null || { echo "No .rpm: rpmbuild isn't on this computer."; exit 0; }
RPM_ROOT="$STAGE/rpm-root"
cp -a "$PKG" "$RPM_ROOT"
rm -rf "$RPM_ROOT/DEBIAN"
printf rpm > "$RPM_ROOT/opt/prompt-maker/kind"
cat > "$STAGE/prompt-maker.spec" <<SPEC
Name: prompt-maker
Version: $VERSION
Release: 1
Summary: Pictures and videos made on your own computer, from plain words
License: MIT
URL: https://github.com/VincentAZ/prompt-maker
Vendor: Serpico Enterprises LLC
BuildArch: x86_64
AutoReqProv: no
Requires: glibc >= 2.28, libstdc++, curl, xdg-utils
Recommends: git, python3, python3-pip
%global debug_package %{nil}
%global __os_install_post %{nil}
%global _build_id_links none
%define _binary_payload w19T8.xzdio
%description
Say what you want to see and get pictures and videos made on your own
computer. It works on your own machine; online services are used only when
you connect one yourself. Comes with its own Node.js; needs
LM Studio (the Brain) and, to render, ComfyUI (both free). Settings sets up
both in one click. Open it from the app menu: the first start sets up the rest.
%install
cp -a $RPM_ROOT/. %{buildroot}/
%files
%dir /opt/prompt-maker
/opt/prompt-maker/*
/usr/bin/prompt-maker
/usr/share/applications/prompt-maker.desktop
/usr/share/icons/hicolor/*/apps/prompt-maker.*
/usr/share/polkit-1/actions/io.github.vincentaz.prompt-maker.policy
%post
$(sed -e 1,2d -e '/^# Over a version/,/^fi$/d' "$PKG/DEBIAN/postinst")
%preun
[ "\$1" = 0 ] || exit 0
$(sed 1,3d "$PKG/DEBIAN/prerm")
%postun
$(sed 1,2d "$PKG/DEBIAN/postrm")
SPEC
rpmbuild -bb --quiet --define "_topdir $STAGE/rpmbuild" --define "_rpmdir $STAGE/rpms" "$STAGE/prompt-maker.spec"
RPM="$OUT/prompt-maker-$VERSION.x86_64.rpm"
mv "$STAGE"/rpms/x86_64/*.rpm "$RPM"
echo "Built $RPM ($(du -h "$RPM" | cut -f1))"
