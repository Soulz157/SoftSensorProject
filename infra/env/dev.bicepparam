using '../main.bicep'

// CHEM-REPCO-SOFA / CHEM-REPCO-AAS. Values that differ per environment or are
// secret come from environment variables, which azure-pipelines.yml fills
// from the variable group `softsensor`.

param environmentName = 'dev'

// VNET-REPCO is 10.43.121.0/24, peered to the SCG hub. 10.43.121.128/25 is
// left free.
param networkResourceGroup = 'CHEM-REPCO-NETWORK'
param vnetName = 'VNET-REPCO'
param routeTableName = 'VNET-REPCO-NETWORK-route-01'
param appServiceSubnetPrefix = '10.43.121.0/26'
param privateEndpointSubnetPrefix = '10.43.121.64/27'
param containerAppsSubnetPrefix = '10.43.121.96/27'
param createPrivateDnsZones = bool(readEnvironmentVariable('CREATE_PRIVATE_DNS_ZONES', 'true'))
param createContainerAppsDnsZone = bool(readEnvironmentVariable('CREATE_ACA_DNS_ZONE', 'true'))
// Resolved by the SCG DNS servers only. Update the IP here if it changes
// (nslookup <name> on the SCG network).
param onPremHosts = [
  { name: 'scgc-piwebapi.scg.com', ip: '10.43.38.60' }
]

param storageAccountName = readEnvironmentVariable('STORAGE_ACCOUNT_NAME')
param registryName = readEnvironmentVariable('ACR_NAME')
param keyVaultName = readEnvironmentVariable('KEY_VAULT_NAME')

// false deploys everything except the four container apps.
param deployApps = bool(readEnvironmentVariable('DEPLOY_APPS', 'true'))
param postgresSku = 'Standard_B1ms'

// Set by the pipeline to what is live, so an infra run never changes images.
param clientImage = readEnvironmentVariable('CLIENT_IMAGE')
param backendImage = readEnvironmentVariable('BACKEND_IMAGE')
param pythonImage = readEnvironmentVariable('PYTHON_IMAGE')
param servingImage = readEnvironmentVariable('SERVING_IMAGE')
param trainerImage = readEnvironmentVariable('TRAINER_IMAGE')

param entraClientId = readEnvironmentVariable('ENTRA_CLIENT_ID')
param smtpHost = readEnvironmentVariable('SMTP_HOST')
param smtpPort = readEnvironmentVariable('SMTP_PORT', '25')
param smtpUser = readEnvironmentVariable('SMTP_USER', '')
param smtpFrom = readEnvironmentVariable('SMTP_FROM')
param piSysUser = readEnvironmentVariable('PI_SYS_USER')
param piName = readEnvironmentVariable('PI_NAME')
param piApiServer = readEnvironmentVariable('PI_API_SERVER', 'https://scgc-piwebapi.scg.com/piwebapi/')
param teamsAllowedCallerIps = filter(split(readEnvironmentVariable('TEAMS_ALLOWED_CALLER_IPS', ''), ','), ip => !empty(ip))
param developerPrincipalId = readEnvironmentVariable('DEVELOPER_PRINCIPAL_ID', '')

// Secret variables. Azure DevOps does not expose these to scripts unless
// mapped explicitly (see the env: block in .azure-pipelines/templates/infra.yml).
param postgresAdminPassword = readEnvironmentVariable('POSTGRES_ADMIN_PASSWORD')
param jwtAccessSecret = readEnvironmentVariable('JWT_ACCESS_SECRET')
param jwtRefreshSecret = readEnvironmentVariable('JWT_REFRESH_SECRET')
param authSecret = readEnvironmentVariable('AUTH_SECRET')
param datasourceEncryptionKey = readEnvironmentVariable('DATASOURCE_ENCRYPTION_KEY')
param servingApiToken = readEnvironmentVariable('SERVING_API_TOKEN')
param entraClientSecret = readEnvironmentVariable('ENTRA_CLIENT_SECRET')
param piSysPass = readEnvironmentVariable('PI_SYS_PASS')
param smtpPassword = readEnvironmentVariable('SMTP_PASSWORD', '')
