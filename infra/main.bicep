// Azure resources for the task planner, deployed into one resource group by
// .github/workflows/deploy.yml (see infra/README.md for the one-time setup).
//
// Shape: one Container App with two containers, nginx (the only one with ingress) and the API
// behind it on localhost, so the browser sees a single origin exactly as with docker compose:
// SameSite=Lax session cookies, the Origin checks and the WebSocket proxying all work unchanged.
// PostgreSQL is a Flexible Server; a scheduled job deletes expired demo accounts.
//
// Sizes are chosen to stay inside the free amounts (Container Apps' monthly grant; one B1MS
// server for the first 12 months). Nothing here is on by default that would cost more.

targetScope = 'resourceGroup'

@description('Region for every resource.')
param location string = resourceGroup().location

@description('Short lowercase name used for resource names; also the app\'s hostname prefix.')
@minLength(3)
@maxLength(20)
param name string = 'taskplanner'

@description('Image tag to deploy: the commit SHA that CI tested and published. The migrate job runs it.')
param imageTag string

@description('Image tag for the app and the cleanup job. The deploy workflow passes the running tag first (so only the migrate job changes), runs the migrations, then deploys again with imageTag.')
param appImageTag string = imageTag

@description('Image name prefix on GitHub Container Registry; -api and -web are appended.')
param imageRepository string = 'ghcr.io/rnm35/task-planner'

@description('Better Auth signing secret (32+ characters).')
@secure()
@minLength(32)
param authSecret string

@description('PostgreSQL administrator login.')
param postgresAdminLogin string = 'taskplanner'

@description('PostgreSQL administrator password. Letters and digits only: it goes into a URL.')
@secure()
@minLength(16)
param postgresAdminPassword string

@description('Resend API key; leave empty to keep emails in the logs (EMAIL_TRANSPORT=console).')
@secure()
param resendApiKey string = ''

@description('From address for emails, on a domain verified in Resend (only used with a key).')
param emailFrom string = 'Task Planner <no-reply@localhost>'

@description('Where alerts are emailed (server errors, container restarts). Empty: no alerts are created.')
@secure()
param alertEmail string = ''

// 1 by default: a scale from zero measured 27-32 s (8-9 Dec 2026), mostly the platform starting a
// replica and the API loading on 0.25 vCPU, which is too long for a link someone clicks once.
// One idle replica costs roughly $14 a month at UK South list prices (infra/README.md, Costs).
@description('0: scale to zero when idle (free, but the first visit waits ~30 s). 1: always one replica.')
@minValue(0)
@maxValue(1)
param minReplicas int = 1

var migrateImage = '${imageRepository}-api:${imageTag}'
var apiImage = '${imageRepository}-api:${appImageTag}'
var webImage = '${imageRepository}-web:${appImageTag}'
var databaseName = 'taskplanner'
var useResend = !empty(resendApiKey)

// ---------------------------------------------------------------------------------------------
// Logs. A daily ingestion cap keeps a log flood from turning into a bill.

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${name}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: json('0.15') }
  }
}

resource environment 'Microsoft.App/managedEnvironments@2025-01-01' = {
  name: '${name}-env'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
  }
}

// ---------------------------------------------------------------------------------------------
// PostgreSQL. Public endpoint with TLS required and only Azure-hosted callers allowed through the
// firewall; private networking would need a private DNS zone, which isn't free. The realtime
// listener uses LISTEN, so the API connects directly on 5432 (not through the built-in pooler).

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2025-08-01' = {
  // Server names are global DNS names, hence the suffix.
  name: '${name}-pg-${uniqueString(resourceGroup().id)}'
  location: location
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  properties: {
    version: '18'
    administratorLogin: postgresAdminLogin
    administratorLoginPassword: postgresAdminPassword
    authConfig: { passwordAuth: 'Enabled', activeDirectoryAuth: 'Disabled' }
    storage: { storageSizeGB: 32, autoGrow: 'Disabled' }
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
    network: { publicNetworkAccess: 'Enabled' }
  }
}

