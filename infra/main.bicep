// One SoftSensor environment on Azure (AZURE-BLOB-001 + AZURE-HOST-001).
//
//   Users (SCG network) ──PE──> client, backend         (App Service, B2)
//   client/backend/python/serving ──VNet──> PostgreSQL, Redis, Blob, Key Vault (PEs)
//   backend ──ARM──> Container Apps Job executions (trainer)  ──PE──> backend, Blob
//   backend ──https──> Logic App ──connector──> MS Teams;   backend ──SMTP──> mail relay
//
// Deployed into the application resource group. Subnets and private DNS zones
// go into the network resource group that owns the VNet.

targetScope = 'resourceGroup'

@description('Short environment name, such as dev.')
param environmentName string

param location string = resourceGroup().location

@description('Short name used in every resource name.')
param namePrefix string = 'softsensor'

@description('Appended to resource names as -<suffix>. Empty for this environment; set it (e.g. stg) when a second environment shares the subscription.')
param nameSuffix string = ''

// ── Network (existing VNet in another resource group) ─────────────────────
param networkResourceGroup string
param vnetName string
param routeTableName string
param appServiceSubnetPrefix string
param privateEndpointSubnetPrefix string
param containerAppsSubnetPrefix string
param createPrivateDnsZones bool = true

// ── Globally unique names ─────────────────────────────────────────────────
@minLength(3)
@maxLength(24)
param storageAccountName string
param registryName string
@maxLength(24)
param keyVaultName string

// ── Sizing ────────────────────────────────────────────────────────────────
param appServiceSku string = 'B2'
@description('False deploys everything except the App Service plan and apps, e.g. while the App Service quota request is pending.')
param deployApps bool = true
param postgresSku string = 'Standard_B1ms'
param postgresStorageGb int = 32
@allowed(['Standard_LRS', 'Standard_ZRS'])
param storageSku string = 'Standard_LRS'
@description('Log Analytics daily cap. The first 5 GB per month are free.')
param logDailyCapGb string = '0.15'

// ── Images (full references; the pipeline passes what is live) ────────────
param clientImage string
param backendImage string
param pythonImage string
param servingImage string
param trainerImage string

// ── Plain settings ────────────────────────────────────────────────────────
param containerName string = 'datasets'
param postgresAdminLogin string = 'softsensor_admin'
param databaseName string = 'softsensor'
param entraClientId string
param entraTenantId string = subscription().tenantId
param smtpHost string
param smtpPort string = '25'
param smtpUser string = ''
param smtpFrom string
param piSysUser string
param piName string
param piApiServer string
param teamsAllowedCallerIps array = []
@description('Entra object id of a developer allowed to read/write blobs. Leave empty outside dev.')
param developerPrincipalId string = ''

// ── Secrets (Azure DevOps secret variables → Key Vault) ───────────────────
@secure()
param postgresAdminPassword string
@secure()
param jwtAccessSecret string
@secure()
param jwtRefreshSecret string
@secure()
param authSecret string
@secure()
param datasourceEncryptionKey string
@secure()
param servingApiToken string
@secure()
param entraClientSecret string
@secure()
param piSysPass string
@secure()
param smtpPassword string = ''

var sfx = empty(nameSuffix) ? '' : '-${nameSuffix}'
var names = {
  plan: 'asp-${namePrefix}${sfx}'
  client: 'app-${namePrefix}-client${sfx}'
  backend: 'app-${namePrefix}-backend${sfx}'
  python: 'app-${namePrefix}-python${sfx}'
  serving: 'app-${namePrefix}-serving${sfx}'
  postgres: 'psql-${namePrefix}${sfx}'
  redis: 'redis-${namePrefix}${sfx}'
  logs: 'log-${namePrefix}${sfx}'
  cae: 'cae-${namePrefix}${sfx}'
  trainerJob: 'caj-${namePrefix}-trainer${sfx}'
  opsJob: 'caj-${namePrefix}-ops${sfx}'
  logicApp: 'logic-${namePrefix}-teams${sfx}'
  teamsConnection: 'teams-${namePrefix}${sfx}'
}
// Fixed by the app names (default *.azurewebsites.net host names), so apps
// can reference each other without an output cycle.
var urls = {
  client: 'https://${names.client}.azurewebsites.net'
  backend: 'https://${names.backend}.azurewebsites.net'
  python: 'https://${names.python}.azurewebsites.net'
  serving: 'https://${names.serving}.azurewebsites.net'
}

var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  contributor: 'b24988ac-6180-42a0-9ab5-ab3b4a3bbb0b'
}

