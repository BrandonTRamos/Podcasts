#!/usr/bin/env bash
# Install reviewed copies so switching branches cannot change the live helper.
set -euo pipefail
cd "$(dirname "$0")"
dest="$HOME/.config/tincan/one-episode"
install -d -m 700 "$dest"
if [[ ! -e "$dest/settings.json" ]]; then
  install -m 600 settings.example.json "$dest/settings.json"
  echo "Fill in $dest/settings.json and run this installer again." >&2
  exit 1
fi
python3 -B -c 'import single_poll; single_poll.preflight()'
exec 9>>"$dest/run.py"
flock -n 9 || { echo 'Episode in progress' >&2; exit 1; }
for file in settings.example.json session.py single_poll.py verify.py public_feed.py favorites.py run.py; do
  install -m 600 "$file" "$dest/$file.new"
  mv -f "$dest/$file.new" "$dest/$file"
done
units="$HOME/.config/systemd/user"
mkdir -p "$units"
install -m 644 tincan-favorites.{service,timer} "$units/"
