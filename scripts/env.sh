# source me: Node 26.15+ and the repo's dev tools first on PATH, and a Chromium for the browser tests.
_root="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
_runtime="$(ls -td "$HOME/Library/Application Support/Pi/runtime"/*/ 2>/dev/null | head -1)"
[ -x "${_runtime}node/bin/node" ] && PATH="${_runtime}node/bin:$PATH"
export PATH="$_root/node_modules/.bin:$PATH"
if [ -z "${CHROMIUM_BIN:-}" ]; then
	for _bin in "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell; do
		[ -x "$_bin" ] && export CHROMIUM_BIN="$_bin"
	done
fi
unset _root _runtime _bin
