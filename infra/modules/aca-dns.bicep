// AZURE-HOST-001. Private DNS for the internal Container Apps environment:
// <app>.<defaultDomain> → the environment's internal load balancer. Deployed
// into the NETWORK resource group, next to the other private DNS zones.
//
// Linked to VNET-REPCO only. Users on the SCG network resolve these names once
// the SCG DNS servers forward <defaultDomain> to Azure DNS (infra/README.md).

param vnetName string
param defaultDomain string
param staticIp string

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' existing = {
  name: vnetName
}

resource zone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: defaultDomain
  location: 'global'
}

resource wildcard 'Microsoft.Network/privateDnsZones/A@2024-06-01' = {
  parent: zone
  name: '*'
  properties: {
    ttl: 300
    aRecords: [{ ipv4Address: staticIp }]
  }
}

resource apex 'Microsoft.Network/privateDnsZones/A@2024-06-01' = {
  parent: zone
  name: '@'
  properties: {
    ttl: 300
    aRecords: [{ ipv4Address: staticIp }]
  }
}

resource link 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: zone
  name: 'link-${vnetName}'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
}