// ── Network ───────────────────────────────────────────────────────────────
module network 'modules/network.bicep' = {
  name: 'network-${environmentName}'
  scope: resourceGroup(networkResourceGroup)
  params: {
    vnetName: vnetName
    routeTableName: routeTableName
    appServiceSubnetPrefix: appServiceSubnetPrefix
    privateEndpointSubnetPrefix: privateEndpointSubnetPrefix
    containerAppsSubnetPrefix: containerAppsSubnetPrefix
    namePrefix: 'aas'
    createPrivateDnsZones: createPrivateDnsZones
  }
}

var zoneIds = {
  postgres: resourceId(networkResourceGroup, 'Microsoft.Network/privateDnsZones', 'privatelink.postgres.database.azure.com')
  redis: resourceId(networkResourceGroup, 'Microsoft.Network/privateDnsZones', 'privatelink.redis.azure.net')
  blob: resourceId(networkResourceGroup, 'Microsoft.Network/privateDnsZones', 'privatelink.blob.${environment().suffixes.storage}')
  vault: resourceId(networkResourceGroup, 'Microsoft.Network/privateDnsZones', 'privatelink.vaultcore.azure.net')
  sites: resourceId(networkResourceGroup, 'Microsoft.Network/privateDnsZones', 'privatelink.azurewebsites.net')
}

// ── Identities ────────────────────────────────────────────────────────────
// Kept from AZURE-BLOB-001: apps/python signs blob URLs with this identity.
resource pythonIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${namePrefix}-python${sfx}'
  location: location
}

// Pulls images and reads DATABASE_URL for the Container Apps jobs.
resource jobIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${namePrefix}-jobs${sfx}'
  location: location
}

// ── Key Vault ─────────────────────────────────────────────────────────────
module keyVault 'modules/keyvault.bicep' = {
  name: 'keyvault-${environmentName}'
  params: {
    location: location
    keyVaultName: keyVaultName
    privateEndpointSubnetId: network.outputs.privateEndpointSubnetId
    vaultZoneId: zoneIds.vault
    secrets: {
      'postgres-admin-password': postgresAdminPassword
      'jwt-access-secret': jwtAccessSecret
      'jwt-refresh-secret': jwtRefreshSecret
      'auth-secret': authSecret
      'datasource-encryption-key': datasourceEncryptionKey
      'serving-api-token': servingApiToken
      'entra-client-secret': entraClientSecret
      'pi-sys-pass': piSysPass
      'smtp-password': smtpPassword
    }
  }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

// ── Data ──────────────────────────────────────────────────────────────────
module data 'modules/data.bicep' = {
  name: 'data-${environmentName}'
  params: {
    location: location
    postgresName: names.postgres
    redisName: names.redis
    keyVaultName: keyVault.outputs.name
    postgresAdminLogin: postgresAdminLogin
    postgresAdminPassword: postgresAdminPassword
    databaseName: databaseName
    postgresSku: postgresSku
    postgresStorageGb: postgresStorageGb
    privateEndpointSubnetId: network.outputs.privateEndpointSubnetId
    postgresZoneId: zoneIds.postgres
    redisZoneId: zoneIds.redis
  }
}

module storage 'modules/storage.bicep' = {
  name: 'storage-${environmentName}'
  params: {
    location: location
    accountName: storageAccountName
    containerName: containerName
    sku: storageSku
    publicNetworkAccess: 'Disabled'
    allowedIpRanges: []
    appPrincipalId: pythonIdentity.properties.principalId
    developerPrincipalId: developerPrincipalId
    privateEndpointSubnetId: network.outputs.privateEndpointSubnetId
    blobZoneId: zoneIds.blob
  }
}

module registry 'modules/registry.bicep' = {
  name: 'registry-${environmentName}'
  params: {
    location: location
    registryName: registryName
  }
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
  dependsOn: [registry]
}

// ── Logs (Container Apps) ─────────────────────────────────────────────────
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: names.logs
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: json(logDailyCapGb) }
  }
}

// ── Container Apps jobs ───────────────────────────────────────────────────
resource jobAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, jobIdentity.id, roles.acrPull)
  properties: {
    principalId: jobIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
  }
  // An `existing` reference does not wait for the module that creates it.
  dependsOn: [registry]
}

resource jobSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, jobIdentity.id, roles.keyVaultSecretsUser)
  properties: {
    principalId: jobIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
  }
  dependsOn: [keyVault]
}

