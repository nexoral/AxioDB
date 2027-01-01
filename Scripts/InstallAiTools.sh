#!/usr/bin/env bash
set -uo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_PREFIX="$HOME/.local"
OUT_DIR="$PROJECT_ROOT/graphify-out"
GRAPH_JSON="$OUT_DIR/graph.json"
GRAPHIFY_PACKAGE="graphifyy"
GRAPHIFY_PYTHON=""

info() { printf '%s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*"; }
err() { printf 'Error: %s\n' "$*" >&2; }

confirm() {
  local reply=""
  read -r -p "$1 [y/N] " reply || reply=""
  case "$reply" in [yY]|[yY][eE][sS]) return 0 ;; *) return 1 ;; esac
}

find_openspec() {
  local bin
  bin="$(command -v openspec || true)"
  if [[ -n "$bin" ]]; then
    printf '%s' "$bin"
  elif [[ -x "$INSTALL_PREFIX/bin/openspec" ]]; then
    printf '%s' "$INSTALL_PREFIX/bin/openspec"
  fi
}

install_openspec() {
  local bin version
  bin="$(find_openspec)"
  if [[ -n "$bin" ]]; then
    if version="$("$bin" --version 2>&1)"; then
      printf 'OpenSpec is ready (%s).\n' "$version"
      return 0
    fi
    printf 'OpenSpec was found at %s but failed to run:\n%s\n' "$bin" "$version" >&2
    return 1
  fi

  if ! command -v node >/dev/null 2>&1; then
    echo 'OpenSpec install failed: Node.js 22.20 or newer is required, but Node.js was not found.' >&2
    return 1
  fi
  if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 20) ? 0 : 1)'; then
    printf 'OpenSpec install failed: Node.js 22.20 or newer is required; found %s.\n' "$(node --version)" >&2
    return 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    echo 'OpenSpec install failed: npm was not found on PATH.' >&2
    return 1
  fi

  echo 'Installing OpenSpec CLI with npm...'
  if ! npm install --global --prefix "$INSTALL_PREFIX" @fission-ai/openspec@latest; then
    echo 'OpenSpec install failed. npm printed the package or permission error above.' >&2
    return 1
  fi
  bin="$INSTALL_PREFIX/bin/openspec"
  if [[ ! -x "$bin" ]]; then
    printf 'OpenSpec install failed: npm succeeded but the executable is missing at %s.\n' "$bin" >&2
    return 1
  fi
  if ! version="$("$bin" --version 2>&1)"; then
    printf 'OpenSpec install failed: the new executable could not run:\n%s\n' "$version" >&2
    return 1
  fi
  printf 'OpenSpec CLI installed (%s).\n' "$version"
  if [[ ":$PATH:" != *":$INSTALL_PREFIX/bin:"* ]]; then
    printf 'Add %s/bin to PATH to run openspec directly.\n' "$INSTALL_PREFIX"
  fi
}

show_machine() {
  info 'Machine'
  info "  OS:     $(uname -s) $(uname -r)"
  info "  Arch:   $(uname -m)"
  if [[ -r /etc/os-release ]]; then
    info "  Distro: $(sed -n 's/^PRETTY_NAME="\(.*\)"/\1/p' /etc/os-release)"
  elif [[ "$(uname -s)" == 'Darwin' ]]; then
    info "  Distro: macOS $(sw_vers -productVersion 2>/dev/null || echo '?')"
  fi
  info "  Shell:  ${SHELL:-unknown}"
}

is_supported_python() {
  command -v "$1" >/dev/null 2>&1 &&
    "$1" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1
}

shebang_python() {
  local bin="${1:-}" py
  [[ -n "$bin" && -x "$bin" ]] || return 1
  py="$(head -n1 "$bin" | sed -n 's/^#!//p')"
  py="${py%% *}"
  case "$py" in */python*|*/pypy*) [[ -x "$py" ]] && { printf '%s' "$py"; return 0; } ;; esac
  return 1
}

resolve_python() {
  local py
  py="$(shebang_python "$(command -v graphify 2>/dev/null || true)" || true)"
  [[ -n "$py" ]] && is_supported_python "$py" && { printf '%s' "$py"; return 0; }
  for py in python3 python; do
    is_supported_python "$py" && { command -v "$py"; return 0; }
  done
  return 1
}

