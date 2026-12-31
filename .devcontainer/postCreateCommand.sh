#!/usr/bin/env bash
# ============================================================================
# AxioDB — Codespace / Dev Container bootstrap
#
# Uses Node.js 24 and Go provided by devcontainer.json features, configures
# git defaults, installs/builds AxioDB core (TS), and installs AI CLI tools.
# CLI (cli/), Docs (Document/), and Electron (electron/) are built on demand.
# ============================================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

log()  { printf "${GREEN}[postCreate]${NC} %s\n" "$*"; }
warn() { printf "${YELLOW}[postCreate][warn]${NC} %s\n" "$*"; }

# sudo is a no-op when running as root (remoteUser is root)
if ! command -v sudo >/dev/null 2>&1; then
  sudo() { "$@"; }
fi

# ---------------------------------------------------------------------------
# 1. System packages
# ---------------------------------------------------------------------------
log "Installing minimal system packages"
sudo apt-get update -y
sudo apt-get install -y --no-install-recommends \
  ca-certificates curl wget git jq unzip

# ---------------------------------------------------------------------------
# 2. Verify toolchains from devcontainer.json features
# ---------------------------------------------------------------------------
log "Using Node $(node -v) + npm $(npm -v)"
log "Using Go $(go version | awk '{print $3}')"

# ---------------------------------------------------------------------------
# 3. Git defaults
# ---------------------------------------------------------------------------
git config --global core.autocrlf input
git config --global init.defaultBranch main

# ---------------------------------------------------------------------------
# 4. AxioDB core (TypeScript engine)
# ---------------------------------------------------------------------------
log "Installing and building AxioDB core"
cd "$REPO_ROOT"
npm ci
npm run build

# ---------------------------------------------------------------------------
# 5. AI CLI tools (soft-fail so one outage doesn't break container creation)
# ---------------------------------------------------------------------------
log "Installing AI CLI tools (npm: codex, cline, github copilot)"
npm install -g @openai/codex cline @github/copilot \
  || warn "One or more npm AI CLIs failed — run: npm install -g @openai/codex cline @github/copilot"

log "Installing Antigravity CLI (agy)"
curl -fsSL https://antigravity.google/cli/install.sh | bash \
  || warn "agy install failed — run manually"

log "Installing Kiro CLI (kiro-cli)"
curl -fsSL https://cli.kiro.dev/install | bash \
  || warn "kiro-cli install failed — run manually"

log "Installing OpenCode CLI (opencode)"
curl -fsSL https://opencode.ai/v2/install | bash \
  || warn "opencode install failed — run manually"

# ---------------------------------------------------------------------------
# Done
# ---------------------------------------------------------------------------
log "AxioDB workspace is ready!"
log "  Server : node -e \"const {AxioDB}=require('./lib/config/DB.js'); new AxioDB({HTTP:true})\""
log "           -> HTTP API on port 27018, TCP on port 27019"
log "  Docs   : cd Document && npm install && npm run dev  -> port 5173 (on demand)"
log "  GUI    : cd electron && npm install                 (on demand)"
log "  CLI    : cd cli && go build -o /usr/local/bin/axiodb . (on demand)"
log "  AI     : agy | codex | kiro-cli | opencode | cline | copilot"
