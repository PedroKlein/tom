#!/usr/bin/env bash
# A throwaway Pi with Tom and a fake model provider, for seeing and driving it apart from the Pi you work in.
set -euo pipefail

usage() {
	cat <<'EOF'
Usage: scripts/lab.sh <command>

  up      Start the lab Pi, install Tom and the fake model provider, and print an owner sign-in link
  link    Print a new owner sign-in link
  apply   Build Tom if it changed since the last start or apply and roll it out to the lab Pi
  status  Say whether the lab Pi runs
  logs    Follow the lab Pi's server log
  down    Stop the lab Pi and delete its folder

PI_LAB names the lab Pi (default "tom"; its folder is /tmp/pi-<name>).
Run `source scripts/env.sh` first.
EOF
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
version="$(node -p 'require(process.argv[1]).devDependencies["@earendil-works/pi-roam"]' "$root/package.json")"
lab_roam="/tmp/pi-lab-roam-$version"
roam="$lab_roam/node_modules/@earendil-works/pi-roam"
dir="/tmp/pi-${PI_LAB:-tom}"
port="${PI_LAB_PORT:-}"

pi_roam() {
	node "$roam/dist/pi-roam.js" --dir "$dir" "$@"
}

install_roam() {
	[ -f "$lab_roam/node_modules/.package-lock.json" ] && return
	mkdir -p "$lab_roam"
	npm install --prefix "$lab_roam" --ignore-scripts --no-audit --no-fund "@earendil-works/pi-roam@$version" >/dev/null
}

start() {
	pi_roam ${port:+--port "$port"} | grep -o 'http://[^ ]*/sign-in/owner/[^ ]*'
}

install_faux_model() {
	local faux="$dir/faux-model"
	rm -rf "$faux"
	cp -R "$roam/src/api/v1/testing/faux-model-provider" "$faux"
	sed -i.bak 's/pi\.test-model-provider/lab.faux-model/g; s/"title": "Test model provider"/"title": "Fake models", "version": "0.0.0"/' \
		"$faux"/*.ts "$faux/plugin.json"
	rm -f "$faux"/*.bak
	pi_roam plugin install "$faux" --yes >/dev/null
}

case "${1:-}" in
up)
	install_roam
	link="$(start)"
	pi_roam plugin install "$root" --yes >/dev/null
	install_faux_model
	pi_roam plugin list | grep '^yours' || true
	echo "$link"
	;;
link) start ;;
apply) pi_roam apply ;;
status) pi_roam status ;;
logs) tail -f "$dir/logs/server.log" ;;
down)
	pi_roam stop || true
	rm -rf "$dir"
	;;
-h | --help | help) usage ;;
*)
	usage >&2
	exit 2
	;;
esac
