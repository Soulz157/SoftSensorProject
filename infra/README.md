# Azure infrastructure

One SoftSensor environment on Azure: subscription `CHEM-REPCO-SOFA`, resources in `CHEM-REPCO-AAS`, network in `CHEM-REPCO-NETWORK` (`VNET-REPCO`, `10.43.121.0/24`, peered to the SCG hub). Nothing has a public endpoint except the Logic App trigger, which needs a signed URL.

```
Users on the SCG network ──internal load balancer──> client (Next.js) ──> backend (NestJS)
                                                                          │
  Container Apps environment cae-softsensor (internal, own subnet):      │
    apps client · backend · python · serving, jobs trainer · ops         ▼
  PostgreSQL B1ms · Azure Managed Redis B0 · Blob · Key Vault   (private endpoints)
  backend ──ARM──> Container Apps job "trainer" (same environment)
  backend ──https──> Logic App ──Teams connector──> MS Teams channel
  backend ──SMTP──> mail relay
```

| Component         | Resource                                                                          | Notes                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Apps              | Container Apps `app-softsensor-{client,backend,python,serving}` in `cae-softsensor` | One replica each, always on. Pulled with each app's user-assigned identity (`id-softsensor-<app>`); secrets are Key Vault references. URL: `https://<app>.<environment default domain>` (deployment output `urls`). Moved off App Service when the subscription's App Service quota ran out. |
| Serving, isolated | Container App `app-softsensor-serving-imported`                                   | Same image as `serving`, started with `SERVING_MODE=imported`. The only app that loads models users uploaded: loading an uploaded pickle runs its author's code. `serving` refuses those models, this one refuses everything else, and the backend routes by algorithm to `SERVING_IMPORTED_API_URL` (and refuses with a 503 if it is empty). Its identity `id-softsensor-serving-imported` holds a role on the `serving-api-token` secret alone, not on the vault, and nothing on storage or the database. |
| Training          | `cae-softsensor`, job `caj-softsensor-trainer`                            | The backend starts one execution per train/score/batch/infer container (`CONTAINER_RUNTIME=aca`). Consumption profile: no cost while idle. |
| Migrations, smoke | job `caj-softsensor-ops`                                                      | Backend image, run by the pipeline from inside the VNet.                                                                                   |
| Database          | `psql-softsensor` (PostgreSQL 16, Burstable B1ms, 32 GB)                      |                                                                                                                                            |
| Queue             | `redis-softsensor` (Azure Managed Redis Balanced B0)                          | Azure Cache for Redis no longer accepts new caches. No eviction, non-clustered endpoint, as BullMQ needs.                                  |
| Object storage    | storage account, container `datasets`                                             | Replaces MinIO. Shared keys off; apps/python signs URLs with `id-softsensor-python`.                                                   |
| Secrets           | `kv-softsensor`                                                               | RBAC, private only. Written by the deployment through ARM.                                                                                 |
| Teams             | `logic-softsensor-teams` + connection `teams-softsensor`                  | See [MS Teams notifications](#ms-teams-notifications).                                                                                     |
| Logs              | `log-softsensor`                                                              | Container Apps logs only. Capped at 0.15 GB/day.                                                                                           |

### Subnets added to VNET-REPCO

| Subnet            | Prefix            | Use                          |
| ----------------- | ----------------- | ---------------------------- |
| `snet-aas-appsvc` | `10.43.121.0/26`  | Unused since the apps moved to Container Apps (was App Service VNet integration) |
| `snet-aas-pe`     | `10.43.121.64/27` | Private endpoints (4)        |
| `snet-aas-cae`    | `10.43.121.96/27` | Container Apps environment (apps and jobs) |

All three use `VNET-REPCO-NETWORK-route-01`, so egress goes through the hub firewall like the rest of the VNet. `10.43.121.128/25` stays free.

### Monthly cost (Southeast Asia retail, November 2026)

| Item                                         | USD                                                |
| -------------------------------------------- | -------------------------------------------------- |
| Container Apps, 4 apps × 1 replica (2.5 vCPU, 5 GiB in total) | ~40–60, estimate: check the pricing calculator     |
| PostgreSQL B1ms + 32 GB                      | 23.4                                               |
| Azure Managed Redis B0                       | 14.6                                               |
| 4 private endpoints                          | 29.2                                               |
| 5 private DNS zones                          | 2.5                                                |
| Container Registry Basic                     | 5.0                                                |
| Storage, Key Vault, Logic App, Log Analytics | ~5                                                 |
| Container Apps jobs                          | ~0 (within the monthly free grant at expected use) |
| **Total**                                    | **~120–140 ≈ 4,100–4,800 THB** (at 34 THB/USD), estimate |

## Before the first deploy

These need someone outside this repository.

1. **Container Apps quota.** The apps no longer need App Service (whose quota, B2 6 of 6, is what blocked them). Check Quotas → Container Apps for Southeast Asia has room for about 2.5 vCPU of apps plus the trainer's largest execution.
2. **SCG firewall** (`10.43.3.238`): the apps and the Container Apps environment send their internet traffic through it. Allow from `10.43.121.0/25`:
   - `login.microsoftonline.com`, `*.identity.azure.net` (sign-in, managed identity)
   - `*.logic.azure.com` (Teams notifications)
   - the SMTP relay on its port
   - for Container Apps: `mcr.microsoft.com`, `*.data.mcr.microsoft.com`, `<acr>.azurecr.io`, `*.blob.core.windows.net` (image layers), `management.azure.com`
   - the PI Web API server (`scgc-piwebapi.scg.com`) over the hub.
3. **DNS for users.** Users reach the client and backend through the environment's internal load balancer (deployment output `containerAppsStaticIp`) at `<app>.<containerAppsDomain>`. The deployment creates a private DNS zone named after that domain (`*` and `@` → the static IP) in `CHEM-REPCO-NETWORK`, linked to VNET-REPCO. The SCG DNS servers must resolve that domain through it: a conditional forwarder for `<containerAppsDomain>` to Azure DNS (`168.63.129.16`, from inside the VNet), or link the zone to the hub. The same applies to `privatelink.blob.core.windows.net` if users download dataset exports directly. If the hub already serves the privatelink zones, deploy with `CREATE_PRIVATE_DNS_ZONES=false`; if the SCG team creates the environment's zone themselves, `CREATE_ACA_DNS_ZONE=false`.

   The reverse direction needs DNS too: VNET-REPCO uses Azure DNS, which cannot resolve SCG internal names such as `scgc-piwebapi.scg.com` (the apps fail with `Name or service not known` even though the firewall is open). Each such host is listed in `onPremHosts` in `env/dev.bicepparam`, and the deployment gives it a private DNS zone named after the full host name, linked to VNET-REPCO. Never create a zone for a parent domain such as `scg.com`: it would hide every other name under it.
   Inbound: SCG clients must reach `snet-aas-cae` on TCP 443 (check any NSG on that subnet).
4. **Entra app registration** for sign-in: after the first deploy, add `<urls.client>/api/auth/callback/microsoft-entra-id` as a redirect URI (`urls.client` is a deployment output, `https://app-softsensor-client.<containerAppsDomain>`).

## Azure DevOps setup

1. **Service connection (managed identity).** Run `infra/scripts/bootstrap-deploy-identity.sh identity` as an Owner of both resource groups. It creates `id-softsensor-deploy` with:
   - `Contributor` on CHEM-REPCO-AAS
   - `Role Based Access Control Administrator` on CHEM-REPCO-AAS, limited by condition to AcrPull, Key Vault Secrets User, Storage Blob Data Owner and Contributor (the roles the template hands out)
   - `AcrPush` on CHEM-REPCO-AAS
   - `Network Contributor` on CHEM-REPCO-NETWORK

   Then create an Azure Resource Manager service connection named `chem-repco-sc-aas`, identity type **Managed identity**, with the values the script prints. Run `bootstrap-deploy-identity.sh federate '<issuer>' '<subject>'` with the issuer and subject the form shows, then verify and save.

2. **Variable group `softsensor`.**

   | Variable                                           | Example / note                                |
   | -------------------------------------------------- | --------------------------------------------- |
   | `RESOURCE_GROUP`                                   | `CHEM-REPCO-AAS`                              |
   | `STORAGE_ACCOUNT_NAME`                             | `stsoftsensor`                             |
   | `ACR_NAME`                                         | `acrsoftsensor`                            |
   | `KEY_VAULT_NAME`                                   | `kv-softsensor`                           |
   | `ENTRA_CLIENT_ID`                                  | sign-in app registration                      |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_FROM` | mail relay                                    |
   | `PI_SYS_USER`, `PI_API_SERVER`                     | PI Web API                                    |
   | `TEAMS_ALLOWED_CALLER_IPS`                         | optional, comma-separated firewall egress IPs |
   | `CREATE_PRIVATE_DNS_ZONES`                         | optional, `false` if the hub owns the zones   |
   | `CREATE_ACA_DNS_ZONE`                              | optional, `false` if the SCG team creates the Container Apps environment's zone |

   Secret variables (lock icon). The deployment copies them into Key Vault:

   | Secret                      | Key Vault name              | How to generate                                                                                                |
   | --------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------- |
   | `POSTGRES_ADMIN_PASSWORD`   | `postgres-admin-password`   | `openssl rand -base64 24`                                                                                      |
   | `JWT_ACCESS_SECRET`         | `jwt-access-secret`         | `openssl rand -base64 48`                                                                                      |
   | `JWT_REFRESH_SECRET`        | `jwt-refresh-secret`        | `openssl rand -base64 48`                                                                                      |
   | `AUTH_SECRET`               | `auth-secret`               | `openssl rand -base64 32`                                                                                      |
   | `DATASOURCE_ENCRYPTION_KEY` | `datasource-encryption-key` | `openssl rand -base64 32`. Never change it after first use: stored connection secrets would become unreadable. |
   | `SERVING_API_TOKEN`         | `serving-api-token`         | `openssl rand -hex 32`                                                                                         |
   | `ENTRA_CLIENT_SECRET`       | `entra-client-secret`       | from the app registration                                                                                      |
   | `PI_SYS_PASS`               | `pi-sys-pass`               | PI service account                                                                                             |
   | `SMTP_PASSWORD`             | `smtp-password`             | leave empty for an unauthenticated relay                                                                       |

   The deployment also writes `database-url`, `redis-url` and `teams-logicapp-url`, built inside Azure.

3. **Environment `softsensor`.** Add approvals there if releases should wait for a person.
4. **Pipeline** from `azure-pipelines.yml`. On the very first run the registry does not exist yet when Images pushes; let Infra finish, then run the pipeline again.

## Pipeline

```
PR:   CI ─┬─ Images (build only)
          └─ Infra (what-if)
Dev:  CI ─┬─ Images (build, push) ─┐
          └─ Infra (what-if, deploy)┴─ Release: migrate → switch images → smoke → roll back on failure
```

- Infra passes the images that are live, so an infrastructure change never releases code.
- Release resolves each tag to a digest, runs `prisma migrate deploy` in the ops job, points the trainer job and the four apps at the new digests, and smoke-tests every app from inside the VNet. A failed smoke restores the previous images; migrations stay (keep them backward compatible, see `docs/CICD.md`).
- Images change through ARM only (`az containerapp update`), which is why a Microsoft-hosted agent can release to apps with no public endpoint.
- The client image inlines `NEXT_PUBLIC_API_URL`, so its build reads the environment's default domain first (Infra runs before Images). If the environment were ever recreated, its domain changes: rebuild the client and update the Entra redirect URI and the SCG DNS forwarder.

## MS Teams notifications

1. After the first deploy, open the API connection `teams-softsensor` → **Edit API connection** → **Authorize**, sign in with the account that will post, **Save**.
2. The trigger URL is in Key Vault as `teams-logicapp-url`. It looks like
   `https://…logic.azure.com/…/triggers/manual/paths/invoke/teams/{groupId}/channels/{channelId}?…&sig=…`
3. In SoftSensor, create a notification channel of kind Teams with that URL, `{groupId}` replaced by the team id and `{channelId}` by the URL-encoded channel id (`19%3A…%40thread.tacv2`). Both are in the channel's "Get link to channel" URL.

The Logic App takes the same payload the backend already sends to a Teams Workflow, so one Logic App serves every channel, and nothing in the backend changes. E-mail stays on SMTP (`SMTP_*` settings on the backend app).

## Local development

Nothing changes: `CONTAINER_RUNTIME` defaults to `docker`, `STORAGE_BACKEND` to `minio`. To run the Python service against a dev storage account from a laptop, the account needs public access with an IP rule, which this template does not set up for `dev` any more.

### Isolated serving for uploaded models

`app-softsensor-serving-imported` is deployed with the other apps and needs no extra image or pipeline step: it takes the image the `serving` app currently runs. After a new serving image is released, an infra deploy brings both apps to it.

What isolates it, and what does not:

- **Identity.** Its own managed identity, with a role on the `serving-api-token` secret only (`scopeSecretAccessToListed` in `modules/containerapp.bicep`). The other apps keep the vault-wide role they have always had.
- **Credentials.** No database URL and no storage credentials: the model file arrives over a presigned URL and its descriptor comes from the backend.
- **Not isolated by this template.** Container Apps has no per-app egress policy and no read-only root filesystem setting here, so the app can still reach whatever the hub firewall lets the environment reach, and it can write inside its container. Tightening either needs a network rule or a platform feature outside this template; until then the approval gate (an administrator approves each file before it can be served) is what stands between an uploaded file and this process.
