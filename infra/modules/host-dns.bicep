// AZURE-HOST-001. Makes one SCG on-premises host name resolvable inside
// VNET-REPCO. The VNet uses Azure DNS, which does not know SCG's internal
// names, so without this the apps get "Name or service not known" even though
// the route and firewall to the host are open.
//
// The zone is named after the full host name (not its parent domain): a zone
// for the parent would hide every other name under it from the VNet.

param vnetName string
param hostName string
param ipAddress string

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' existing = {
  name: vnetName
}

resource zone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: hostName
  location: 'global'
}

resource apex 'Microsoft.Network/privateDnsZones/A@2024-06-01' = {
  parent: zone
  name: '@'
  properties: {
    ttl: 300
    aRecords: [{ ipv4Address: ipAddress }]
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
