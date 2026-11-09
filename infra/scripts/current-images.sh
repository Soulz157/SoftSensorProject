#!/usr/bin/env bash
# Exports CLIENT_IMAGE, BACKEND_IMAGE, PYTHON_IMAGE, SERVING_IMAGE and
# TRAINER_IMAGE as Azure DevOps variables, set to what is running now, so an
# infrastructure deploy never changes which images run. Releases change
# images in the Deploy stage only, after migrations.
#
# A resource that does not exist yet (first deploy) gets a public placeholder.
#
# Usage: current-images.sh <resource-group> [name-suffix] [name-prefix]
#   name-suffix: empty for names without one (app-softsensor-client).
set -euo pipefail

rg="$1"
suffix="${2:-}"
suffix="${suffix:+-$suffix}"
prefix="${3:-softsensor}"

placeholder_web='mcr.microsoft.com/appsvc/staticsite:latest'
placeholder_job='mcr.microsoft.com/k8se/quickstart-jobs:latest'

web_image() {
  local fx
  fx=$(az webapp config show -g "$rg" -n "app-${prefix}-$1${suffix}" \
    --query linuxFxVersion -o tsv 2>/dev/null || true)
  if [[ "$fx" == DOCKER\|* ]]; then echo "${fx#DOCKER|}"; else echo "$placeholder_web"; fi
}

job_image() {
  local image
  image=$(az containerapp job show -g "$rg" -n "caj-${prefix}-trainer${suffix}" \
    --query 'properties.template.containers[0].image' -o tsv 2>/dev/null || true)
  echo "${image:-$placeholder_job}"
}

set_var() {
  echo "$1=$2"
  echo "##vso[task.setvariable variable=$1]$2"
}

set_var CLIENT_IMAGE "$(web_image client)"
set_var BACKEND_IMAGE "$(web_image backend)"
set_var PYTHON_IMAGE "$(web_image python)"
set_var SERVING_IMAGE "$(web_image serving)"
set_var TRAINER_IMAGE "$(job_image)"
