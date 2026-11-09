#!/usr/bin/env bash
# Starts one execution of the ops Container Apps job (inside the VNet) and
# waits for it. Used for `prisma migrate deploy` and for smoke checks, since
# Postgres and the apps have no public endpoint.
#
# Usage: run-ops-job.sh <resource-group> <job-name> <image> [command...]
#   With no command, the job template's own command runs (migrate deploy).
set -euo pipefail

rg="$1"; job="$2"; image="$3"; shift 3

args=(--resource-group "$rg" --name "$job" --image "$image" --container-name ops
      --cpu 0.5 --memory 1Gi --query name -o tsv)
if [[ $# -gt 0 ]]; then
  args+=(--command "$@")
fi

execution=$(az containerapp job start "${args[@]}")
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
