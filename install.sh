#!/usr/bin/env bash
# dstash-panel installer
# Usage: bash -c "$(curl -fsSL https://raw.githubusercontent.com/StraySignal/dstash-panel/develop/install.sh)"
set -euo pipefail

# ── Config ────────────────────────────────────────────────────────────────────

REPO_URL="https://github.com/StraySignal/dstash-panel.git"
BRANCH="develop"
INSTALL_DIR="/opt/dstash-panel"
SERVICE_NAME="dstash-panel"
PUBLIC_PORT=5173
ADMIN_PORT=5174
UPDATE_CMD="/usr/local/bin/dstash-update"
CERT_DIR="/etc/ssl/dstash-panel"
NGINX_CONF="/etc/nginx/sites-available/dstash-panel"

# ── Colours ───────────────────────────────────────────────────────────────────

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
BLUE='\033[0;34m'; BOLD='\033[1m'; DIM='\033[2m'; NC='\033[0m'

msg_info() { echo -e "  ${BLUE}▸${NC} $1"; }
msg_ok()   { echo -e "  ${GREEN}✔${NC} $1"; }
msg_warn() { echo -e "  ${YELLOW}!${NC} $1"; }
msg_err()  { echo -e "  ${RED}✘${NC} $1" >&2; }
msg_step() { echo -e "\n${BOLD}$1${NC}"; }

# ── Guards ────────────────────────────────────────────────────────────────────

check_root() {
  if [[ $EUID -ne 0 ]]; then
    msg_err "This script must be run as root."
    exit 1
  fi
}

check_debian() {
  if ! command -v apt-get &>/dev/null; then
    msg_err "This installer requires a Debian/Ubuntu-based system."
    exit 1
  fi
}

# ── Dependencies ──────────────────────────────────────────────────────────────

install_deps() {
  msg_step "Installing system dependencies"

  msg_info "Updating apt..."
  apt-get update -qq

  msg_info "Installing git, curl, openssl, nginx, ca-certificates..."
  apt-get install -y -qq git curl openssl nginx ca-certificates

  # Node.js 20 LTS via NodeSource
  local node_version=0
  command -v node &>/dev/null && node_version=$(node -v | cut -d. -f1 | tr -d 'v')
  if [[ "$node_version" -lt 18 ]]; then
    msg_info "Installing Node.js 20 LTS..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null
    apt-get install -y -qq nodejs
  fi

  msg_ok "Node $(node -v) / npm $(npm -v)"
}

# ── TLS + nginx ───────────────────────────────────────────────────────────────

install_nginx() {
  msg_step "Configuring HTTPS (nginx + self-signed certificate)"

  local ip
  ip=$(hostname -I | awk '{print $1}')

  if [[ -f "${CERT_DIR}/cert.pem" ]]; then
    msg_warn "Certificate already exists — skipping TLS generation."
  else
    msg_info "Generating self-signed certificate for ${ip}..."
    mkdir -p "$CERT_DIR"
    openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
      -keyout "${CERT_DIR}/key.pem" \
      -out    "${CERT_DIR}/cert.pem" \
      -subj   "/CN=${ip}" \
      -addext "subjectAltName=IP:${ip}" \
      2>/dev/null
    chmod 600 "${CERT_DIR}/key.pem"
    msg_ok "Certificate generated (valid 10 years)"
  fi

  msg_info "Writing nginx config..."
  cat > "$NGINX_CONF" <<EOF
server {
    listen 80;
    server_name _;
    return 301 https://\$host\$request_uri;
}

server {
    listen 443 ssl;
    server_name _;

    ssl_certificate     ${CERT_DIR}/cert.pem;
    ssl_certificate_key ${CERT_DIR}/key.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    location / {
        proxy_pass http://localhost:${PUBLIC_PORT};
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
EOF

  ln -sf "$NGINX_CONF" /etc/nginx/sites-enabled/dstash-panel
  rm -f /etc/nginx/sites-enabled/default

  nginx -t -q
  systemctl enable nginx -q
  systemctl restart nginx

  msg_ok "nginx configured — serving HTTPS on port 443"
}

# ── Clone ─────────────────────────────────────────────────────────────────────

clone_repo() {
  msg_step "Cloning repository"

  if [[ -d "$INSTALL_DIR/.git" ]]; then
    msg_warn "Repo already exists at $INSTALL_DIR"
    msg_warn "Run 'dstash-update' to pull the latest version."
    return
  fi

  msg_info "Cloning $REPO_URL ($BRANCH)..."
  git clone --branch "$BRANCH" --depth 1 "$REPO_URL" "$INSTALL_DIR" -q
  msg_ok "Cloned to $INSTALL_DIR"
}

# ── Configuration ─────────────────────────────────────────────────────────────

configure() {
  msg_step "Configuration"

  if [[ -f "$INSTALL_DIR/.env" ]]; then
    msg_warn ".env already exists — skipping. Edit $INSTALL_DIR/.env to change settings."
    return
  fi

  local ip
  ip=$(hostname -I | awk '{print $1}')

  echo ""
  echo -e "  ${DIM}Register your OAuth apps before continuing.${NC}"
  echo -e "  ${DIM}Use these exact redirect URLs (HTTPS, no port number):${NC}"
  echo ""
  echo -e "  ${DIM}• DiapStash — https://account.diapstash.com › API Access tab${NC}"
  echo -e "  ${DIM}  App type:    Javascript Web App${NC}"
  echo -e "  ${DIM}  Redirect:    https://${ip}/${NC}"
  echo -e "  ${DIM}  Origin:      https://${ip}${NC}"
  echo -e "  ${DIM}  Scopes:      cloud-sync.history, cloud-sync.types, offline_access${NC}"
  echo ""
  echo -e "  ${DIM}• Chaster (optional) — https://chaster.app/developers${NC}"
  echo -e "  ${DIM}  Redirect:    https://${ip}/${NC}"
  echo -e "  ${DIM}  Scopes:      locks, profile${NC}"
  echo ""

  local ds_id=""
  while [[ -z "$ds_id" ]]; do
    read -rp "  DiapStash client ID: " ds_id
  done

  local chaster_id=""
  read -rp "  Chaster client ID (leave blank to skip): " chaster_id

  {
    echo "VITE_DS_CLIENT_ID=${ds_id}"
    [[ -n "$chaster_id" ]] && echo "VITE_CHASTER_CLIENT_ID=${chaster_id}"
  } > "$INSTALL_DIR/.env"

  msg_ok "Configuration saved to $INSTALL_DIR/.env"
}

# ── Build ─────────────────────────────────────────────────────────────────────

build_app() {
  msg_step "Building application"
  cd "$INSTALL_DIR"

  msg_info "Installing npm packages..."
  npm ci --silent

  msg_info "Building..."
  npm run build

  msg_ok "Build complete"
}

# ── Systemd service ───────────────────────────────────────────────────────────

install_service() {
  msg_step "Installing systemd service"

  cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=dstash panel
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
ExecStart=/usr/bin/node ${INSTALL_DIR}/server.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production
Environment=PUBLIC_PORT=${PUBLIC_PORT}
Environment=ADMIN_PORT=${ADMIN_PORT}

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable "$SERVICE_NAME" -q
  systemctl restart "$SERVICE_NAME"

  msg_ok "Service enabled and started (${SERVICE_NAME})"
}

# ── MOTD ──────────────────────────────────────────────────────────────────────

install_motd() {
  msg_step "Installing login status banner"

  local ip
  ip=$(hostname -I | awk '{print $1}')

  cat > /etc/update-motd.d/99-dstash-panel <<MOTD
#!/usr/bin/env bash
SVC="dstash-panel"
STATUS=\$(systemctl is-active "\$SVC" 2>/dev/null || echo "unknown")
case "\$STATUS" in
  active)   ICON="●"; CLR="\033[0;32m" ;;
  inactive) ICON="○"; CLR="\033[0;33m" ;;
  *)        ICON="✘"; CLR="\033[0;31m" ;;
