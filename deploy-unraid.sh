#!/usr/bin/env bash
set -euo pipefail
umask 077
source_dir=/mnt/user/appdata/water-treatment-tools
archive=/mnt/user/appdata/water-treatment-tools.tar.gz
stamp=$(date +%Y%m%d-%H%M%S)-$$
backup_dir=/mnt/user/appdata/water-treatment-tools-backups/$stamp
for program in docker curl tar flock; do command -v "$program" >/dev/null; done
docker compose version >/dev/null
exec 9>/mnt/user/appdata/water-treatment-tools-deploy.lock
flock -n 9 || { echo 'A suite deployment is already running.' >&2; exit 1; }
mkdir -p "$source_dir" "$backup_dir"
if [ "${1:-}" != '--installed-source' ]; then test -s "$archive"; fi
if [ -f "$source_dir/data/live-ops-state.json" ]; then cp "$source_dir/data/live-ops-state.json" "$backup_dir/live-ops-state.json"; fi
if [ -d "$source_dir/data/plant-rounds" ]; then cp -a "$source_dir/data/plant-rounds" "$backup_dir/plant-rounds"; fi
if [ -d "$source_dir/data/work-orders" ]; then cp -a "$source_dir/data/work-orders" "$backup_dir/work-orders"; fi
if [ -d "$source_dir/data/chemical-ledger" ]; then cp -a "$source_dir/data/chemical-ledger" "$backup_dir/chemical-ledger"; fi
if [ -d "$source_dir/data/application-review" ]; then cp -a "$source_dir/data/application-review" "$backup_dir/application-review"; fi
if [ -d "$source_dir/data/application-review-access" ]; then cp -a "$source_dir/data/application-review-access" "$backup_dir/application-review-access"; fi
if [ -f "$source_dir/.env" ]; then cp "$source_dir/.env" "$backup_dir/.env"; fi
if [ -f "$source_dir/docker-compose.yml" ]; then
  cp "$source_dir/docker-compose.yml" "$backup_dir/docker-compose.yml"
  tar --exclude='./data' --exclude='./Videos' --exclude='./node_modules' --exclude='./.git' --exclude='./.env' --exclude='./.env.backup' -czf "$backup_dir/previous-source.tar.gz" -C "$source_dir" .
fi
previous_image=$(docker inspect water-treatment-tools --format '{{.Image}}' 2>/dev/null || true)
if [ -n "$previous_image" ]; then docker image tag "$previous_image" "water-treatment-tools:rollback-$stamp"; fi
if [ "${1:-}" != '--installed-source' ]; then tar -xzf "$archive" -C "$source_dir"; fi
# Remove retired Chemical Ledger scripts from overlaid packages. Saved ledger
# records and inventory snapshots remain in the persistent data directory.
# Retire Work Orders source files from older installs.
for retired_file in index.html app.js style.css schedule.js; do
  rm -f -- "$source_dir/apps/work-orders/$retired_file"
done
rmdir -- "$source_dir/apps/work-orders" 2>/dev/null || true
rm -f -- "$source_dir/work-orders-api.js"
# The suite archive overlays the previous release. Remove retired field guide assets.
for retired_file in chapters.json index.html lessons.pdf pages.json reader.css reader.js; do
  rm -f -- "$source_dir/apps/instrumentation/$retired_file"
done
rm -f -- "$source_dir/apps/chemical-ledger/inventory.js" "$source_dir/apps/chemical-ledger/inventory-ui.js"
# Packages overlay existing source. Retire the removed alternate landing app so
# it cannot be copied back into the next image from an older server checkout.
rm -f -- "$source_dir/apps/dashboard-new/index.html" "$source_dir/apps/dashboard-new/styles.css"
rmdir -- "$source_dir/apps/dashboard-new" 2>/dev/null || true
# Remove the retired experimental app from older overlaid source packages.
for retired_file in index.html styles.css script.js schedule-data.js check-browser.cjs import-workbook.ps1 README.md; do
  rm -f -- "$source_dir/apps/schedule-dashboard/$retired_file"
