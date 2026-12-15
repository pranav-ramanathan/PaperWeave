# syntax=docker/dockerfile:1
# One image for the web app, the sync server, the build worker and the migrations; compose.yaml
# picks the command for each. Built from the repository's root (deploy.sh does this):
#   docker buildx build -f infra/prod/Dockerfile \
#     --secret id=actions_key,env=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY -t paperweave-app .
# linux/amd64 and linux/arm64 both build from it on either kind of machine, with no emulator:
# everything runs on the building machine's processor (BUILDPLATFORM). `next build` makes
# JavaScript, and the install for the image asks pnpm for the target's binaries. pnpm runs no
# install scripts of dependencies (pnpm 10's default), so nothing needs the target to run.
# The install is a full one, not --prod: the services run their TypeScript through the
# workspace's links, which a pruned or copied install breaks.
ARG NODE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM --platform=$BUILDPLATFORM $NODE AS source
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /opt/paperweave
COPY . .

FROM source AS web
RUN --mount=type=cache,id=pnpm,target=/pnpm-store,sharing=locked \
    pnpm install --frozen-lockfile --store-dir /pnpm-store
# The only two settings read when the web app is built (docs/settings.md). The key must be the
# same for every build, or buttons on pages already open stop working after a deploy. It ends up
# inside the image, so the image is as secret as the key: build it on the server, or keep it in a
# private registry.
ARG NEXT_PUBLIC_PDF_EDIT=
RUN --mount=type=secret,id=actions_key,env=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \
    pnpm --filter @paperweave/web build && rm -rf apps/web/.next/cache \
  && node infra/prod/precompress.mjs apps/web/.next/static

FROM source AS install
ARG TARGETARCH
RUN printf 'supportedArchitectures:\n  os: [linux]\n  libc: [glibc]\n  cpu: [%s]\n' \
      "$(case "$TARGETARCH" in amd64) echo x64;; *) echo "$TARGETARCH";; esac)" >> pnpm-workspace.yaml
RUN --mount=type=cache,id=pnpm,target=/pnpm-store,sharing=locked \
    pnpm install --frozen-lockfile --store-dir /pnpm-store \
  && sed -i "/^supportedArchitectures:/,\$d" pnpm-workspace.yaml

FROM $NODE
# The worker starts each build's container through the host's Docker: it needs the client only.
COPY --from=docker:27-cli@sha256:851f91d241214e7c6db86513b270d58776379aacc5eb9c4a87e5b47115e3065c /usr/local/bin/docker /usr/local/bin/docker
COPY --from=install /opt/paperweave /opt/paperweave
COPY --from=web --chown=node:node /opt/paperweave/apps/web/.next /opt/paperweave/apps/web/.next
WORKDIR /opt/paperweave
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
