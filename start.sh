#!/usr/bin/env bash
# Starts Prompt Maker (and LM Studio's local server if needed), then opens it in the browser.
#   ./start.sh              start it, or just open it if it's already running. On Linux the first start also
#                           sets it up: app-menu and desktop launchers, a background service that starts it at login (and
#                           LM Studio's server), and the link the page's Start button uses. Undo: --uninstall
#   ./start.sh --install    set that up again (after --uninstall)
#   ./start.sh --uninstall  remove it; start Prompt Maker by hand from then on
# Also what the app-menu entry and the promptmaker://start link run.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

# Its address: the one this start was given, else the one it was set up with, else 5317.
UNIT="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/prompt-maker.service"
set_up() { sed -n 's/^Environment=PORT=\([0-9]*\)$/\1/p' "$UNIT" 2>/dev/null || true; }
PORT="${PORT:-$(set_up)}"
export PORT="${PORT:-5317}"
URL="http://127.0.0.1:$PORT"
# The Node.js that came with the package (a .deb puts it beside the app), else the one on this computer.
BUNDLED="$(dirname "$PWD")/node/bin/node"
NODE="$( [ -x "$BUNDLED" ] && echo "$BUNDLED" || command -v node || echo "$HOME/.local/bin/node")"
LMS="$(command -v lms || echo "$HOME/.lmstudio/bin/lms")"
SETUP=(env PORT="$PORT" LMS_BIN="$LMS" "$NODE" lib/autostart.js)

running() { curl -fs -o /dev/null "$URL/api/settings"; }

# Opens the page as its own app window (a Chromium-family browser does app windows: Brave, Chromium, Chrome, Edge),
# with its own browser profile in the data folder, so it behaves like a desktop app. Without one, the page opens in
# whatever browser is the default. PM_BROWSER=/path forces a browser (or "default"); PM_WAYLAND=1 keeps the window on
# native Wayland under GNOME (see open_app).
DATA="${PROMPT_MAKER_DATA:-${XDG_DATA_HOME:-$HOME/.local/share}/prompt-maker}"
open_app() {
  local bin="${PM_BROWSER:-}" profile="$DATA/browser"
  if [ -z "$bin" ]; then
    for c in brave-browser brave chromium chromium-browser google-chrome google-chrome-stable microsoft-edge; do
      command -v "$c" >/dev/null 2>&1 && { bin="$(command -v "$c")"; break; }
    done
  fi
  if [ -n "$bin" ] && [ "$bin" != default ]; then
    mkdir -p "$profile"
    # Chrome's custom Linux app frame squeezes the whole title bar, including minimize/maximize/close. This profile
    # belongs only to Prompt Maker, so ask Chrome to use the desktop's normal-sized title bar without changing the
    # person's regular browser. If this window is already open, the preference safely takes effect next time.
    "$NODE" lib/browser-profile.js "$profile" >/dev/null 2>&1 || true
    # GNOME's Wayland compositor never lets a window ask for the desktop's title bar (no xdg-decoration protocol), so
    # there the browser ignores that preference and draws its own: a 23-pixel bar with the buttons shrunk to fit.
    # Opened through XWayland instead, GNOME decorates the window itself: its normal title bar and full-sized
    # minimize/maximize/close. But there the GPU's video decoder crashes Chrome's GPU process as soon as a video
    # plays (Chrome 156, NVIDIA 595: "video decode error"), and after three crashes Chrome draws the whole window
    # without the GPU, so videos skip. Videos are decoded on the processor instead: smooth up to 2K, with everything
    # else still drawn by the GPU. Other Wayland desktops (KDE, Sway) decorate Wayland windows directly, so they keep
    # native Wayland. PM_WAYLAND=1 keeps it on GNOME too.
    local platform=()
    if [ "${XDG_SESSION_TYPE:-}" = wayland ] && [[ "${XDG_CURRENT_DESKTOP:-}" == *GNOME* ]] && [ -n "${DISPLAY:-}" ] \
      && [ "${PM_WAYLAND:-}" != 1 ]; then platform=(--ozone-platform=x11 --disable-accelerated-video-decode); fi
    # On Wayland the browser ignores --class and names an app window "<browser>-<address>__-Default", so the dock
    # couldn't tie it to the app-menu entry and showed a gear. The window gets that name on X11 too (--class) and
    # the entry's StartupWMClass follows the browser in use, so the dock shows the green star on both.
    local wmclass; wmclass="$(wm_class "$bin")"
    name_entry "$wmclass"
    # (A browser that stops at once with an error could not open: then the page opens in the usual one.)
    (
      since=$SECONDS
      "$bin" --app="$URL" --user-data-dir="$profile" --no-first-run --no-default-browser-check --class="$wmclass" \
        "${platform[@]}" --disable-component-update --disable-sync >/dev/null 2>&1 \
        || { [ $((SECONDS - since)) -lt 5 ] && xdg-open "$URL" >/dev/null 2>&1; } || true
    ) &
  else
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
  return 0
}
# The name a Chromium-family browser gives the app window on Wayland: its own short name, the page's address without
# the port, "__", and the profile ("brave-127.0.0.1__-Default"; checked on Brave 153 and Chrome).
wm_class() {
  local prefix
  case "$(basename "$1")" in
    brave*) prefix=brave ;; google-chrome*) prefix=chrome ;; chromium*) prefix=chromium ;; microsoft-edge*) prefix=msedge ;;
    *) echo prompt-maker; return 0 ;;
  esac
  echo "$prefix-$(sed -E 's#^[a-z]+://##; s#[:/].*##' <<<"$URL")__-Default"
}
# Points every launcher at that name, so the dock shows this window with Prompt Maker's icon whether it was opened
# from the app menu or from the desktop shortcut.
name_entry() {
  local entry desktop_dir="${XDG_DESKTOP_DIR:-}"
  if [ -z "$desktop_dir" ] && [ -f "$HOME/.config/user-dirs.dirs" ]; then
    desktop_dir="$(sed -n 's/^XDG_DESKTOP_DIR="\(.*\)"$/\1/p' "$HOME/.config/user-dirs.dirs")"
    desktop_dir="${desktop_dir/\$HOME/$HOME}"
  fi
  local desktop="${desktop_dir:-$HOME/Desktop}/Prompt Maker.desktop"
  for entry in "${XDG_DATA_HOME:-$HOME/.local/share}/applications/prompt-maker.desktop" "$desktop"; do
    [ -f "$entry" ] && grep -q '^StartupWMClass=' "$entry" && ! grep -qx "StartupWMClass=$1" "$entry" \
      && sed -i "s/^StartupWMClass=.*/StartupWMClass=$1/" "$entry" 2>/dev/null
  done
  return 0
}
wait_up() { for _ in $(seq 1 60); do running && return 0; service_failing && return 1; sleep 1; done; return 1; }
# The service stopped with an error (and is waiting to retry, or gave up): don't wait the full minute for it.
service_failing() { systemctl --user show -p SubState --value prompt-maker.service 2>/dev/null | grep -qE '^(auto-restart|failed)$'; }
field() { sed -n "s/.*\"$1\":\([a-z]*\).*/\1/p"; } # reads one true/false from the status JSON

