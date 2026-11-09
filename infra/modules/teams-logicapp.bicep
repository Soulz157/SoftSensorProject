// AZURE-HOST-001. External Notification → MS Teams.
//
// The backend's TEAMS_WORKFLOW channel already POSTs a Teams Workflows payload
// ({ type: 'message', attachments: [{ contentType, content: <AdaptiveCard> }] })
// to whatever URL the channel stores. This Logic App accepts that same payload
// and posts the card through the Teams connector, so a channel's target URL can
// point here instead of at a personal Workflows URL.
//
// One Logic App serves every channel: the team and channel come from the URL
// path, /teams/{groupId}/channels/{channelId}. The trigger URL carries a SAS
// signature, so it is written to Key Vault (teams-logicapp-url) and is never
// a deployment output.
//
// After the first deploy, the Teams connection must be authorized once in the
// portal (API connection → Edit API connection → Authorize → Save).

param location string
param logicAppName string
param connectionName string
param keyVaultName string

@description('Public egress IPs allowed to call the trigger, e.g. the SCG firewall. Empty allows any caller with the signed URL.')
param allowedCallerIps array = []

var allowedRanges = [for ip in allowedCallerIps: { addressRange: ip }]

resource teams 'Microsoft.Web/connections@2016-06-01' = {
  name: connectionName
  location: location
  properties: {
    displayName: 'SoftSensor notifications'
    api: {
      id: subscriptionResourceId('Microsoft.Web/locations/managedApis', location, 'teams')
    }
  }
}

resource workflow 'Microsoft.Logic/workflows@2019-05-01' = {
  name: logicAppName
  location: location
  properties: {
    state: 'Enabled'
    accessControl: empty(allowedCallerIps)
      ? null
      : {
          triggers: { allowedCallerIpAddresses: allowedRanges }
        }
    parameters: {
      '$connections': {
        value: {
          teams: {
            connectionId: teams.id
            connectionName: teams.name
            id: teams.properties.api.id
          }
        }
      }
    }
    definition: {
      '$schema': 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#'
      contentVersion: '1.0.0.0'
      parameters: {
        '$connections': {
          type: 'Object'
          defaultValue: {}
        }
      }
      triggers: {
        manual: {
          type: 'Request'
          kind: 'Http'
          inputs: {
            method: 'POST'
            relativePath: 'teams/{groupId}/channels/{channelId}'
            schema: {
              type: 'object'
              properties: {
                type: { type: 'string' }
                attachments: {
                  type: 'array'
                  items: {
                    type: 'object'
                    properties: {
                      contentType: { type: 'string' }
                      content: { type: 'object' }
                    }
                  }
                }
              }
              required: ['attachments']
            }
          }
        }
      }
      actions: {
        Post_card_in_channel: {
          type: 'ApiConnection'
          runAfter: {}
          inputs: {
            host: {
              connection: {
                name: '@parameters(\'$connections\')[\'teams\'][\'connectionId\']'
              }
            }
            method: 'post'
            path: '/v1.0/teams/conversation/adaptivecard/poster/@{encodeURIComponent(\'Flow bot\')}/location/@{encodeURIComponent(\'Channel\')}'
            body: {
              recipient: {
                groupId: '@{decodeUriComponent(triggerOutputs()[\'relativePathParameters\'][\'groupId\'])}'
                channelId: '@{decodeUriComponent(triggerOutputs()[\'relativePathParameters\'][\'channelId\'])}'
              }
              messageBody: '@{string(triggerBody()?[\'attachments\']?[0]?[\'content\'])}'
            }
          }
        }
        Accepted: {
          type: 'Response'
          kind: 'Http'
          runAfter: {
            Post_card_in_channel: ['Succeeded']
          }
          inputs: { statusCode: 202 }
        }
        // The backend retries anything that is not 2xx (NOTIFY_DELIVERY_MAX_ATTEMPTS).
        Failed: {
          type: 'Response'
          kind: 'Http'
          runAfter: {
            Post_card_in_channel: ['Failed', 'TimedOut']
          }
          inputs: { statusCode: 502 }
        }
      }
      outputs: {}
    }
  }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

resource triggerUrl 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'teams-logicapp-url'
  properties: {
    value: listCallbackUrl('${workflow.id}/triggers/manual', '2019-05-01').value
    contentType: 'Replace {groupId} and {channelId} (URL-encoded) per Teams channel.'
  }
}

output workflowName string = workflow.name
output connectionName string = teams.name
