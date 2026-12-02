// AZURE-HOST-001. Key Vault for every application secret. RBAC mode, private
// endpoint only.
//
// Secrets are written through ARM (the control plane), so the pipeline can
// set them without reaching the vault's private data plane. Values come from
// secret variables in the Azure DevOps variable group and are never output.

param location string
param keyVaultName string
param tenantId string = subscription().tenantId
param privateEndpointSubnetId string
param vaultZoneId string

@description('Application secrets by Key Vault secret name. Empty values are skipped, so a secret managed elsewhere is not overwritten.')
@secure()
param secrets object

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  properties: {
    tenantId: tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 30
    enablePurgeProtection: true
    publicNetworkAccess: 'Disabled'
    networkAcls: {
      bypass: 'None'
      defaultAction: 'Deny'
    }
  }
}

module pe 'private-endpoint.bicep' = {
  name: 'pe-${keyVaultName}'
  params: {
    name: 'pe-${keyVaultName}'
    location: location
    subnetId: privateEndpointSubnetId
    targetId: vault.id
    groupId: 'vault'
    privateDnsZoneId: vaultZoneId
  }
}

resource appSecrets 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = [for s in items(secrets): if (!empty(s.value)) {
  parent: vault
  name: s.key
  properties: { value: s.value }
}]

output name string = vault.name
output uri string = vault.properties.vaultUri
