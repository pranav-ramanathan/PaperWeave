#!/bin/sh
# Once, for a local setup made before compose.yaml gave the database and the store named volumes:
# move their data from the unnamed volumes of the running containers into the named ones, then
# start the services again with this compose.yaml. Nothing is deleted: the unnamed volumes stay
# until you remove them (docker volume rm <name>, printed below), once you have checked your papers.
#   infra/adopt-volumes.sh
# If the services were already started once with the new file (so they now hold empty named
# volumes), give the old volumes by name instead: the commands below list them.
#   docker volume ls -f dangling=true
#   infra/adopt-volumes.sh <old postgres volume> <old store volume>
# It stops the database and the store for as long as the copy takes, so stop the web app, the
# sync server and the worker first.
set -eu
cd "$(dirname "$0")"

# The unnamed volume mounted at a path in a service's current container, if it has one.
unnamed() {
  id=$(docker compose ps -aq "$1")
  [ -n "$id" ] || return 0
  docker inspect -f "{{ range .Mounts }}{{ if and (eq .Destination \"$2\") (eq .Type \"volume\") }}{{ .Name }}{{ end }}{{ end }}" "$id" |
    grep -E '^[0-9a-f]{64}$' || true
}
old_pg=${1:-$(unnamed postgres /var/lib/postgresql/data)}
old_s3=${2:-$(unnamed s3 /data)}
if [ -z "$old_pg" ] || [ -z "$old_s3" ]; then
  echo "adopt-volumes: no unnamed volume found (postgres: '${old_pg:-none}', s3: '${old_s3:-none}')." >&2
  echo "Nothing to move, or give the old volumes by name (see the top of this file)." >&2
  exit 1
fi
echo "database: $old_pg"
echo "store:    $old_s3"

docker compose stop postgres s3
# Containers on this compose.yaml: this makes the named volumes, empty, without starting anything.
docker compose create --force-recreate postgres s3
copy() { # service, old volume, path
  new=$(docker compose ps -aq "$1")
  image=$(docker inspect -f '{{ .Config.Image }}' "$new")
  docker run --rm -v "$2":/old:ro --volumes-from "$new" --entrypoint /bin/sh "$image" -c "
    if [ -n \"\$(find '$3' -type f | head -n 1)\" ]; then echo 'adopt-volumes: $1 already has data in its named volume; not copying' >&2; exit 1; fi
    cp -a /old/. '$3'/"
  echo "copied $1 ($2 -> named volume)"
}
copy postgres "$old_pg" /var/lib/postgresql/data
copy s3 "$old_s3" /data
docker compose up -d --wait postgres s3
echo "Done. Once your papers are all there, the old volumes can go: docker volume rm $old_pg $old_s3"