module jobs 'modules/container-jobs.bicep' = {
  name: 'jobs-${environmentName}'
  params: {
    location: location
    environmentName: names.cae
    trainerJobName: names.trainerJob
    opsJobName: names.opsJob
    infrastructureSubnetId: network.outputs.containerAppsSubnetId
    logAnalyticsName: logs.name
    registryLoginServer: registry.outputs.loginServer
    jobIdentityId: jobIdentity.id
    trainerImage: trainerImage
    opsImage: backendImage
    keyVaultUri: keyVault.outputs.uri
  }
  // The jobs resolve their registry and Key Vault secret at create time.
  dependsOn: [jobAcrPull, jobSecrets, data]
}

resource trainerJob 'Microsoft.App/jobs@2025-01-01' existing = {
  name: names.trainerJob
  dependsOn: [jobs]
}

// ── App Service ───────────────────────────────────────────────────────────
resource plan 'Microsoft.Web/serverfarms@2024-11-01' = if (deployApps) {
  name: names.plan
  location: location
  kind: 'linux'
  sku: { name: appServiceSku }
  properties: { reserved: true }
}

func kvRef(vaultName string, secret string) string =>
  '@Microsoft.KeyVault(VaultName=${vaultName};SecretName=${secret})'

var webCommon = {
  location: location
  registryName: registry.outputs.name
  keyVaultName: keyVault.outputs.name
  planId: plan.id
  integrationSubnetId: network.outputs.appServiceSubnetId
  privateEndpointSubnetId: network.outputs.privateEndpointSubnetId
  sitesZoneId: zoneIds.sites
}

module client 'modules/webapp.bicep' = if (deployApps) {
  name: 'app-client-${environmentName}'
  params: {
    name: names.client
    location: webCommon.location
    planId: webCommon.planId
    integrationSubnetId: webCommon.integrationSubnetId
    privateEndpointSubnetId: webCommon.privateEndpointSubnetId
    sitesZoneId: webCommon.sitesZoneId
    registryName: webCommon.registryName
    keyVaultName: webCommon.keyVaultName
    image: clientImage
    port: 3000
    appSettings: [
      { name: 'NODE_ENV', value: 'production' }
      { name: 'AUTH_URL', value: urls.client }
      { name: 'NEXTAUTH_URL', value: urls.client }
      { name: 'AUTH_TRUST_HOST', value: 'true' }
      { name: 'AUTH_SECRET', value: kvRef(keyVaultName, 'auth-secret') }
      { name: 'NEXTAUTH_SECRET', value: kvRef(keyVaultName, 'auth-secret') }
      { name: 'AUTH_MICROSOFT_ENTRA_ID_ID', value: entraClientId }
      { name: 'AUTH_MICROSOFT_ENTRA_ID_SECRET', value: kvRef(keyVaultName, 'entra-client-secret') }
      { name: 'AUTH_MICROSOFT_ENTRA_ID_TENANT_ID', value: entraTenantId }
      // Also inlined into the browser bundle at image build time.
      { name: 'NEXT_PUBLIC_API_URL', value: urls.backend }
      { name: 'PYTHON_API_URL', value: urls.python }
    ]
  }
}

module backend 'modules/webapp.bicep' = if (deployApps) {
  name: 'app-backend-${environmentName}'
  params: {
    name: names.backend
    location: webCommon.location
    planId: webCommon.planId
    integrationSubnetId: webCommon.integrationSubnetId
    privateEndpointSubnetId: webCommon.privateEndpointSubnetId
    sitesZoneId: webCommon.sitesZoneId
    registryName: webCommon.registryName
    keyVaultName: webCommon.keyVaultName
    image: backendImage
    port: 4000
    appSettings: concat(
      [
        { name: 'NODE_ENV', value: 'production' }
        { name: 'SERVER_PORT', value: '4000' }
        { name: 'DATABASE_URL', value: kvRef(keyVaultName, 'database-url') }
        { name: 'REDIS_URL', value: kvRef(keyVaultName, 'redis-url') }
        { name: 'JWT_ACCESS_SECRET', value: kvRef(keyVaultName, 'jwt-access-secret') }
        { name: 'JWT_REFRESH_SECRET', value: kvRef(keyVaultName, 'jwt-refresh-secret') }
        { name: 'JWT_ACCESS_EXPIRES', value: '30m' }
        { name: 'DATASOURCE_ENCRYPTION_KEY', value: kvRef(keyVaultName, 'datasource-encryption-key') }
        { name: 'SERVING_API_TOKEN', value: kvRef(keyVaultName, 'serving-api-token') }
        { name: 'CORS_ORIGINS', value: urls.client }
        { name: 'CLIENT_URL', value: urls.client }
        { name: 'CLIENT_APP_URL', value: urls.client }
        { name: 'PYTHON_API_URL', value: urls.python }
        { name: 'SERVING_API_URL', value: urls.serving }
        // Trainer executions call back through the backend's private endpoint.
        { name: 'INTERNAL_API_BASE', value: urls.backend }
        { name: 'SMTP_HOST', value: smtpHost }
        { name: 'SMTP_PORT', value: smtpPort }
        { name: 'SMTP_USER', value: smtpUser }
        { name: 'SMTP_FROM', value: smtpFrom }
        { name: 'TRAINING_IMAGE', value: trainerImage }
        { name: 'CONTAINER_RUNTIME', value: 'aca' }
        { name: 'ACA_JOB_RESOURCE_ID', value: resourceId('Microsoft.App/jobs', names.trainerJob) }
        { name: 'ACA_MAX_CPUS', value: '8' }
        { name: 'ACA_MAX_MEMORY_BYTES', value: string(16 * 1024 * 1024 * 1024) }
        // No host to share on ACA: nothing to reserve for the OS or databases.
        { name: 'CONTAINER_HOST_RESERVE_CPUS', value: '0' }
        { name: 'CONTAINER_HOST_RESERVE_MEMORY_BYTES', value: '0' }
      ],
      empty(smtpPassword) ? [] : [{ name: 'SMTP_PASSWORD', value: kvRef(keyVaultName, 'smtp-password') }]
    )
  }
  dependsOn: [data]
}

