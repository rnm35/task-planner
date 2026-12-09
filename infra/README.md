# Deploying to Azure

`main.bicep` describes everything the app runs on in Azure. `.github/workflows/deploy.yml` applies
it after CI passes on `main`, with the images CI has just tested, pinned by commit SHA.

| Resource                                 | What for                                                                               |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| Container App `taskplanner`              | nginx (ingress on 8080) and the API (localhost:3000) together: one origin, as locally  |
| Container Apps job `taskplanner-migrate` | applies migrations; the deploy runs it before the app moves to the new image           |
| Container Apps job `taskplanner-cleanup` | nightly `node dist/cleanup.js`: expired demo accounts, old rate-limit records          |
| Container Apps environment (Consumption) | runs the app and the job; logs go to the workspace below                               |
| Log Analytics workspace                  | container logs, with a daily ingestion cap of 0.15 GB                                  |
| PostgreSQL Flexible Server, B1MS, PG 18  | the database (32 GB, 7-day backups, TLS required, firewall: Azure-hosted callers only) |

The deploy workflow does nothing until the setup below has been done.

## One-time setup

Run these in **Azure Cloud Shell (Bash)** in the portal, signed in to the subscription you want
to use. Replace the region if you prefer another one.

```bash
# 1. Resource providers the template uses (once per subscription).
for ns in Microsoft.App Microsoft.OperationalInsights Microsoft.DBforPostgreSQL Microsoft.Insights; do
  az provider register --namespace "$ns" --wait
done

# 2. The resource group everything goes into.
az group create --name rg-taskplanner --location uksouth

# 3. An identity for GitHub Actions, allowed to manage that resource group only, that signs in
#    with GitHub's OIDC tokens for this repository's "production" environment (no secret).
appId=$(az ad app create --display-name github-task-planner-deploy --query appId --output tsv)
az ad sp create --id "$appId"
az ad app federated-credential create --id "$appId" --parameters '{
  "name": "github-production",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:rnm35/task-planner:environment:production",
  "audiences": ["api://AzureADTokenExchange"]
}'
az role assignment create --assignee "$appId" --role Contributor \
  --scope "$(az group show --name rg-taskplanner --query id --output tsv)"

# 4. The three IDs GitHub needs (none of them is a secret, but keep them in secrets anyway).
echo "AZURE_CLIENT_ID=$appId"
az account show --query '{AZURE_TENANT_ID: tenantId, AZURE_SUBSCRIPTION_ID: id}' --output yaml
```

Then, in GitHub (**Settings → Environments → New environment**, name `production`), add these
**environment secrets**:

| Secret                    | Value                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AZURE_CLIENT_ID`         | from step 4                                                                                                                                                                                |
| `AZURE_TENANT_ID`         | from step 4                                                                                                                                                                                |
| `AZURE_SUBSCRIPTION_ID`   | from step 4                                                                                                                                                                                |
| `AUTH_SECRET`             | `openssl rand -base64 48`                                                                                                                                                                  |
| `POSTGRES_ADMIN_PASSWORD` | `openssl rand -hex 24` (letters and digits only: it goes into a URL)                                                                                                                       |
| `RESEND_API_KEY`          | optional; without it the app runs as a demo (`ALLOW_CONSOLE_EMAIL=true`): emails and their links only go to the API's log, so sign-up can't be confirmed and visitors use the demo account |
| `ALERT_EMAIL`             | optional; where alerts are emailed (5xx responses, container restarts). Without it no alerts are created                                                                                   |

Optionally, under the same environment, add yourself as a **required reviewer** so each deploy
waits for your approval.

Last, add a **repository variable** (**Settings → Secrets and variables → Actions → Variables**;
a repository variable, not an environment one, because the workflow checks it before it picks
the environment): `AZURE_RESOURCE_GROUP` = `rg-taskplanner`. Optionally also `EMAIL_FROM`, an
address on a domain verified in Resend.

Also worth doing once: a **budget** on the subscription (Cost Management → Budgets), e.g. £5 a
month with email alerts at 50% and 100%. Budgets alert; they don't stop spending.

## Deploying

- Automatically: every push to `main` whose CI passes deploys that commit.
- By hand: **Actions → Deploy → Run workflow**, optionally with a commit SHA whose images are on
  GHCR (to roll back, deploy an earlier SHA; migrations only ever move forward, so the older
  code must work with the newer schema).

The workflow previews the changes (`what-if`), deploys, waits until the new revision is running
and ready (its migrations have finished and the API's `/readyz` answers), then checks the site
and that `/api/v1/me` answers 401 without a session. The first deploy takes longer: creating the
PostgreSQL server alone takes several minutes.

## Monitoring

All free (see Costs):

- **Uptime**: `.github/workflows/uptime.yml` runs every 15 minutes from GitHub and checks that the
  page loads and the API answers. After three failed tries 20 s apart the run fails, and GitHub
  emails whoever last changed the schedule. GitHub can start scheduled runs a few minutes late,
  and turns them off after 60 days without a commit (it emails first).
- **Alerts** (when `ALERT_EMAIL` is set): Azure metric alerts email that address if the app
  answers with any 5xx status, or a container restarts, within a 15-minute window. They clear
  themselves when the next window is quiet.
- **Logs**: the API's JSON logs and the platform's events go to the Log Analytics workspace
  (capped at 0.15 GB a day). From Cloud Shell:

  ```bash
  az containerapp logs show -g rg-taskplanner -n taskplanner --container api --tail 100
  az containerapp logs show -g rg-taskplanner -n taskplanner --type system --format json --tail 60
  ```

There is no tracing (Application Insights SDK) on purpose: its background exports, especially
live metrics, could keep the always-on replica above the ~0.01 vCPU threshold below which Azure
bills it at the much cheaper idle rate.

## Costs

Sized for the free amounts, as listed on Azure's free services page (read 8 Dec 2026):
Container Apps' monthly grant (180,000 vCPU-seconds, 360,000 GiB-seconds, 2 million requests;
the app uses 0.5 vCPU and 1 GiB per replica while running, 0 when scaled to zero) and one B1MS
PostgreSQL server for the first 12 months of a new account. After that the server is charged;
pointing `DATABASE_URL` at another PostgreSQL (e.g. Neon) is the alternative.

**Always on (`minReplicas=1`, the default).** Scaling to zero is free, but the first request
after a quiet spell took 27-32 s (measured 8-9 Dec 2026: about 15 s of the platform scheduling
the replica, pulling images and preparing it, then the API loading on 0.25 vCPU and passing its
readiness check). So one replica stays running. Azure bills a running replica at an idle rate
while it isn't starting, serving requests or using more than ~0.01 vCPU. At the UK South
Consumption list prices (Azure retail prices API, read 9 Dec 2026, USD: vCPU $0.000034/s active,
$0.000004/s idle; memory $0.000004 per GiB-second either way), 0.5 vCPU and 1 GiB idle for a
month (~2.63 M seconds) after the free grant is about $4.54 + $9.07, roughly **$14 a month**, plus
about $0.05 for each hour of real use. If the API never counted as idle it would be about $48:
check Cost Management after a few days to see which. Set `minReplicas=0` to go back to free.

**Monitoring is free**: the uptime workflow runs on GitHub (free for public repositories); the two
metric alerts are within the first 10 monitored metric time series a month that Azure doesn't
charge for, and the first 1,000 alert emails a month are free (Azure retail prices API, read
9 Dec 2026). For comparison, an Azure standard availability test is $0.000625 a run: about $1.83
a month every 15 minutes from one location.
