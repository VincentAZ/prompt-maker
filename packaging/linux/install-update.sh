#!/bin/sh
# Settings → Updates runs this behind the system's password prompt (pkexec), to install the version it downloaded:
#   install-update <file> <its sha256>
# The file is copied to a folder only root can write to and checked there, so what was checked is what is installed. It has to be
# Prompt Maker, and newer than what is here. The system's own installer does the rest, and its word is final.
set -eu
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
file=$1 print=$2
case "$file" in *.deb) kind=deb ;; *.rpm) kind=rpm ;; *) echo "This is not a package."; exit 2 ;; esac
dir=$(mktemp -d /var/tmp/prompt-maker-XXXXXX)
trap 'rm -rf "$dir"' EXIT
new="$dir/prompt-maker.$kind"
cp -- "$file" "$new"
chmod 755 "$dir"; chmod 644 "$new"
[ "$(sha256sum "$new" | cut -d' ' -f1)" = "$print" ] || { echo "The download was changed after it came in."; exit 3; }
newer() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ] || { echo "This version is not newer than the one you have."; exit 5; }; }
if [ $kind = deb ]; then
  [ "$(dpkg-deb -f "$new" Package)" = prompt-maker ] || { echo "This is not Prompt Maker."; exit 4; }
  newer "$(dpkg-deb -f "$new" Version)" "$(dpkg-query -W -f='${Version}' prompt-maker 2>/dev/null || echo 0)"
  DEBIAN_FRONTEND=noninteractive apt-get install -y "$new"
else
  [ "$(rpm -qp --qf '%{NAME}' "$new" 2>/dev/null)" = prompt-maker ] || { echo "This is not Prompt Maker."; exit 4; }
  newer "$(rpm -qp --qf '%{VERSION}' "$new" 2>/dev/null)" "$(rpm -q --qf '%{VERSION}' prompt-maker 2>/dev/null || echo 0)"
  if command -v dnf >/dev/null; then dnf install -y "$new"; else zypper --non-interactive install --allow-unsigned-rpm "$new"; fi
fi
