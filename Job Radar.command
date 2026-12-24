#!/usr/bin/env bash
set -o pipefail

MIN_NODE_MAJOR=24
DEFAULT_PORT=3000
OPEN_BROWSER=true

for arg in "$@"; do
  if [ "$arg" = "--no-browser" ]; then
    OPEN_BROWSER=false
  fi
done

show_error() {
  local msg="$1"
  echo "" >&2
  echo "ERROR: $msg" >&2
  if [ "$OPEN_BROWSER" = true ] && command -v osascript >/dev/null 2>&1; then
    osascript - "$msg" <<'APPLESCRIPT' >/dev/null 2>&1 || true
on run argv
  display alert "Job Radar" message (item 1 of argv) as warning buttons {"OK"} default button "OK"
end run
APPLESCRIPT
  fi
}

resolve_script_dir() {
  local src="${BASH_SOURCE[0]}"
  while [ -L "$src" ]; do
    local dir
    dir="$(cd -P "$(dirname "$src")" && pwd)"
    src="$(readlink "$src")"
    [[ "$src" != /* ]] && src="$dir/$src"
  done
  cd -P "$(dirname "$src")" && pwd
}

prepend_path_if_dir() {
  local dir="$1"
  if [ -d "$dir" ] && [[ ":$PATH:" != *":$dir:"* ]]; then
    PATH="$dir:$PATH"
  fi
}

get_node_major() {
  local ver
  ver="$(node -v 2>/dev/null || true)"
  if [[ "$ver" =~ ^v?([0-9]+)\. ]]; then
    echo "${BASH_REMATCH[1]}"
  else
    echo ""
  fi
}

bootstrap_node_path() {
  # Finder-launched Terminal sessions can miss Homebrew or version-manager PATH entries.
  prepend_path_if_dir "/usr/local/bin"
  prepend_path_if_dir "/opt/homebrew/bin"
  prepend_path_if_dir "$HOME/.volta/bin"
  prepend_path_if_dir "$HOME/.asdf/shims"
  prepend_path_if_dir "$HOME/.local/share/mise/shims"
  prepend_path_if_dir "$HOME/.fnm/aliases/default/bin"
  prepend_path_if_dir "$HOME/.local/share/fnm/aliases/default/bin"
  export PATH

  local major
  major="$(get_node_major)"
  if [ -n "$major" ] && [ "$major" -ge "$MIN_NODE_MAJOR" ]; then
    return 0
  fi

  # Check keg-only Homebrew Node 24+ installations.
  local candidate
  for candidate in \
    "/opt/homebrew/opt/node@24/bin" \
    "/usr/local/opt/node@24/bin" \
    /opt/homebrew/opt/node@*/bin \
    /usr/local/opt/node@*/bin; do
    if [ -x "$candidate/node" ]; then
      local cand_ver cand_major=""
      cand_ver="$("$candidate/node" -v 2>/dev/null || true)"
      if [[ "$cand_ver" =~ ^v?([0-9]+)\. ]]; then
        cand_major="${BASH_REMATCH[1]}"
      fi
      if [ -n "$cand_major" ] && [ "$cand_major" -ge "$MIN_NODE_MAJOR" ]; then
        PATH="$candidate:$PATH"
        export PATH
        return 0
      fi
    fi
  done

  # Check nvm installations if still missing or outdated.
  local nvm_dir="${NVM_DIR:-$HOME/.nvm}"
  if [ -d "$nvm_dir/versions/node" ]; then
    local best_bin=""
    local best_major=0
    for candidate in "$nvm_dir"/versions/node/v*/bin; do
      if [ -x "$candidate/node" ]; then
        local cand_ver cand_major=""
        cand_ver="$("$candidate/node" -v 2>/dev/null || true)"
        if [[ "$cand_ver" =~ ^v?([0-9]+)\. ]]; then
          cand_major="${BASH_REMATCH[1]}"
        fi
        if [ -n "$cand_major" ] && [ "$cand_major" -ge "$MIN_NODE_MAJOR" ] && [ "$cand_major" -ge "$best_major" ]; then
          best_major="$cand_major"
          best_bin="$candidate"
        fi
      fi
    done
    if [ -n "$best_bin" ]; then
      PATH="$best_bin:$PATH"
      export PATH
      return 0
    fi
  fi
}

read_port_from_env() {
  local env_file="$1"
  local port="$DEFAULT_PORT"
  if [ ! -f "$env_file" ]; then
    echo "$port"
    return 0
  fi

  local raw_line line key val
  while IFS= read -r raw_line || [ -n "$raw_line" ]; do
    # Strip CR if file uses CRLF line endings
    raw_line="${raw_line%$'\r'}"
    # Trim leading/trailing whitespace
    line="${raw_line#"${raw_line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    if [ -z "$line" ] || [[ "$line" == \#* ]]; then
      continue
    fi
    if [[ "$line" != *=* ]]; then
      continue
    fi
    key="${line%%=*}"
    key="${key%"${key##*[![:space:]]}"}"
    if [ "$key" != "PORT" ]; then
      continue
    fi
    val="${line#*=}"
    # Strip inline comment
    val="${val%%#*}"
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"
    # Strip surrounding single or double quotes
    val="${val#\"}"
    val="${val%\"}"
    val="${val#\'}"
    val="${val%\'}"
    if [[ "$val" =~ ^[0-9]+$ ]] && [ "$val" -ge 1 ] && [ "$val" -le 65535 ]; then
      port="$val"
    fi
  done < "$env_file"

  echo "$port"
}

is_server_ready() {
  local health_url="$1"
  curl -fsS --max-time 1 --noproxy '*' "$health_url" >/dev/null 2>&1
}

open_url() {
  local url="$1"
  if [ "$OPEN_BROWSER" != true ]; then
    return 0
  fi
  if ! open "$url" >/dev/null 2>&1; then
    show_error "Job Radar is running at $url, but the browser could not be opened automatically."
  fi
}

needs_npm_install() {
  local app_dir="$1"
  if [ ! -d "$app_dir/node_modules" ]; then
    return 0
  fi
  if [ ! -x "$app_dir/node_modules/.bin/tsx" ] || [ ! -x "$app_dir/node_modules/.bin/vite" ]; then
    return 0
  fi
  return 1
}

needs_web_build() {
  local app_dir="$1"
  local dist_index="$app_dir/dist/web/index.html"
  if [ ! -f "$dist_index" ]; then
    return 0
  fi

  local rel full
  for rel in "index.html" "package.json" "vite.config.ts" "tsconfig.json"; do
    full="$app_dir/$rel"
    if [ -f "$full" ] && [ "$full" -nt "$dist_index" ]; then
      return 0
    fi
  done

  local dir
  for dir in "$app_dir/src/web" "$app_dir/src/shared"; do
    if [ -d "$dir" ]; then
      if [ -n "$(find "$dir" -type f -newer "$dist_index" 2>/dev/null | head -n 1)" ]; then
        return 0
      fi
    fi
  done

  return 1
}

# --- Main ---

APP_DIR="$(resolve_script_dir)"
cd "$APP_DIR" || exit 1

if [ ! -f "$APP_DIR/package.json" ]; then
  show_error "Could not find package.json next to Job Radar.command.

Keep Job Radar.command inside the job-radar folder (create a macOS Alias or symlink on your Desktop instead of moving the file)."
  exit 1
fi

PORT="$(read_port_from_env "$APP_DIR/.env")"
URL="http://127.0.0.1:${PORT}"
HEALTH_URL="${URL}/api/health"

# Fast path: if server is already running, just open the dashboard
if is_server_ready "$HEALTH_URL"; then
  echo "Job Radar is already running at $URL"
  open_url "$URL"
  exit 0
fi

bootstrap_node_path

if ! command -v node >/dev/null 2>&1; then
  show_error "Node.js ${MIN_NODE_MAJOR}+ is required to run Job Radar, but 'node' was not found.

Easy install options on macOS:
1. Download Node.js ${MIN_NODE_MAJOR}+ from https://nodejs.org
2. Or run in Terminal: brew install node

After installing, double-click Job Radar.command again."
  exit 1
fi

NODE_VER="$(node -v 2>/dev/null || true)"
NODE_MAJOR="$(get_node_major)"
if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt "$MIN_NODE_MAJOR" ]; then
  show_error "Job Radar requires Node.js ${MIN_NODE_MAJOR}+ (detected: ${NODE_VER:-unknown}).

Please update Node.js from https://nodejs.org (or run: brew install node) and double-click Job Radar.command again."
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  show_error "npm was not found on PATH.

Reinstall Node.js ${MIN_NODE_MAJOR}+ from https://nodejs.org (with npm included) and double-click Job Radar.command again."
  exit 1
fi

DATA_DIR="$APP_DIR/data"
mkdir -p "$DATA_DIR"
BUILD_LOG="$DATA_DIR/build.log"
SERVER_LOG="$DATA_DIR/server.log"

NEEDS_INSTALL=false
NEEDS_BUILD=false

if needs_npm_install "$APP_DIR"; then
  NEEDS_INSTALL=true
  NEEDS_BUILD=true
elif needs_web_build "$APP_DIR"; then
  NEEDS_BUILD=true
fi

if [ "$NEEDS_INSTALL" = true ] || [ "$NEEDS_BUILD" = true ]; then
  rm -f "$BUILD_LOG"

  if [ "$NEEDS_INSTALL" = true ]; then
    echo "Installing Job Radar dependencies (first-time setup)..."
    npm install 2>&1 | tee "$BUILD_LOG"
    EXIT_CODE=${PIPESTATUS[0]}
    if [ "$EXIT_CODE" -ne 0 ]; then
      show_error "Dependency installation (npm install) failed with exit code ${EXIT_CODE}.

Check ${BUILD_LOG} for details."
      exit 1
    fi
  fi

  if [ "$NEEDS_BUILD" = true ]; then
    echo "Building Job Radar dashboard..."
    if [ "$NEEDS_INSTALL" = true ]; then
      npm run build 2>&1 | tee -a "$BUILD_LOG"
    else
      npm run build 2>&1 | tee "$BUILD_LOG"
    fi
    EXIT_CODE=${PIPESTATUS[0]}
    if [ "$EXIT_CODE" -ne 0 ]; then
      show_error "Building Job Radar (npm run build) failed with exit code ${EXIT_CODE}.

Check ${BUILD_LOG} for details."
      exit 1
    fi
  fi
fi

echo "Starting Job Radar server on ${URL}..."
nohup npm start </dev/null >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
disown "$SERVER_PID" 2>/dev/null || true

# Wait up to 20 seconds for /api/health
for _ in $(seq 1 40); do
  sleep 0.5
  if is_server_ready "$HEALTH_URL"; then
    echo "Job Radar is running at ${URL}"
    echo "You can close this Terminal window. To stop the server later, open Settings -> Stop Server in the dashboard."
    open_url "$URL"
    exit 0
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    break
  fi
done

show_error "Job Radar did not respond on ${URL} within 20 seconds.

Check ${SERVER_LOG} for details."
exit 1
