// AZURE-HOST-001. One Linux container app on the shared plan: private
// endpoint in, VNet integration out, image pulled from ACR with the app's
// own managed identity, secrets as Key Vault references.

param name string
param location string
param planId string
param image string
param port int
param appSettings array
param integrationSubnetId string
param privateEndpointSubnetId string
param sitesZoneId string

@description('Registry the app pulls from (AcrPull for its identity).')
param registryName string
@description('Key Vault its references read from (Key Vault Secrets User).')
param keyVaultName string

@description('Optional user-assigned identity, attached alongside the system-assigned one.')
param userAssignedIdentityId string = ''

resource site 'Microsoft.Web/sites@2024-11-01' = {
  name: name
  location: location
  kind: 'app,linux,container'
  identity: empty(userAssignedIdentityId)
    ? { type: 'SystemAssigned' }
    : {
        type: 'SystemAssigned, UserAssigned'
        userAssignedIdentities: { '${userAssignedIdentityId}': {} }
      }
  properties: {
    serverFarmId: planId
    httpsOnly: true
    clientAffinityEnabled: false
    publicNetworkAccess: 'Disabled'
    virtualNetworkSubnetId: integrationSubnetId
    // Application traffic through the VNet: private endpoints, the on-prem
    // PI server, and egress via the hub firewall. Linux apps also need it to
    // resolve Key Vault references over a private endpoint. Image pulls stay
    // off the VNet, so ACR does not need a firewall rule.
    outboundVnetRouting: {
      applicationTraffic: true
      imagePullTraffic: false
      contentShareTraffic: false
      backupRestoreTraffic: false
    }
    keyVaultReferenceIdentity: 'SystemAssigned'
    siteConfig: {
      linuxFxVersion: 'DOCKER|${image}'
      acrUseManagedIdentityCreds: true
      alwaysOn: true
      http20Enabled: true
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      ftpsState: 'Disabled'
      appSettings: concat(
        [
          { name: 'WEBSITES_PORT', value: string(port) }
          { name: 'WEBSITES_ENABLE_APP_SERVICE_STORAGE', value: 'false' }
          { name: 'WEBSITES_CONTAINER_START_TIME_LIMIT', value: '600' }
        ],
        appSettings
      )
    }
  }
}

// No publishing credentials: deploys change the image through ARM.
resource ftp 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-11-01' = {
  parent: site
  name: 'ftp'
  properties: { allow: false }
}

resource scm 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-11-01' = {
  parent: site
  name: 'scm'
  properties: { allow: false }
}

module pe 'private-endpoint.bicep' = {
  name: 'pe-${name}'
  params: {
    name: 'pe-${name}'
    location: location
    subnetId: privateEndpointSubnetId
    targetId: site.id
    groupId: 'sites'
    privateDnsZoneId: sitesZoneId
  }
}

var acrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
var secretsUser = '4633458b-17de-408a-b874-0445c86b69e6'

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

resource pullRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, site.id, acrPull)
  properties: {
    principalId: site.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPull)
  }
}

resource secretsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, site.id, secretsUser)
  properties: {
    principalId: site.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsUser)
  }
}

output principalId string = site.identity.principalId
output id string = site.id
output url string = 'https://${site.properties.defaultHostName}'
