#!/bin/bash
# Send a one-line subject and plain-text message to the server owner.
set -euo pipefail
cd "$(dirname "$0")"

get() {
  if [[ -n ${!1:-} ]]; then
    printf '%s\n' "${!1}"
  else
    sed -n "s/^${1}=//p" .env | tail -n 1 | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//'
  fi
}

json_string() {
  local value=$1
  if [[ $value == *[[:cntrl:]]* ]]; then
    echo 'alert: message fields must be single lines without control characters' >&2
    return 1
  fi
  value=${value//\\/\\\\}
  value=${value//\"/\\\"}
  printf '"%s"' "$value"
}

key=$(get RESEND_API_KEY)
from=$(get EMAIL_FROM)
to=$(get ALERT_TO)
if [[ ! $key =~ ^re_[a-zA-Z0-9_-]+$ || -z $from || -z $to ]]; then
  echo 'alert: set RESEND_API_KEY, EMAIL_FROM and ALERT_TO in the environment or .env' >&2
  exit 1
fi
from=$(json_string "$from")
to=$(json_string "$to")
subject=$(json_string "${1:?alert subject required}")
message=$(json_string "${2:?alert message required}")
payload=$(printf '{"from":%s,"to":[%s],"subject":%s,"text":%s}' "$from" "$to" "$subject" "$message")

printf 'Authorization: Bearer %s\n' "$key" |
  curl --fail --silent --show-error --max-time 30 --output /dev/null \
    --header @- --header 'Content-Type: application/json' \
    --data-binary "$payload" https://api.resend.com/emails
