#!/usr/bin/env bash
# Starts one execution of the ops Container Apps job (inside the VNet) and
# waits for it. Used for `prisma migrate deploy` and for smoke checks, since
# Postgres and the apps have no public endpoint.
#
# Usage: run-ops-job.sh <resource-group> <job-name> <image> [command...]
#   With no command, runs `prisma migrate deploy`.
#
# Started through ARM with the whole execution template, not with
# `az containerapp job start --image`: that replaces the template container,
# so its command is lost and the image's own CMD (the backend server) runs
# instead. The CLI's --command/--args also reject values starting with "-"
# (sh -c, node -e).
set -euo pipefail

rg="$1"; job="$2"; image="$3"; shift 3

if [[ $# -eq 0 ]]; then
  set -- sh -c 'cd /repo/packages/prisma && ./node_modules/.bin/prisma migrate deploy'
fi

# NUL-separated through stdin: jq would read "-e" or "-c" as its own flags.
body=$(printf '%s\0' "$@" | jq -Rs --arg image "$image" '{
  containers: [{
    name: "ops",
    image: $image,
    command: split("\u0000")[:-1],
    env: [{ name: "DATABASE_URL", secretRef: "database-url" }],
    resources: { cpu: 0.5, memory: "1Gi" }
  }]
}')

job_id=$(az containerapp job show -g "$rg" -n "$job" --query id -o tsv)
execution=$(az rest --method post \
  --url "https://management.azure.com${job_id}/start?api-version=2025-01-01" \
  --body "$body" --query name -o tsv)
echo "Started $execution"

deadline=$((SECONDS + 1500))
while (( SECONDS < deadline )); do
  status=$(az containerapp job execution show -g "$rg" -n "$job" \
    --job-execution-name "$execution" --query properties.status -o tsv)
  echo "  $status"
  case "$status" in
    Succeeded) exit 0 ;;
    Failed|Stopped|Degraded)
      echo "##vso[task.logissue type=error]$execution ended $status. Logs: Log Analytics, ContainerAppConsoleLogs_CL | where ContainerJobName_s == '$job'"
      exit 1 ;;
  esac
  sleep 15
done
echo "##vso[task.logissue type=error]$execution did not finish in 25 minutes"
exit 1
