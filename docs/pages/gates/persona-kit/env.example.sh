# The persona-run instance's environment. Copy to $RUN_DIR/env.sh (outside the repo) and fill in
# the secrets from your apps/web/.env.local. start-instance.sh sets SLOT_WEB, SLOT_SYNC and DB.
export DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/${DB}
export BETTER_AUTH_SECRET=<from apps/web/.env.local>
export BETTER_AUTH_URL=http://localhost:${SLOT_WEB}
export SYNC_URL=ws://localhost:${SLOT_SYNC}
export SYNC_PORT=${SLOT_SYNC}
export SMTP_URL=smtp://localhost:1025
export S3_ENDPOINT=http://localhost:8333
export S3_BUCKET=paperweave
export S3_ACCESS_KEY=<from apps/web/.env.local>
export S3_SECRET_KEY=<from apps/web/.env.local>
export TRUSTED_IP_HEADER=x-forwarded-for
export GRAMMAR_URL=http://127.0.0.1:8010
# The TeX image the build workers use. The G1 runs used pw-probe165-tex; CI builds its own.
export PAPERWEAVE_TEX_IMAGE=pw-probe165-tex
# Six testers sign in and invite each other: raise the per-hour limits.
export SIGN_IN_EMAILS_PER_HOUR=1000 INVITATIONS_PER_HOUR=200
export PAGES=1
# The Assistant is off in persona runs unless the gate tests it.
unset MODEL_PROVIDER ANTHROPIC_API_KEY ANTHROPIC_BASE_URL SPIKE VERSIONS UI_DEFAULT
