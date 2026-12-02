// One SoftSensor environment on Azure (AZURE-BLOB-001 + AZURE-HOST-001).
//
//   Users (SCG network) ──ILB──> client, backend   (Container Apps, internal environment)
//   client/backend/python/serving ──VNet──> PostgreSQL, Redis, Blob, Key Vault (PEs)
//   backend ──ARM──> Container Apps Job executions (trainer)  ──env──> backend; ──PE──> Blob
//
// The apps were App Service until the subscription's App Service quota ran
// out; they now share the Container Apps environment the jobs already used.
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
@description('Create the private DNS zone for the Container Apps environment domain. Set false only when the SCG hub serves that zone itself.')
param createContainerAppsDnsZone bool = true
@description('SCG on-premises hosts the apps call by name ({name, ip}). Azure DNS cannot resolve them, so each gets a private DNS zone linked to the VNet.')
param onPremHosts array = []

// ── Globally unique names ─────────────────────────────────────────────────
@minLength(3)
@maxLength(24)
param storageAccountName string
param registryName string
@maxLength(24)
param keyVaultName string

// ── Sizing ────────────────────────────────────────────────────────────────
@description('False deploys everything except the four long-running container apps.')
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
  client: 'app-${namePrefix}-client${sfx}'
  backend: 'app-${namePrefix}-backend${sfx}'
  python: 'app-${namePrefix}-python${sfx}'
  serving: 'app-${namePrefix}-serving${sfx}'
  servingImported: 'app-${namePrefix}-serving-imported${sfx}'
  postgres: 'psql-${namePrefix}${sfx}'
  redis: 'redis-${namePrefix}${sfx}'
  logs: 'log-${namePrefix}${sfx}'
  cae: 'cae-${namePrefix}${sfx}'
  trainerJob: 'caj-${namePrefix}-trainer${sfx}'
  opsJob: 'caj-${namePrefix}-ops${sfx}'
  logicApp: 'logic-${namePrefix}-teams${sfx}'
  teamsConnection: 'teams-${namePrefix}${sfx}'
}

var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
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

// One per app (pull, Key Vault secrets). User-assigned rather than system-
// assigned: a container app resolves its secrets while it is being created,
// so the roles must be granted before the app exists.
resource clientIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${namePrefix}-client${sfx}'
  location: location
}

// Also starts and stops trainer executions (backendRunsJobs).
resource backendIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${namePrefix}-backend${sfx}'
  location: location
}

resource servingIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${namePrefix}-serving${sfx}'
  location: location
}

// MODEL-IMPORT-006-T06. Its own identity, so what the isolated instance may
// reach is granted to IT alone: the serving token and the registry pull, and
// nothing else (no database, no storage account, no other secret).
resource servingImportedIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${namePrefix}-serving-imported${sfx}'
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

// ── Container Apps (client, backend, python, serving) ─────────────────────
// Same environment as the jobs. Every app is reachable at
// https://<name>.<defaultDomain> from the VNet and the peered SCG network.
var urls = {
  client: 'https://${names.client}.${jobs.outputs.defaultDomain}'
  backend: 'https://${names.backend}.${jobs.outputs.defaultDomain}'
  python: 'https://${names.python}.${jobs.outputs.defaultDomain}'
  serving: 'https://${names.serving}.${jobs.outputs.defaultDomain}'
  servingImported: 'https://${names.servingImported}.${jobs.outputs.defaultDomain}'
}

module acaDns 'modules/aca-dns.bicep' = if (createContainerAppsDnsZone) {
  name: 'aca-dns-${environmentName}'
  scope: resourceGroup(networkResourceGroup)
  params: {
    vnetName: vnetName
    defaultDomain: jobs.outputs.defaultDomain
    staticIp: jobs.outputs.staticIp
  }
}

module hostDns 'modules/host-dns.bicep' = [for h in onPremHosts: {
  name: 'host-dns-${replace(h.name, '.', '-')}'
  scope: resourceGroup(networkResourceGroup)
  params: {
    vnetName: vnetName
    hostName: h.name
    ipAddress: h.ip
  }
}]

var appCommon = {
  location: location
  environmentId: jobs.outputs.environmentId
  registryName: registry.outputs.name
  registryLoginServer: registry.outputs.loginServer
  keyVaultName: keyVault.outputs.name
  keyVaultUri: keyVault.outputs.uri
}