// 0.0.0.0 to 0.0.0.0 is Azure's convention for "any Azure-hosted address". Container Apps on the
// Consumption plan have no fixed outbound address to allow instead.
resource postgresAllowAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2025-08-01' = {
  parent: postgres
  name: 'AllowAzureServices'
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2025-08-01' = {
  parent: postgres
  name: databaseName
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
}

// verify-full: encrypted, and the server's certificate (a public CA) is checked against its name.
var databaseUrl = 'postgres://${postgresAdminLogin}:${postgresAdminPassword}@${postgres.properties.fullyQualifiedDomainName}:5432/${databaseName}?sslmode=verify-full'

// ---------------------------------------------------------------------------------------------
// The app.

var appOrigin = 'https://${name}.${environment.properties.defaultDomain}'

var secrets = concat(
  [
    { name: 'database-url', value: databaseUrl }
    { name: 'auth-secret', value: authSecret }
  ],
  useResend ? [{ name: 'resend-api-key', value: resendApiKey }] : []
)

var databaseUrlEnv = [{ name: 'DATABASE_URL', secretRef: 'database-url' }]

var apiEnv = concat(databaseUrlEnv, [
  { name: 'NODE_ENV', value: 'production' }
  { name: 'PORT', value: '3000' }
  { name: 'AUTH_SECRET', secretRef: 'auth-secret' }
  { name: 'APP_ORIGIN', value: appOrigin }
  // The ingress appends the client's address to X-Forwarded-For, then nginx appends the
  // ingress's: two hops to believe, and nothing further left (a client can't forge its way in).
  { name: 'TRUST_PROXY', value: '2' }
  { name: 'RATE_LIMIT_ENABLED', value: 'true' }
  { name: 'LOG_LEVEL', value: 'info' }
  { name: 'EMAIL_TRANSPORT', value: useResend ? 'resend' : 'console' }
  // Without a Resend key this is a demo deployment: the API refuses console email in production
  // unless told explicitly, so say so. Sign-up links then only appear in the logs.
  { name: 'ALLOW_CONSOLE_EMAIL', value: useResend ? 'false' : 'true' }
  { name: 'EMAIL_FROM', value: emailFrom }
], useResend ? [{ name: 'RESEND_API_KEY', secretRef: 'resend-api-key' }] : [])

resource app 'Microsoft.App/containerApps@2025-01-01' = {
  name: name
  location: location
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      // A new revision replaces the old one only once it is running and ready, so a failed
      // migration or a crashing image leaves the previous version serving.
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        // auto: HTTP/1.1 with WebSocket upgrades (live board updates) or HTTP/2.
        transport: 'auto'
        allowInsecure: false
      }
      secrets: secrets
    }
    template: {
      containers: [
        {
          name: 'web'
          image: webImage
          env: [{ name: 'API_UPSTREAM', value: 'localhost:3000' }]
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          probes: [
            { type: 'Liveness', httpGet: { path: '/', port: 8080 } }
          ]
        }
        {
          name: 'api'
          image: apiImage
          env: apiEnv
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          probes: [
            // A 3 s timeout, not the 1 s default: on 0.25 vCPU /healthz once took longer than 1 s
            // while the API was serving normally, and enough misses in a row restart the container.
            {
              type: 'Liveness'
              httpGet: { path: '/healthz', port: 3000 }
              timeoutSeconds: 3
              failureThreshold: 3
            }
            // Not ready until the database answers, so no traffic reaches a replica that can't serve it.
            // Checked every second (the default waits several between checks), because after a scale
            // from zero the first visitor's request is held until this passes. The 3 s timeout and 5
            // failures give a slow /readyz on 0.25 vCPU some room before a running replica is pulled.
            {
              type: 'Readiness'
              httpGet: { path: '/readyz', port: 3000 }
              initialDelaySeconds: 1
              periodSeconds: 1
              timeoutSeconds: 3
              failureThreshold: 5
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        // Two replicas exercise the multi-instance path (LISTEN/NOTIFY fan-out, shared presence).
        maxReplicas: 2
        rules: [{ name: 'http', http: { metadata: { concurrentRequests: '50' } } }]
      }
    }
  }
  dependsOn: [database, postgresAllowAzure]
}

// Database migrations, started by the deploy workflow before the app moves to the new image.
// A job rather than an init container in the app: an init container ran in every new replica,
// adding its start-up to every scale from zero. Migrations are idempotent and serialised with an
// advisory lock (src/db/migrate.ts). Schema changes must keep working with the previous app
// version, which still serves while they run.
resource migrate 'Microsoft.App/jobs@2025-01-01' = {
  name: '${name}-migrate'
  location: location
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      replicaTimeout: 600
      replicaRetryLimit: 0
      secrets: [{ name: 'database-url', value: databaseUrl }]
    }
    template: {
      containers: [
        {
          name: 'migrate'
          image: migrateImage
          command: ['node', 'dist/migrate.js']
          env: databaseUrlEnv
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
        }
      ]
    }
  }
  dependsOn: [database, postgresAllowAzure]
}

