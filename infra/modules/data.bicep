// AZURE-HOST-001. PostgreSQL Flexible Server and Azure Managed Redis, both
// private-endpoint only. Connection strings never leave Azure: they are
// written straight into Key Vault (keyvault.bicep reads them from here
// through the vault, not through outputs).

param location string
param postgresName string
param redisName string
param keyVaultName string
param postgresAdminLogin string
@secure()
param postgresAdminPassword string
param databaseName string
param postgresSku string
param postgresStorageGb int
param privateEndpointSubnetId string
param postgresZoneId string
param redisZoneId string

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: postgresName
  location: location
  sku: {
    name: postgresSku
    tier: 'Burstable'
  }
  properties: {
    version: '16'
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    authConfig: {
      passwordAuth: 'Enabled'
      activeDirectoryAuth: 'Disabled'
    }
    storage: {
      storageSizeGB: postgresStorageGb
      autoGrow: 'Enabled'
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: { mode: 'Disabled' }
    network: { publicNetworkAccess: 'Disabled' }
  }
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: databaseName
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

module postgresPe 'private-endpoint.bicep' = {
  name: 'pe-${postgresName}'
  params: {
    name: 'pe-${postgresName}'
    location: location
    subnetId: privateEndpointSubnetId
    targetId: postgres.id
    groupId: 'postgresqlServer'
    privateDnsZoneId: postgresZoneId
  }
}

// Azure Managed Redis. Azure Cache for Redis (Basic/Standard) is closed to
// new caches. BullMQ needs: no eviction, and a non-clustered endpoint
// (EnterpriseCluster presents one), so its multi-key scripts never hit a
// CROSSSLOT error.
resource redis 'Microsoft.Cache/redisEnterprise@2025-07-01' = {
  name: redisName
  location: location
  sku: { name: 'Balanced_B0' }
  properties: {
    minimumTlsVersion: '1.2'
    highAvailability: 'Disabled'
    publicNetworkAccess: 'Disabled'
  }
}

resource redisDb 'Microsoft.Cache/redisEnterprise/databases@2025-07-01' = {
  parent: redis
  name: 'default'
  properties: {
    clientProtocol: 'Encrypted'
    port: 10000
    clusteringPolicy: 'EnterpriseCluster'
    evictionPolicy: 'NoEviction'
    accessKeysAuthentication: 'Enabled'
  }
}

module redisPe 'private-endpoint.bicep' = {
  name: 'pe-${redisName}'
  params: {
    name: 'pe-${redisName}'
    location: location
    subnetId: privateEndpointSubnetId
    targetId: redis.id
    groupId: 'redisEnterprise'
    privateDnsZoneId: redisZoneId
  }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

// Prisma's pg adapter treats sslmode=require as verify-full, which holds:
// the server certificate matches the public FQDN used here, and the private
// DNS zone resolves that name to the private endpoint.
resource databaseUrl 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'database-url'
  properties: {
    value: 'postgresql://${postgresAdminLogin}:${uriComponent(postgresAdminPassword)}@${postgres.properties.fullyQualifiedDomainName}:5432/${databaseName}?sslmode=require'
  }
  dependsOn: [database]
}

resource redisUrl 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'redis-url'
  properties: {
    value: 'rediss://:${uriComponent(redisDb.listKeys().primaryKey)}@${redis.properties.hostName}:10000'
  }
}
