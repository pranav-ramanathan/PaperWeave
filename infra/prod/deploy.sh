#!/bin/sh
# Deploy, or update, PaperWeave on this server. Run it from the checkout, as a user in the docker
# group: git pull && infra/prod/deploy.sh
#   1. checks .env, 2. builds the TeX image if its Dockerfile changed, 3. builds the app image
#   (or pulls it, with --pull) and copies its built files out for Caddy, 4. dumps the database if there is one, 5. starts everything:
#   the migrations run first and the services wait for them, 6. waits until all are healthy.
set -eu
cd "$(dirname "$0")"
say() { printf '\n== %s\n' "$*"; }
die() { printf 'deploy: %s\n' "$*" >&2; exit 1; }
# A value from .env (the last one wins, as for Docker Compose), without its trailing comment.
get() { sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//'; }

[ -f .env ] || die "no .env here: cp app.env.example .env and fill it in (docs/deploy-server.md)"
for k in POSTGRES_PASSWORD S3_SECRET_KEY BETTER_AUTH_SECRET NEXT_SERVER_ACTIONS_ENCRYPTION_KEY; do
  v=$(get "$k")
  [ "${#v}" -ge 32 ] || die "$k in .env must be at least 32 characters (openssl rand -hex 32)"
done
for k in APP_DOMAIN SYNC_DOMAIN FILES_DOMAIN CADDY_TLS SMTP_URL EMAIL_FROM SIGNUP_ALLOW WORK_DIR; do
  [ -n "$(get "$k")" ] || die "$k is empty in .env"
done
case "$(get SMTP_URL)" in *re_xxxxxxxx*) die "SMTP_URL still holds the example key" ;; esac

# GitHub sync (the compose profile `github`): its one secret is the gitsync service's alone, in
# github.env, which only the user who deploys may read.
[ -z "$(get GITHUB_APP_CLIENT_SECRET)" ] ||
  die "GITHUB_APP_CLIENT_SECRET must not be in .env (every service reads it): move it to github.env"
case ",$(get COMPOSE_PROFILES)," in
  *,github,*)
    [ -f github.env ] || die "the profile github needs github.env: cp github.env.example github.env"
    mode=$(stat -c %a github.env 2>/dev/null || stat -f %Lp github.env)
    [ "$mode" = 600 ] || die "github.env is mode $mode; it must be 600 (chmod 600 github.env)"
    grep -q '^GITHUB_APP_CLIENT_SECRET=..*' github.env || die "GITHUB_APP_CLIENT_SECRET is empty in github.env"
    [ "$(get GITHUB_SYNC)" = 1 ] || die "the profile github is on but GITHUB_SYNC is not 1 in .env"
    [ -n "$(get GITHUB_APP_CLIENT_ID)" ] || die "GITHUB_APP_CLIENT_ID is empty in .env"
    ;;
esac

work=$(get WORK_DIR)
mkdir -p "$work" || die "cannot make $work (sudo mkdir -p $work && sudo chown $(id -un) $work)"

say "TeX image"
tex=$(get PAPERWEAVE_TEX_IMAGE); tex=${tex:-paperweave-tex}
want=$(cksum < ../tex/Dockerfile | cut -d ' ' -f 1)
have=$(docker image inspect -f '{{ index .Config.Labels "paperweave.tex" }}' "$tex" 2>/dev/null || true)
if [ "$want" = "$have" ]; then
  echo "$tex is up to date"
else
  # About 4 GB, and several minutes the first time.
  docker buildx build --load --label "paperweave.tex=$want" -t "$tex" ../tex
fi

say "App image"
app=$(get PAPERWEAVE_IMAGE); app=${app:-paperweave-app}
if [ "${1:-}" = --pull ]; then
  docker pull "$app"
else
  NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=$(get NEXT_SERVER_ACTIONS_ENCRYPTION_KEY) \
    docker buildx build --load -f Dockerfile -t "$app" \
    --secret id=actions_key,env=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \
    --build-arg "NEXT_PUBLIC_PDF_EDIT=$(get NEXT_PUBLIC_PDF_EDIT)" ../..
fi

# Caddy serves Next's built files from ./static (compose.yaml). The earlier builds' files stay
# there, for pages opened before this deploy that load a part of the app later.
say "Built files, for Caddy"
mkdir -p static/_next
docker run --rm --network none --user "$(id -u):$(id -g)" -v "$PWD/static/_next:/out" "$app" \
  cp -r apps/web/.next/static /out/

# Migrations only go forward: the way back from a bad one is this dump.
if [ -n "$(docker compose ps -q postgres 2>/dev/null)" ]; then
  say "Database dump before migrating"
  dir=$(get BACKUP_DIR); dir=${dir:-/var/backups/paperweave}
  mkdir -p "$dir"
  file="$dir/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).dump"
  docker compose exec -T postgres pg_dump -U paperweave -d paperweave --format custom --no-owner > "$file.part"
  mv "$file.part" "$file"
  echo "$file ($(wc -c < "$file") bytes)"
fi

say "Start"
docker compose up -d --wait --remove-orphans
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo
docker image prune -f || true
echo "Deployed. Check it end to end: $(pwd)/smoke.sh <your email address>"