esac
echo -e "  \${CLR}\${ICON}\033[0m  dstash-panel  \${STATUS}  │  https://${ip}  │  admin :${ADMIN_PORT}"
MOTD

  chmod +x /etc/update-motd.d/99-dstash-panel
  msg_ok "Banner installed (/etc/update-motd.d/99-dstash-panel)"
}

# ── Update command ────────────────────────────────────────────────────────────

install_update_cmd() {
  msg_step "Installing update command"

  cat > "$UPDATE_CMD" <<EOF
#!/usr/bin/env bash
set -euo pipefail

INSTALL_DIR="${INSTALL_DIR}"
SERVICE_NAME="${SERVICE_NAME}"
BRANCH="${BRANCH}"

echo "Stopping \${SERVICE_NAME}..."
systemctl stop "\${SERVICE_NAME}"

echo "Pulling latest (\${BRANCH})..."
cd "\${INSTALL_DIR}"

# .env is gitignored but back it up just in case
[[ -f .env ]] && cp .env /tmp/dstash-panel.env.bak

git fetch --depth 1 origin "\${BRANCH}" -q
git reset --hard "origin/\${BRANCH}" -q

# Restore .env if git somehow removed it
[[ ! -f .env && -f /tmp/dstash-panel.env.bak ]] && cp /tmp/dstash-panel.env.bak .env

echo "Installing packages..."
npm ci --silent

echo "Building..."
npm run build

echo "Starting \${SERVICE_NAME}..."
systemctl start "\${SERVICE_NAME}"

echo ""
systemctl status "\${SERVICE_NAME}" --no-pager -l
EOF

  chmod +x "$UPDATE_CMD"
  msg_ok "Update command installed at $UPDATE_CMD"
}

# ── Main ──────────────────────────────────────────────────────────────────────

main() {
  echo ""
  echo -e "${BOLD}  dstash-panel installer${NC}"
  echo -e "${DIM}  ─────────────────────────────────────────${NC}"

  check_root
  check_debian
  install_deps
  install_nginx
  clone_repo
  configure
  build_app
  install_service
  install_motd
  install_update_cmd

  local ip
  ip=$(hostname -I | awk '{print $1}')

  echo ""
  echo -e "${GREEN}${BOLD}  Installation complete!${NC}"
  echo -e "${DIM}  ─────────────────────────────────────────${NC}"
  echo ""
  echo -e "  Public panel  →  ${BOLD}https://${ip}/${NC}"
  echo -e "  Admin panel   →  http://${ip}:${ADMIN_PORT}  ${YELLOW}(keep this local)${NC}"
  echo ""
  echo -e "  ${YELLOW}Note:${NC} Your browser will warn about the self-signed certificate."
  echo -e "  Click ${DIM}Advanced → Proceed${NC} to continue — this is expected."
  echo ""
  echo -e "  ${DIM}dstash-update               pull and rebuild from ${BRANCH}${NC}"
  echo -e "  ${DIM}journalctl -u ${SERVICE_NAME} -f   live logs${NC}"
  echo ""
}

main "$@"
