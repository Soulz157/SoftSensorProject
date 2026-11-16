// AZURE-HOST-001. Where training-side containers run on Azure.
//
// - Internal Container Apps environment in its own delegated subnet, no
//   public ingress. Consumption profile only. The long-running apps
//   (containerapp.bicep) share this environment.
// - `trainer`: started by the backend once per train/score/batch/infer
//   container (engine/aca-jobs-engine.ts overrides image, env and size per
//   execution). The template values below are only defaults.
// - `ops`: the backend image, started by the pipeline for `prisma migrate
//   deploy` and for smoke checks, because Postgres and the apps are reachable
//   only from inside the VNet.

param location string
param environmentName string
param trainerJobName string
param opsJobName string
param infrastructureSubnetId string
param logAnalyticsName string
param registryLoginServer string
param jobIdentityId string
param trainerImage string
param opsImage string
param keyVaultUri string

@description('Longest a single execution may run. Training tokens last 12 hours.')
param replicaTimeoutSeconds int = 43200

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = {
  name: logAnalyticsName
}

resource env 'Microsoft.App/managedEnvironments@2025-01-01' = {
  name: environmentName
  location: location
  properties: {
    vnetConfiguration: {
      infrastructureSubnetId: infrastructureSubnetId
      internal: true
    }
    workloadProfiles: [
      {
        name: 'Consumption'
        workloadProfileType: 'Consumption'
      }
    ]
    zoneRedundant: false
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

var registries = [
  {
    server: registryLoginServer
    identity: jobIdentityId
  }
]

resource trainer 'Microsoft.App/jobs@2025-01-01' = {
  name: trainerJobName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${jobIdentityId}': {} }
  }
  properties: {
    environmentId: env.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: replicaTimeoutSeconds
      // A failed container is reported back as failed, never re-run: a second
      // attempt would present an already-used run token.
      replicaRetryLimit: 0
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: registries
    }
    template: {
      containers: [
        {
          // Must match TEMPLATE_CONTAINER in aca-jobs-engine.ts.
          name: 'trainer'
          image: trainerImage
          resources: {
            cpu: json('2')
            memory: '4Gi'
          }
        }
      ]
    }
  }
}

resource ops 'Microsoft.App/jobs@2025-01-01' = {
  name: opsJobName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${jobIdentityId}': {} }
  }
  properties: {
    environmentId: env.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 1800
      replicaRetryLimit: 0
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: registries
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: '${keyVaultUri}secrets/database-url'
          identity: jobIdentityId
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'ops'
          image: opsImage
          command: ['sh', '-c', 'cd /repo/packages/prisma && ./node_modules/.bin/prisma migrate deploy']
          env: [
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
        }
      ]
    }
  }
}

output environmentId string = env.id
output defaultDomain string = env.properties.defaultDomain
output staticIp string = env.properties.staticIp
output trainerJobId string = trainer.id
output trainerJobName string = trainer.name
output opsJobName string = ops.name
