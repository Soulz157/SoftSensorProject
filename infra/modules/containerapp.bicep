// AZURE-HOST-001. One long-running app in the internal Container Apps
// environment (replaces App Service, whose quota is exhausted). Reachable from
// the VNet and the peered SCG network through the environment's internal load
// balancer; image pulled and Key Vault secrets read with the app's own
// user-assigned identity.

param name string
param location string
param environmentId string
param image string
param port int
param identityId string
param identityPrincipalId string
param registryName string
param registryLoginServer string
param keyVaultName string
param keyVaultUri string

@description('Plain variables ({name, value}) and secret variables ({name, secretRef}). Each secretRef must be listed in keyVaultSecrets.')
param env array

@description('Key Vault secret names the app reads. Each becomes an app secret of the same name.')
param keyVaultSecrets array = []

@description('false (default): the identity reads EVERY secret in the vault, as every app has. true: only the secrets in keyVaultSecrets, one role assignment each. Use true for an app that runs code a user supplied (the isolated serving instance for uploaded models): a vault-wide grant would let that code read the database password and every signing key.')
param scopeSecretAccessToListed bool = false

param cpu string = '0.5'
param memory string = '1Gi'
@description('1 keeps the app warm, like App Service alwaysOn.')
param minReplicas int = 1
param maxReplicas int = 1

// current-images.sh falls back to this public image before the registry has
// one. It listens on 80, so ingress targets 80 until a real image replaces it.
var isPlaceholder = startsWith(image, 'mcr.microsoft.com/k8se/quickstart')

var acrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
var secretsUser = '4633458b-17de-408a-b874-0445c86b69e6'

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

// Granted before the app exists: the first revision pulls its image and
// resolves its secrets with this identity.
resource pullRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, identityId, acrPull)
  properties: {
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPull)
  }
}

resource secretsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!scopeSecretAccessToListed) {
  scope: vault
  name: guid(vault.id, identityId, secretsUser)
  properties: {
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsUser)
  }
}

resource listedSecrets 'Microsoft.KeyVault/vaults/secrets@2023-07-01' existing = [for s in keyVaultSecrets: if (scopeSecretAccessToListed) {
  parent: vault
  name: s
}]

resource listedSecretsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for (s, i) in keyVaultSecrets: if (scopeSecretAccessToListed) {
  scope: listedSecrets[i]
  name: guid(vault.id, s, identityId, secretsUser)
  properties: {
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsUser)
  }
}]

resource app 'Microsoft.App/containerApps@2025-01-01' = {
  name: name
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identityId}': {} }
  }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        // In an internal environment "external" means the VNet and networks
        // peered to it, never the internet.
        external: true
        targetPort: isPlaceholder ? 80 : port
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: registryLoginServer
          identity: identityId
        }
      ]
      secrets: [for s in keyVaultSecrets: {
        name: s
        keyVaultUrl: '${keyVaultUri}secrets/${s}'
        identity: identityId
      }]
    }
    template: {
      containers: [
        {
          name: 'app'
          image: image
          env: env
          resources: {
            cpu: json(cpu)
            memory: memory
          }
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
      }
    }
  }
  dependsOn: [pullRole, secretsRole, listedSecretsRole]
}

output id string = app.id
output fqdn string = app.properties.configuration.ingress.fqdn