module python 'modules/webapp.bicep' = if (deployApps) {
  name: 'app-python-${environmentName}'
  params: {
    name: names.python
    location: webCommon.location
    planId: webCommon.planId
    integrationSubnetId: webCommon.integrationSubnetId
    privateEndpointSubnetId: webCommon.privateEndpointSubnetId
    sitesZoneId: webCommon.sitesZoneId
    registryName: webCommon.registryName
    keyVaultName: webCommon.keyVaultName
    image: pythonImage
    port: 8000
    userAssignedIdentityId: pythonIdentity.id
    appSettings: [
      { name: 'PORT', value: '8000' }
      { name: 'SYS_USER', value: piSysUser }
      { name: 'SYS_PASS', value: kvRef(keyVaultName, 'pi-sys-pass') }
      { name: 'PI_NAME', value: piName }
      { name: 'PI_API_SERVER', value: piApiServer }
      { name: 'STORAGE_BACKEND', value: 'azure' }
      { name: 'AZURE_STORAGE_ACCOUNT_URL', value: storage.outputs.blobEndpoint }
      { name: 'AZURE_STORAGE_CONTAINER', value: containerName }
      // DefaultAzureCredential picks the user-assigned identity by this id.
      { name: 'AZURE_CLIENT_ID', value: pythonIdentity.properties.clientId }
    ]
  }
}

module serving 'modules/webapp.bicep' = if (deployApps) {
  name: 'app-serving-${environmentName}'
  params: {
    name: names.serving
    location: webCommon.location
    planId: webCommon.planId
    integrationSubnetId: webCommon.integrationSubnetId
    privateEndpointSubnetId: webCommon.privateEndpointSubnetId
    sitesZoneId: webCommon.sitesZoneId
    registryName: webCommon.registryName
    keyVaultName: webCommon.keyVaultName
    image: servingImage
    port: 8100
    appSettings: [
      { name: 'BACKEND_API_BASE', value: urls.backend }
      { name: 'SERVING_API_TOKEN', value: kvRef(keyVaultName, 'serving-api-token') }
    ]
  }
}

// The backend starts, reads and stops trainer executions. Scoped to that one
// job, not the resource group.
resource backendRunsJobs 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (deployApps) {
  scope: trainerJob
  name: guid(trainerJob.id, names.backend, roles.contributor)
  properties: {
    principalId: backend.?outputs.principalId ?? ''
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.contributor)
  }
  dependsOn: [jobs]
}

// ── External notification: MS Teams ───────────────────────────────────────
module teams 'modules/teams-logicapp.bicep' = {
  name: 'teams-${environmentName}'
  params: {
    location: location
    logicAppName: names.logicApp
    connectionName: names.teamsConnection
    keyVaultName: keyVault.outputs.name
    allowedCallerIps: teamsAllowedCallerIps
  }
}

output appNames object = {
  client: names.client
  backend: names.backend
  python: names.python
  serving: names.serving
}
output urls object = urls
output appsDeployed bool = deployApps
output registryLoginServer string = registry.outputs.loginServer
output trainerJobName string = jobs.outputs.trainerJobName
output opsJobName string = jobs.outputs.opsJobName
output keyVaultName string = keyVault.outputs.name
output logicAppName string = teams.outputs.workflowName
output teamsConnectionName string = teams.outputs.connectionName
output storageAccountUrl string = storage.outputs.blobEndpoint