case "${1:-}" in
  --install)
    "${SETUP[@]}" install "$(running || echo --now)" >/dev/null
    wait_up && echo "Prompt Maker is set up: it's in your app menu, starts with your computer, and runs at $URL" \
      || echo "Set up, but Prompt Maker isn't answering yet. See: journalctl --user -u prompt-maker"
    exit 0 ;;
  --uninstall)
    "${SETUP[@]}" uninstall >/dev/null
    echo "Removed. Start Prompt Maker with ./start.sh when you need it (./start.sh --install sets it up again)."
    exit 0 ;;
esac

# Somebody else who is signed in on this computer has theirs at this address: this must never open that one.
owner="$(awk -v p=":$(printf %04X "$PORT")" '$4 == "0A" && substr($2, length($2) - 4) == p { print $8; exit }' /proc/net/tcp 2>/dev/null || true)"
if [ -n "$owner" ] && [ "$owner" != "$(id -u)" ] && [ "$owner" != 0 ]; then
  said="Prompt Maker is open for somebody else who is signed in on this computer. Ask them to stop it (Settings, Services, Stop) or to sign out, then open it again."
  echo "$said"
  if command -v zenity >/dev/null; then zenity --info --title="Prompt Maker" --text="$said"
  elif command -v kdialog >/dev/null; then kdialog --title "Prompt Maker" --msgbox "$said"
  elif command -v notify-send >/dev/null; then notify-send "Prompt Maker" "$said"; fi >/dev/null 2>&1 || true
  exit 1
fi

# Opened from the page's Start button: no need for another browser tab, the page reconnects on its own.
FROM_LINK=false
[[ "${1:-}" == promptmaker://* ]] && FROM_LINK=true

# First start on Linux: set it up once (unless you removed the setup before).
STATUS="$("${SETUP[@]}" status 2>/dev/null || echo '{}')"
if [ "$(field supported <<<"$STATUS")" = true ] && [ "$(field declined <<<"$STATUS")" != true ] \
  && { [ "$(field service <<<"$STATUS")" != true ] || [ "$(field launcher <<<"$STATUS")" != true ]; }; then
  echo "Setting Prompt Maker up: app menu, start with your computer… (undo: ./start.sh --uninstall)"
  STATUS="$("${SETUP[@]}" install "$(running || echo --now)" || echo '{}')"
# Set up for a copy that's gone (the package removed, the folder moved), or by an older version: point it here.
elif [ "$(field missing <<<"$STATUS")" = true ] || [ "$(field old <<<"$STATUS")" = true ]; then
  STATUS="$("${SETUP[@]}" repair || echo '{}')"
fi

# Set up as a service but stopped? Start the service rather than a second copy.
# (Only when that one has this address: a start that was given another one leaves it alone.)
if ! running && [ "$(field service <<<"$STATUS")" = true ] && [ "$(set_up)" = "$PORT" ]; then
  # It won't come up (or this session has no such services): stop its retrying and start Prompt Maker right here instead (below).
  { systemctl --user start prompt-maker.service && wait_up; } || systemctl --user stop prompt-maker.service || true
fi

if running; then
  echo "Prompt Maker is running at $URL"
  $FROM_LINK || open_app
  exit 0
fi

if [ -x "$LMS" ] && "$LMS" server status 2>&1 | grep -qi "not running"; then
  echo "Starting LM Studio server…"
  "$LMS" server start
fi

$FROM_LINK || (sleep 1 && open_app) &
exec "$NODE" server.js