module client 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-client-${environmentName}'
  params: {
    name: names.client
    location: appCommon.location
    environmentId: appCommon.environmentId
    registryName: appCommon.registryName
    registryLoginServer: appCommon.registryLoginServer
    keyVaultName: appCommon.keyVaultName
    keyVaultUri: appCommon.keyVaultUri
    identityId: clientIdentity.id
    identityPrincipalId: clientIdentity.properties.principalId
    image: clientImage
    port: 3000
    keyVaultSecrets: ['auth-secret', 'entra-client-secret']
    env: [
      { name: 'NODE_ENV', value: 'production' }
      { name: 'AUTH_URL', value: urls.client }
      { name: 'NEXTAUTH_URL', value: urls.client }
      { name: 'AUTH_TRUST_HOST', value: 'true' }
      { name: 'AUTH_SECRET', secretRef: 'auth-secret' }
      { name: 'NEXTAUTH_SECRET', secretRef: 'auth-secret' }
      { name: 'AUTH_MICROSOFT_ENTRA_ID_ID', value: entraClientId }
      { name: 'AUTH_MICROSOFT_ENTRA_ID_SECRET', secretRef: 'entra-client-secret' }
      { name: 'AUTH_MICROSOFT_ENTRA_ID_TENANT_ID', value: entraTenantId }
      // Also inlined into the browser bundle at image build time.
      { name: 'NEXT_PUBLIC_API_URL', value: urls.backend }
      { name: 'PYTHON_API_URL', value: urls.python }
    ]
  }
}

module backend 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-backend-${environmentName}'
  params: {
    name: names.backend
    location: appCommon.location
    environmentId: appCommon.environmentId
    registryName: appCommon.registryName
    registryLoginServer: appCommon.registryLoginServer
    keyVaultName: appCommon.keyVaultName
    keyVaultUri: appCommon.keyVaultUri
    identityId: backendIdentity.id
    identityPrincipalId: backendIdentity.properties.principalId
    image: backendImage
    port: 4000
    keyVaultSecrets: concat(
      [
        'database-url'
        'redis-url'
        'jwt-access-secret'
        'jwt-refresh-secret'
        'datasource-encryption-key'
        'serving-api-token'
      ],
      empty(smtpPassword) ? [] : ['smtp-password']
    )
    env: concat(
      [
        { name: 'NODE_ENV', value: 'production' }
        { name: 'SERVER_PORT', value: '4000' }
        { name: 'DATABASE_URL', secretRef: 'database-url' }
        { name: 'REDIS_URL', secretRef: 'redis-url' }
        { name: 'JWT_ACCESS_SECRET', secretRef: 'jwt-access-secret' }
        { name: 'JWT_REFRESH_SECRET', secretRef: 'jwt-refresh-secret' }
        { name: 'JWT_ACCESS_EXPIRES', value: '30m' }
        { name: 'DATASOURCE_ENCRYPTION_KEY', secretRef: 'datasource-encryption-key' }
        { name: 'SERVING_API_TOKEN', secretRef: 'serving-api-token' }
        { name: 'CORS_ORIGINS', value: urls.client }
        { name: 'CLIENT_URL', value: urls.client }
        { name: 'CLIENT_APP_URL', value: urls.client }
        { name: 'PYTHON_API_URL', value: urls.python }
        { name: 'SERVING_API_URL', value: urls.serving }
        // Models users uploaded are scored ONLY by the isolated instance. The
        // backend refuses them (503) when this is empty rather than falling
        // back to SERVING_API_URL.
        { name: 'SERVING_IMPORTED_API_URL', value: urls.servingImported }
        // Trainer executions run in the same environment and call back here.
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
        // The only identity attached is user-assigned, so the token request
        // must name it (aca-jobs-engine.ts).
        { name: 'AZURE_CLIENT_ID', value: backendIdentity.properties.clientId }
      ],
      empty(smtpPassword) ? [] : [{ name: 'SMTP_PASSWORD', secretRef: 'smtp-password' }]
    )
  }
  dependsOn: [data]
}

