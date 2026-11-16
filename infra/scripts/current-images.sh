#!/usr/bin/env bash
# Exports CLIENT_IMAGE, BACKEND_IMAGE, PYTHON_IMAGE, SERVING_IMAGE and
# TRAINER_IMAGE as Azure DevOps variables, set to what is running now, so an
# infrastructure deploy never changes which images run. Releases change
# images in the Deploy stage only, after migrations.
#
# An app that does not exist yet (first deploy) gets the newest image of its
# repository in ACR (ACR_NAME), or a public placeholder when there is none.
# containerapp.bicep targets port 80 for that placeholder; the release
# (deploy.yml) puts each app back on its own port when it switches images.
#
# Usage: current-images.sh <resource-group> [name-suffix] [name-prefix]
#   name-suffix: empty for names without one (app-softsensor-client).
set -euo pipefail

rg="$1"
suffix="${2:-}"
suffix="${suffix:+-$suffix}"
prefix="${3:-softsensor}"

placeholder_app='mcr.microsoft.com/k8se/quickstart:latest'
placeholder_job='mcr.microsoft.com/k8se/quickstart-jobs:latest'

newest_in_registry() {
  [[ -n "${ACR_NAME:-}" ]] || return 0
  local tag
  tag=$(az acr repository show-tags --name "$ACR_NAME" --repository "$1" \
    --orderby time_desc --top 1 -o tsv 2>/dev/null || true)
  [[ -n "$tag" ]] && echo "${ACR_NAME}.azurecr.io/$1:$tag"
  return 0
}

# $1: app (client), $2: ACR repository (soft-sensor-client)
app_image() {
  local image
  image=$(az containerapp show -g "$rg" -n "app-${prefix}-$1${suffix}" \
    --query 'properties.template.containers[0].image' -o tsv 2>/dev/null || true)
  [[ -n "$image" ]] || image=$(newest_in_registry "$2")
  echo "${image:-$placeholder_app}"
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

set_var CLIENT_IMAGE "$(app_image client soft-sensor-client)"
set_var BACKEND_IMAGE "$(app_image backend soft-sensor-backend)"
set_var PYTHON_IMAGE "$(app_image python soft-sensor-python)"
set_var SERVING_IMAGE "$(app_image serving soft-sensor-serving)"
set_var TRAINER_IMAGE "$(job_image)"