pipx_python() {
  local venvs
  venvs="$(pipx environment --value PIPX_LOCAL_VENVS 2>/dev/null || true)"
  [[ -n "$venvs" ]] || venvs="${PIPX_HOME:-$HOME/.local/share/pipx}/venvs"
  [[ -x "$venvs/$GRAPHIFY_PACKAGE/bin/python" ]] && printf '%s' "$venvs/$GRAPHIFY_PACKAGE/bin/python"
}

pipx_graphify_bin() {
  local bin
  bin="$(pipx environment --value PIPX_BIN_DIR 2>/dev/null || true)"
  [[ -n "$bin" && -x "$bin/graphify" ]] && printf '%s' "$bin/graphify"
}

graphify_module_ok() {
  [[ -n "${1:-}" ]] && "$1" -c 'import graphify' >/dev/null 2>&1
}

graphify_cli_ok() {
  local py="$1" bin
  bin="$(command -v graphify 2>/dev/null || true)"
  [[ -n "$bin" ]] || bin="$(pipx_graphify_bin || true)"
  [[ -n "$bin" ]] && graphify_module_ok "$py" && "$bin" --help >/dev/null 2>&1
}

install_pipx() {
  local py="$1" pipx_venv="$HOME/.local/share/axiodb-pipx"
  if command -v apt-get >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    if sudo -n apt-get update -qq && sudo -n apt-get install -y pipx; then return 0; fi
  fi
  if command -v brew >/dev/null 2>&1; then
    if brew install pipx; then return 0; fi
  fi
  if ! "$py" -m venv "$pipx_venv"; then
    err "Could not create a private pipx environment at $pipx_venv. Install the OS python3-venv package and retry."
    return 1
  fi
  if ! "$pipx_venv/bin/python" -m pip install --upgrade pipx; then
    err "Could not install pipx into $pipx_venv. Check the pip error above and retry."
    return 1
  fi
  export PATH="$pipx_venv/bin:$PATH"
}

install_graphify_package() {
  local py="$1" pipx_bin_dir
  if ! command -v pipx >/dev/null 2>&1; then
    warn 'pipx was not found; setting it up with available package managers or a private Python environment.'
    install_pipx "$py" || { err 'Could not set up pipx using apt, brew, or a private Python environment.'; return 1; }
  fi
  info "Installing $GRAPHIFY_PACKAGE via pipx..."
  if ! pipx install "$GRAPHIFY_PACKAGE"; then
    warn 'pipx install failed; checking whether the existing Graphify tool can be upgraded.'
    pipx upgrade "$GRAPHIFY_PACKAGE" || { err "pipx could not install or upgrade $GRAPHIFY_PACKAGE. See the pipx error above."; return 1; }
  fi
  pipx ensurepath >/dev/null 2>&1 || true
  export PATH="$HOME/.local/bin:$PATH"
  pipx_bin_dir="$(pipx environment --value PIPX_BIN_DIR 2>/dev/null || true)"
  [[ -n "$pipx_bin_dir" ]] && export PATH="$pipx_bin_dir:$PATH"
}

install_graphify_cli() {
  local py
  export PATH="$HOME/.local/bin:$PATH"
  if command -v pipx >/dev/null 2>&1; then
    local pipx_bin_dir
    pipx_bin_dir="$(pipx environment --value PIPX_BIN_DIR 2>/dev/null || true)"
    [[ -n "$pipx_bin_dir" ]] && export PATH="$pipx_bin_dir:$PATH"
  fi

  show_machine
  echo
  py="$(resolve_python || true)"
  if [[ -z "$py" ]]; then
    err 'Python 3.10 or newer was not found. Install it and retry:'
    err '  Debian/Ubuntu: sudo apt install python3 python3-pip'
    err '  macOS:         brew install python'
    return 1
  fi
  printf 'Python: %s (%s)\n\n' "$py" "$("$py" -V 2>&1)"

  if graphify_cli_ok "$py"; then
    info 'Graphify CLI is already installed.'
  else
    info 'Graphify CLI is not installed or failed verification.'
    install_graphify_package "$py" || { err "Graphify package setup failed. Expected the CLI from PyPI package '$GRAPHIFY_PACKAGE'."; return 1; }
    py="$(resolve_python || true)"
    graphify_cli_ok "$py" || py="$(pipx_python || true)"
    graphify_cli_ok "$py" || { err 'Graphify verification failed: its command or Python module is unavailable.'; return 1; }
    info 'Graphify CLI installed and verified.'
  fi
  GRAPHIFY_PYTHON="$py"
}

