// AZURE-HOST-001. Subnets on the shared VNet and the private DNS zones the
// private endpoints register in. Deployed into the NETWORK resource group
// (CHEM-REPCO-NETWORK), which owns VNET-REPCO.
//
// Every subnet uses the existing route table, so egress keeps going through
// the SCG hub firewall like the rest of the VNet.

param vnetName string
param routeTableName string
param appServiceSubnetPrefix string
param privateEndpointSubnetPrefix string
param containerAppsSubnetPrefix string
param namePrefix string

@description('Create the private DNS zones and link them to the VNet. Set false when the hub already serves these zones for this VNet.')
param createPrivateDnsZones bool = true

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' existing = {
  name: vnetName
}

resource routeTable 'Microsoft.Network/routeTables@2024-05-01' existing = {
  name: routeTableName
}

// Subnets of one VNet must be written one at a time, or ARM rejects the
// concurrent updates with AnotherOperationInProgress.
resource appServiceSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: vnet
  name: 'snet-${namePrefix}-appsvc'
  properties: {
    addressPrefix: appServiceSubnetPrefix
    routeTable: { id: routeTable.id }
    delegations: [
      {
        name: 'web'
        properties: { serviceName: 'Microsoft.Web/serverFarms' }
      }
    ]
  }
}

resource privateEndpointSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: vnet
  name: 'snet-${namePrefix}-pe'
  properties: {
    addressPrefix: privateEndpointSubnetPrefix
    routeTable: { id: routeTable.id }
    privateEndpointNetworkPolicies: 'Disabled'
  }
  dependsOn: [appServiceSubnet]
}

resource containerAppsSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: vnet
  name: 'snet-${namePrefix}-cae'
  properties: {
    addressPrefix: containerAppsSubnetPrefix
    routeTable: { id: routeTable.id }
    delegations: [
      {
        name: 'aca'
        properties: { serviceName: 'Microsoft.App/environments' }
      }
    ]
  }
  dependsOn: [privateEndpointSubnet]
}

var zoneNames = {
  postgres: 'privatelink.postgres.database.azure.com'
  redis: 'privatelink.redis.azure.net'
  blob: 'privatelink.blob.${environment().suffixes.storage}'
  vault: 'privatelink.vaultcore.azure.net'
  sites: 'privatelink.azurewebsites.net'
}

resource zones 'Microsoft.Network/privateDnsZones@2024-06-01' = [for z in items(zoneNames): if (createPrivateDnsZones) {
  name: z.value
  location: 'global'
}]

resource links 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = [for (z, i) in items(zoneNames): if (createPrivateDnsZones) {
  parent: zones[i]
  name: 'link-${vnetName}'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
}]

output appServiceSubnetId string = appServiceSubnet.id
output privateEndpointSubnetId string = privateEndpointSubnet.id
output containerAppsSubnetId string = containerAppsSubnet.id
output zoneIds object = {
  postgres: resourceId('Microsoft.Network/privateDnsZones', zoneNames.postgres)
  redis: resourceId('Microsoft.Network/privateDnsZones', zoneNames.redis)
  blob: resourceId('Microsoft.Network/privateDnsZones', zoneNames.blob)
  vault: resourceId('Microsoft.Network/privateDnsZones', zoneNames.vault)
  sites: resourceId('Microsoft.Network/privateDnsZones', zoneNames.sites)
}