module python 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-python-${environmentName}'
  params: {
    name: names.python
    location: appCommon.location
    environmentId: appCommon.environmentId
    registryName: appCommon.registryName
    registryLoginServer: appCommon.registryLoginServer
    keyVaultName: appCommon.keyVaultName
    keyVaultUri: appCommon.keyVaultUri
    identityId: pythonIdentity.id
    identityPrincipalId: pythonIdentity.properties.principalId
    image: pythonImage
    port: 8000
    // Data processing: the largest share of what the B2 plan gave all four.
    cpu: '1.0'
    memory: '2Gi'
    keyVaultSecrets: ['pi-sys-pass']
    env: [
      { name: 'PORT', value: '8000' }
      { name: 'SYS_USER', value: piSysUser }
      { name: 'SYS_PASS', secretRef: 'pi-sys-pass' }
      { name: 'PI_API_SERVER', value: piApiServer }
      { name: 'STORAGE_BACKEND', value: 'azure' }
      { name: 'AZURE_STORAGE_ACCOUNT_URL', value: storage.outputs.blobEndpoint }
      { name: 'AZURE_STORAGE_CONTAINER', value: containerName }
      // DefaultAzureCredential picks the user-assigned identity by this id.
      { name: 'AZURE_CLIENT_ID', value: pythonIdentity.properties.clientId }
    ]
  }
}

module serving 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-serving-${environmentName}'
  params: {
    name: names.serving
    location: appCommon.location
    environmentId: appCommon.environmentId
    registryName: appCommon.registryName
    registryLoginServer: appCommon.registryLoginServer
    keyVaultName: appCommon.keyVaultName
    keyVaultUri: appCommon.keyVaultUri
    identityId: servingIdentity.id
    identityPrincipalId: servingIdentity.properties.principalId
    image: servingImage
    port: 8100
    keyVaultSecrets: ['serving-api-token']
    env: [
      { name: 'BACKEND_API_BASE', value: urls.backend }
      { name: 'SERVING_API_TOKEN', secretRef: 'serving-api-token' }
    ]
  }
}

// MODEL-IMPORT-006-T06. The isolated serving instance for models users
// uploaded. Loading an uploaded pickle runs its author's code in the loading
// process, so those models are never loaded by the shared `serving` app above:
// that app refuses them (SERVING_MODE=shared, the default), this one refuses
// everything else (SERVING_MODE=imported), and the backend routes by algorithm.
// SAME image as `serving`, so the two can never disagree about how a model is
// loaded or scored. What isolates it is what it is NOT given: its own identity
// holding a role on the serving-api-token secret ALONE (not the vault), no
// database, no storage credentials (model bytes arrive over a presigned URL),
// no other secret.
module servingImported 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-serving-imported-${environmentName}'
  params: {
    name: names.servingImported
    location: appCommon.location
    environmentId: appCommon.environmentId
    registryName: appCommon.registryName
    registryLoginServer: appCommon.registryLoginServer
    keyVaultName: appCommon.keyVaultName
    keyVaultUri: appCommon.keyVaultUri
    identityId: servingImportedIdentity.id
    identityPrincipalId: servingImportedIdentity.properties.principalId
    image: servingImage
    port: 8100
    keyVaultSecrets: ['serving-api-token']
    // Not the whole vault: this app runs code a user uploaded.
    scopeSecretAccessToListed: true
    env: [
      { name: 'SERVING_MODE', value: 'imported' }
      { name: 'BACKEND_API_BASE', value: urls.backend }
      { name: 'SERVING_API_TOKEN', secretRef: 'serving-api-token' }
    ]
  }
}

// The backend starts, reads and stops trainer executions. Scoped to that one
// job, not the resource group.
resource backendRunsJobs 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: trainerJob
  name: guid(trainerJob.id, backendIdentity.id, roles.contributor)
  properties: {
    principalId: backendIdentity.properties.principalId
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
  servingImported: names.servingImported
}
output urls object = urls
output containerAppsDomain string = jobs.outputs.defaultDomain
output containerAppsStaticIp string = jobs.outputs.staticIp
output appsDeployed bool = deployApps
output registryLoginServer string = registry.outputs.loginServer
output trainerJobName string = jobs.outputs.trainerJobName
output opsJobName string = jobs.outputs.opsJobName
output keyVaultName string = keyVault.outputs.name
output logicAppName string = teams.outputs.workflowName
output teamsConnectionName string = teams.outputs.connectionName
output storageAccountUrl string = storage.outputs.blobEndpoint