// Nightly: delete expired demo accounts and old rate-limit records (`pnpm db:cleanup`).
resource cleanup 'Microsoft.App/jobs@2025-01-01' = {
  name: '${name}-cleanup'
  location: location
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Schedule'
      scheduleTriggerConfig: { cronExpression: '0 3 * * *', parallelism: 1, replicaCompletionCount: 1 }
      replicaTimeout: 300
      replicaRetryLimit: 1
      secrets: [{ name: 'database-url', value: databaseUrl }]
    }
    template: {
      containers: [
        {
          name: 'cleanup'
          image: apiImage
          command: ['node', 'dist/cleanup.js']
          env: databaseUrlEnv
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
        }
      ]
    }
  }
  dependsOn: [database, postgresAllowAzure]
}

// Alerts: free metric alerts (the first 10 monitored metric time series a month cost nothing;
// each rule below watches one) emailing through one action group (1,000 emails a month free).
// Uptime is checked from outside by .github/workflows/uptime.yml, which is free in a public repo;
// an Azure availability test would cost per run. Created only when alertEmail is set.
var alertsEnabled = !empty(alertEmail)

resource alertEmails 'Microsoft.Insights/actionGroups@2023-01-01' = if (alertsEnabled) {
  name: '${name}-alerts'
  location: 'global'
  properties: {
    groupShortName: 'tp-alerts'
    enabled: true
    emailReceivers: [{ name: 'owner', emailAddress: alertEmail, useCommonAlertSchema: true }]
  }
}

// Any 5xx response from the app in a 15-minute window. The API answers expected failures with
// 4xx, so a 5xx means a bug, a database outage, or a replica that can't serve.
resource serverErrorsAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = if (alertsEnabled) {
  name: '${name}-server-errors'
  location: 'global'
  properties: {
    description: 'The task planner answered with a 5xx status. Check the API logs (infra/README.md).'
    severity: 1
    enabled: true
    scopes: [app.id]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT15M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'server-errors'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'Requests'
          dimensions: [{ name: 'statusCodeCategory', operator: 'Include', values: ['5xx'] }]
          operator: 'GreaterThan'
          threshold: 0
          timeAggregation: 'Total'
        }
      ]
    }
    actions: [{ actionGroupId: alertEmails.id }]
  }
}

// A container restarted: a crash, or a failed liveness probe (the API stopped answering).
resource restartsAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = if (alertsEnabled) {
  name: '${name}-restarts'
  location: 'global'
  properties: {
    description: 'A task planner container restarted. Check the system and API logs (infra/README.md).'
    severity: 2
    enabled: true
    scopes: [app.id]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT15M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'restarts'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'RestartCount'
          operator: 'GreaterThan'
          threshold: 0
          timeAggregation: 'Total'
        }
      ]
    }
    actions: [{ actionGroupId: alertEmails.id }]
  }
}

output appUrl string = appOrigin
output appFqdn string = app.properties.configuration.ingress.fqdn
output postgresHost string = postgres.properties.fullyQualifiedDomainName