done
rmdir -- "$source_dir/apps/schedule-dashboard" 2>/dev/null || true
# Keep the host's ports, persistent volumes, networks, and environment settings.
if [ -f "$backup_dir/docker-compose.yml" ]; then cp "$backup_dir/docker-compose.yml" "$source_dir/docker-compose.yml"; fi
cd "$source_dir"
docker compose config --quiet
# Build first. A build failure leaves the healthy running container in place.
docker compose build water-treatment-tools
review_access_locked() {
  local response
  for review_path in /application-review/ /apps/application-review/index.html; do
    response=$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:6767$review_path")
    [ "$response" = 303 ] || return 1
  done
  for review_origin in http://127.0.0.1:6767 http://127.0.0.1:6768; do
    response=$(curl --silent --output /dev/null --write-out '%{http_code}' "$review_origin/api/application-review/sets")
    case "$response" in 401|503) ;; *) return 1 ;; esac
  done
}
healthy() {
  for attempt in $(seq 1 30); do
    if [ "$(docker inspect water-treatment-tools --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' 2>/dev/null)" = healthy ] \
      && curl --fail --silent http://127.0.0.1:6767/api/live-ops/state >/dev/null; then
      if [ "${1:-release}" = basic ] || {
        curl --fail --silent http://127.0.0.1:6767/ | grep -q 'operations-home.css' \
          && curl --fail --silent http://127.0.0.1:6767/apps/dashboard/operations-home.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/apps/dashboard/dashboard.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/shared/operations/navigation.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/api/chemical-ledger >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/tank-inspections/ | grep -q 'Download ZIP' \
          && curl --fail --silent http://127.0.0.1:6767/api/tank-inspections >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-flow/ | grep -q 'operations.js' \
          && curl --fail --silent http://127.0.0.1:6767/plant-flow/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-flow/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/assets/qrcodes/equipment-status-edit.svg >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/video-tutorials/ | grep -q 'operations.js' \
          && curl --fail --silent http://127.0.0.1:6767/video-tutorials/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/video-tutorials/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/dose-predictor/ | grep -q 'operations-ui.js' \
          && curl --fail --silent http://127.0.0.1:6767/dose-predictor/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/dose-predictor/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/dose-predictor/operations-ui.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/sodium-hypochlorite-calculator/ | grep -q 'calculation.js' \
          && curl --fail --silent http://127.0.0.1:6767/sodium-hypochlorite-calculator/calculation.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/sodium-hypochlorite-calculator/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/sodium-hypochlorite-calculator/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/robojar-analyzer/ | grep -q 'operations-ui.js' \
          && curl --fail --silent http://127.0.0.1:6767/robojar-analyzer/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/robojar-analyzer/operations-ui.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/robojar-analyzer/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/water-data-explorer/ | grep -q 'operations-ui.js' \
          && curl --fail --silent http://127.0.0.1:6767/water-data-explorer/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/water-data-explorer/operations-ui.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/water-data-explorer/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/shared/operations/study.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/regulation-100-study/ | grep -q 'operations-ui.js' \
          && curl --fail --silent http://127.0.0.1:6767/regulation-100-study/lessons.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/regulation-100-study/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/regulation-100-study/operations-ui.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/regulation-100-study/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/water-treatment-flashcards/ | grep -q 'operations-ui.js' \
          && curl --fail --silent http://127.0.0.1:6767/water-treatment-flashcards/operations.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/water-treatment-flashcards/operations-ui.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/water-treatment-flashcards/operations.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/ | grep -q 'startForm' \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/rounds.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/rounds.css >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/report.html >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/report.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/history.html >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/history.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/manage.html >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/manage.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/users.html >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/users.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/user-select.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/plant-rounds/drawdown.js >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/api/plant-rounds/users >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/api/plant-rounds/template >/dev/null \
          && curl --fail --silent http://127.0.0.1:6767/api/plant-rounds/2000-01-01/report.pdf >/dev/null \
          && review_access_locked;
      }; then return 0; fi
    fi
    sleep 2
  done
  return 1
}
if docker compose up -d --no-build water-treatment-tools && healthy; then
  printf 'Suite healthy. Backup and rollback image: %s\n' "$backup_dir"
  printf '%s\n' "$stamp" > "$source_dir/.last-deployment"
  docker compose ps water-treatment-tools
  exit 0
fi
printf 'Deployment failed; restoring previous image. Backup: %s\n' "$backup_dir" >&2
if [ -n "$previous_image" ]; then
  docker image tag "$previous_image" water-treatment-tools:latest
  docker compose up -d --no-build --force-recreate water-treatment-tools
  healthy basic || echo 'Rollback did not become healthy; inspect the container.' >&2
fi
exit 1
