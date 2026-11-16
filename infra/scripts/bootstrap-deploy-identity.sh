#!/usr/bin/env bash
# One-time setup for the Azure DevOps service connection, run by someone who
# can assign roles (Owner or User Access Administrator) on both resource
# groups. Creates a user-assigned managed identity for the pipeline; Azure
# DevOps signs in as it through workload identity federation, so there is no
# client secret anywhere.
#
#   1. ./bootstrap-deploy-identity.sh identity
#        creates the identity and its roles, prints what the service connection
#        form asks for.
#   2. In Azure DevOps: Project settings → Service connections → New →
#      Azure Resource Manager → Identity type "Managed identity" (workload
#      identity federation, manual). Name it chem-repco-sc-aas and fill in
#      the values from step 1. Copy the Issuer and Subject identifier it shows.
#   3. ./bootstrap-deploy-identity.sh federate '<issuer>' '<subject>'
#   4. Verify and save the service connection.
set -euo pipefail

SUBSCRIPTION="${SUBSCRIPTION:-CHEM-REPCO-SOFA}"
APP_RG="${APP_RG:-CHEM-REPCO-AAS}"
NETWORK_RG="${NETWORK_RG:-CHEM-REPCO-NETWORK}"
IDENTITY="${IDENTITY:-id-softsensor-deploy}"

az account set --subscription "$SUBSCRIPTION"
sub_id=$(az account show --query id -o tsv)
app_scope="/subscriptions/$sub_id/resourceGroups/$APP_RG"
net_scope="/subscriptions/$sub_id/resourceGroups/$NETWORK_RG"

# Roles the template itself hands out. The pipeline may assign these and
# nothing else (RBAC Administrator with a condition).
ACR_PULL=7f951dda-4ed3-4680-a7ca-43fe172d538d
KV_SECRETS_USER=4633458b-17de-408a-b874-0445c86b69e6
BLOB_DATA_OWNER=b7e6dc6d-f1e8-4753-8033-0f276bb0955b
CONTRIBUTOR=b24988ac-6180-42a0-ab88-20f7382dd24c
ALLOWED="$ACR_PULL, $KV_SECRETS_USER, $BLOB_DATA_OWNER, $CONTRIBUTOR"

assign() { # principal role scope [condition]
  local args=(--assignee-object-id "$1" --assignee-principal-type ServicePrincipal
              --role "$2" --scope "$3" -o none)
  if [[ -n "${4:-}" ]]; then args+=(--condition "$4" --condition-version 2.0); fi
  az role assignment create "${args[@]}"
  echo "  $2 on ${3##*/}"
}

case "${1:-}" in
  identity)
    az identity create -g "$APP_RG" -n "$IDENTITY" -o none
    principal=$(az identity show -g "$APP_RG" -n "$IDENTITY" --query principalId -o tsv)
    echo "Waiting for the identity to replicate..."
    sleep 30

    condition="((!(ActionMatches{'Microsoft.Authorization/roleAssignments/write'})) OR (@Request[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {$ALLOWED})) AND ((!(ActionMatches{'Microsoft.Authorization/roleAssignments/delete'})) OR (@Resource[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {$ALLOWED}))"

    assign "$principal" Contributor "$app_scope"
    assign "$principal" "Role Based Access Control Administrator" "$app_scope" "$condition"
    # At resource-group scope so it applies once the template creates the registry.
    assign "$principal" AcrPush "$app_scope"
    # Subnets on VNET-REPCO, private DNS zones, joining private endpoints to the subnet.
    assign "$principal" "Network Contributor" "$net_scope"

    echo
    echo "Service connection values:"
    echo "  Subscription ID:   $sub_id"
    echo "  Subscription name: $(az account show --query name -o tsv)"
    echo "  Client ID:         $(az identity show -g "$APP_RG" -n "$IDENTITY" --query clientId -o tsv)"
    echo "  Tenant ID:         $(az account show --query tenantId -o tsv)"
    echo "  Scope:             resource group $APP_RG"
    ;;
  federate)
    issuer="${2:?issuer from the service connection form}"
    subject="${3:?subject identifier from the service connection form}"
    az identity federated-credential create -g "$APP_RG" --identity-name "$IDENTITY" \
      -n azure-devops-chem-repco-sc-aas --issuer "$issuer" --subject "$subject" \
      --audiences api://AzureADTokenExchange -o none
    echo "Federated credential added. Verify the service connection in Azure DevOps."
    ;;
  *)
    sed -n '2,20p' "$0"
    exit 1
    ;;
esac