build_graph() {
  local py="$1"
  info 'Building the code knowledge graph (AST only, no LLM)...'
  "$py" - <<'PY'
import sys
from pathlib import Path
from graphify.watch import _rebuild_code
sys.exit(0 if _rebuild_code(Path('.')) else 1)
PY
}

maybe_build_graph() {
  local mode="$1"
  if [[ "$mode" == 'skip' ]]; then
    info 'Graph build skipped (non-interactive install only).'
    return 0
  fi
  if [[ "$mode" == 'build' ]]; then
    if build_graph "$GRAPHIFY_PYTHON"; then
      info "Done. See $OUT_DIR/graph.json and $OUT_DIR/GRAPH_REPORT.md."
      return 0
    fi
    err 'Graph build failed. Ensure the repository root is readable and Graphify is up to date.'
    return 1
  fi

  if [[ -f "$GRAPH_JSON" ]]; then
    info "A graph already exists at $GRAPH_JSON."
    confirm 'Rebuild it now?' || { info 'Left the existing graph untouched.'; return 0; }
  else
    confirm 'Build the knowledge graph now?' || { info 'Nothing built.'; return 0; }
  fi
  if build_graph "$GRAPHIFY_PYTHON"; then
    info "Done. See $OUT_DIR/graph.json and $OUT_DIR/GRAPH_REPORT.md."
    return 0
  fi
  err 'Graph build failed. Ensure the repository root is readable and Graphify is up to date.'
  return 1
}

run_selection() {
  local selection="$1" graph_mode="$2" failed=0 status
  if [[ "$selection" == '1' || "$selection" == '3' ]]; then
    echo
    echo '=== OpenSpec ==='
    if install_openspec; then
      echo 'OpenSpec step completed.'
    else
      status=$?
      printf 'OpenSpec step failed (exit %s).\n' "$status" >&2
      failed=1
    fi
  fi

  if [[ "$selection" == '2' || "$selection" == '3' ]]; then
    echo
    echo '=== Graphify ==='
    if install_graphify_cli; then
      if maybe_build_graph "$graph_mode"; then
        echo 'Graphify step completed.'
      else
        status=$?
        printf 'Graphify step failed (exit %s).\n' "$status" >&2
        failed=1
      fi
    else
      status=$?
      printf 'Graphify step failed (exit %s).\n' "$status" >&2
      failed=1
    fi
  fi

  if (( failed )); then
    echo >&2
    echo 'One or more selected steps failed. The other selected step was still attempted; see the specific error above.' >&2
    return 1
  fi
  echo
  echo 'All selected steps completed successfully.'
}

main() {
  local selection='' graph_mode='prompt' explicit_selection=false argument
  while [[ "$#" -gt 0 ]]; do
    argument="$1"
    shift
    case "$argument" in
      1|openspec|OpenSpec|2|graphify|Graphify|3|all|All)
        if [[ "$explicit_selection" == true ]]; then
          err 'Choose exactly one tool selection.'
          return 2
        fi
        case "$argument" in
          1|openspec|OpenSpec) selection=1 ;;
          2|graphify|Graphify) selection=2 ;;
          3|all|All) selection=3 ;;
        esac
        explicit_selection=true
        ;;
      --build-graph) graph_mode=build ;;
      --no-build-graph) graph_mode=skip ;;
      *) err "Unknown argument '$argument'. Usage: $0 [1|2|3|openspec|graphify|all] [--build-graph|--no-build-graph]"; return 2 ;;
    esac
  done

  if [[ "$explicit_selection" == true && "$graph_mode" == 'prompt' ]]; then
    graph_mode=skip
  fi
  cd "$PROJECT_ROOT"
  if [[ "$explicit_selection" == false ]]; then
    echo 'What do you want to install?'
    echo '  1) OpenSpec CLI'
    echo '  2) Graphify CLI (checks for Python 3.10+)'
    echo '  3) All'
    if ! read -r -p 'Choose 1, 2, or 3: ' selection; then
      err 'No selection received.'
      return 2
    fi
    case "$selection" in
      1) selection=1 ;;
      2) selection=2 ;;
      3) selection=3 ;;
      *) err "Invalid choice '$selection'. Choose 1, 2, or 3."; return 2 ;;
    esac
  fi
  if [[ "$selection" == '1' && "$graph_mode" == 'build' ]]; then
    err '--build-graph requires the Graphify or All selection.'
    return 2
  fi
  run_selection "$selection" "$graph_mode"
}

main "$@"
