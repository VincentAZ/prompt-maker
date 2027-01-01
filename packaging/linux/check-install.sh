#!/usr/bin/env bash
# Installs a built package for real, opens it the way the app menu does, has it update itself, and removes it again. It changes
# the computer it runs on, so it only runs on a throwaway one (GitHub's test machine or a container: CI=true).
#   CI=true packaging/linux/check-install.sh <the .deb or .rpm> <the same, built with VERSION_AS=1.100.0>
set -euo pipefail
[ "${CI:-}" = true ] || { echo "This installs and removes Prompt Maker on this computer: run it on a throwaway one, with CI=true."; exit 1; }
FILE="$(readlink -f "$1")" OLD="$(readlink -f "$2")"
URL=http://127.0.0.1:5317
fail() { echo "FAILED: $1"; cat /tmp/pm-start.log 2>/dev/null || true; journalctl --user -u prompt-maker -n 40 --no-pager 2>/dev/null || true; exit 1; }
root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
version() { curl -fs "$URL/api/settings" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p'; }
post() { local body="${2:-}"; [ -n "$body" ] || body='{}'; curl -fs --max-time 600 -X "${3:-POST}" -H "Origin: $URL" -H 'Content-Type: application/json' -d "$body" "$URL$1"; }
opens() { # opens() <version>: as the app menu opens it, but without a browser window
  (prompt-maker promptmaker://start > /tmp/pm-start.log 2>&1 &)
  for _ in $(seq 1 90); do [ "$(version || true)" = "$1" ] && return 0; sleep 1; done
  fail "it answers with version '$(version || true)', not $1"
}
want="$(sed -E 's/.*prompt-maker[_-]([0-9]+\.[0-9]+\.[0-9]+).*/\1/' <<<"$FILE")"
was="$(sed -E 's/.*prompt-maker[_-]([0-9]+\.[0-9]+\.[0-9]+).*/\1/' <<<"$OLD")"
case "$FILE" in *.deb) kind=deb ;; *) kind=rpm ;; esac

if [ $kind = deb ]; then root apt-get install -y -q "$OLD"; else root dnf install -y -q "$OLD"; fi
[ -x /usr/bin/prompt-maker ] && [ -f /usr/share/applications/prompt-maker.desktop ] || fail "the app-menu entry or the command is missing"

# A stand-in for the releases page, and for the password prompt.
feed=$(mktemp -d)
cat > "$feed/feed.mjs" <<'JS'
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
const [file, version] = process.argv.slice(2), bytes = fs.readFileSync(file), name = file.split('/').pop();
http.createServer((req, res) => res.end(req.url === '/feed' ? JSON.stringify([{ tag_name: `v${version}`, assets: [{ name, size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, browser_download_url: 'http://127.0.0.1:5397/file' }] }]) : bytes)).listen(5397, '127.0.0.1');
JS
cp /opt/prompt-maker/node/bin/node "$feed/node"
"$feed/node" "$feed/feed.mjs" "$FILE" "$want" &
trap 'kill %1 2>/dev/null || true; rm -rf "$feed"' EXIT
export LMS_BIN=/nonexistent PM_UPDATE_FEED=http://127.0.0.1:5397/feed PM_PKEXEC_BIN="$( [ "$(id -u)" = 0 ] && echo /usr/bin/env || echo /usr/bin/sudo)"
if systemctl --user show-environment >/dev/null 2>&1; then service=true; systemctl --user set-environment PM_UPDATE_FEED="$PM_UPDATE_FEED" PM_PKEXEC_BIN="$PM_PKEXEC_BIN"; else service=false; fi

opens "$was"
pgrep -f '^"?/opt/prompt-maker/node/bin/node"? .*server.js' >/dev/null || fail "it doesn't run on the Node.js it came with"
how="$(curl -fs "$URL/api/update" | sed -n 's/.*"how":"\([^"]*\)".*/\1/p')"
[ "$how" = $kind ] || fail "Settings > Updates takes this for '$how', not for a $kind"
for page in / /app.js /api/help /api/films /api/history; do curl -fs -o /dev/null "$URL$page" || fail "$page doesn't answer"; done
if $service; then
  [ "$(systemctl --user is-active prompt-maker.service)" = active ] || fail "the background service isn't running"
  [ "$(systemctl --user is-enabled prompt-maker.service)" = enabled ] || fail "it doesn't start with the computer"
fi

# Settings > Updates: it finds the newer one, checks it, has the system install it, and keeps what you chose.
post /api/settings '{"comfyUrl":"http://127.0.0.1:8199"}' PUT >/dev/null || fail "a setting could not be changed"
check="$(post /api/update/check)"
grep -q "\"latest\":\"$want\"" <<<"$check" && grep -q '"newer":true' <<<"$check" || fail "the check for updates found nothing: $check"
apply="$(post /api/update/apply)" || fail "the update broke off"
grep -q '"restart":true' <<<"$apply" && grep -q "\"version\":\"$want\"" <<<"$apply" || fail "the update wasn't installed: $apply"
post /api/services/app/restart >/dev/null || fail "it didn't restart"
for _ in $(seq 1 60); do [ "$(version || true)" = "$want" ] && break; sleep 1; done
[ "$(version || true)" = "$want" ] || fail "after the restart it is '$(version || true)', not $want"
curl -fs "$URL/api/settings" | grep -q '127.0.0.1:8199' || fail "the update lost a setting"
again="$(post /api/update/apply || true)"
grep -q 'newest version already' <<<"$again" || fail "it would install the same version again: $again"

data="$HOME/.local/share/prompt-maker"
[ -d "$data/renders" ] || fail "no data folder at $data"
if [ $kind = deb ]; then root apt-get remove -y -q prompt-maker; else root dnf remove -y -q prompt-maker; fi
[ ! -e /opt/prompt-maker ] && [ ! -e /usr/bin/prompt-maker ] || fail "files stayed after removing it: $(find /opt/prompt-maker | head -5)"
[ -d "$data/renders" ] || fail "removing it took the data folder along"
for _ in $(seq 1 15); do curl -fs -o /dev/null "$URL/" || break; sleep 1; done
! curl -fs -o /dev/null "$URL/" || fail "it still runs after it was removed"
echo "OK: $(basename "$FILE"): installs with its own Node.js, opens, updates itself from $was to $want with its settings, and is removed cleanly; the data folder stays. (Background service tested: $service)"
