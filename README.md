# Reliability API • DevSecOps on AWS

An SRE can use this stateless API to check a request-based service level objective (SLO) before a release. Given a measurement window with 10,000 requests, seven failures and a 99.9% target, the service reports **three failures remaining**. A negative result measures overspend. The default API never stores request data. An opt-in local lab adds a dashboard and an explicit “Calculate and save” path for synthetic snapshots.

## Try it in two minutes

Use Node.js 24.2+ (current 24 LTS recommended), npm, Bash and curl. No cloud account or runtime npm libraries needed.

```bash
npm ci --ignore-scripts
npm test
bash test/rollout.sh
npm start
```

In a second terminal run:

```bash
scripts/smoke.sh
curl -s http://localhost:8080/v1/budget -H 'Content-Type: application/json' \
  -d '{"total":10000,"failed":11,"targetBps":9990}'
curl -s http://localhost:8080/metrics
```

Expect remaining = -1 and meetsTarget = false. The POST body must be JSON up to 4096 bytes. Supply integers only. Total is 1 through 10 billion, failed is 0 through total, and targetBps is 1 through 10000. One basis point equals 0.01%. The service rounds the allowed failures down before comparison. HTTP 400 means malformed JSON, 413 means oversized, 415 means incorrect media type and 422 means invalid field values. The process listens on all interfaces. Use a trusted development network or the loopback-only Docker mapping below.

```bash
docker build -t budget:local .
docker run --rm --read-only --cap-drop ALL -p 127.0.0.1:8080:8080 budget:local
```

## Local three-tier lab

1. **Presentation:** a browser dashboard served by a dedicated HTTP process. It exposes only two same-origin API routes and listens on loopback port 8082.
2. **Application:** the existing Node.js API validates counts, calculates the error budget and forwards explicit saves. The original budget route stays stateless.
3. **Data:** a separate internal-only SQLite service stores the latest 200 synthetic snapshots in a named Docker volume. The dashboard cannot connect to that service directly.

```bash
docker compose up --build --wait
# Open http://127.0.0.1:8082 and click Calculate and save.
docker compose down
# docker compose down --volumes  # permanently deletes this lab's snapshots
```

Restart the stack to verify the saved window still appears. Use only synthetic aggregate counts; the local-only dashboard does not implement user accounts or TLS. The EKS deployment remains the stateless API only; do not expose the lab profile or use SQLite as a shared multi-instance production database.

The new integration test exercises separate HTTP tiers and checks that a saved result survives a storage service restart. It also verifies same-origin writes, validation, fail-closed persistence, and no save on the calculation-only path.

## Delivery architecture

```mermaid
flowchart TD
  A[Pull request or main] --> B[Tests and simulated failures]
  M[Manual main release] --> B
  B --> C[Gitleaks and Semgrep]
  C --> D[Terraform validation and Trivy]
  D --> E[Docker smoke test and image scan]
  E --> F[SBOM and findings]
  E -->|Manual main only| G[AWS OIDC and ECR]
  G -->|Operator selects digest| H[EKS rolling update]
  H --> I[Prometheus and Grafana]
  H -->|Failed verification on upgrade| J[Previous revision]
```

The verification job has read access. A separate publishing job obtains temporary AWS credentials and loads the scanned image artifact. The infrastructure grants that role ECR access and no cluster deployment rights. An operator runs the deployment from an allowed VPC-connected host. This separation keeps the cluster API off unrestricted runner networks. See [the runbook](RUNBOOK.md) for setup, incident response and cleanup.

## Portfolio demonstration

1. Show the boundary test and change the input from ten to eleven failures. Explain why a rounded availability display is unsuitable for a release decision.
2. Open the workflow and explain why a failing scanner prevents publishing. Inspect the CycloneDX inventory and the vulnerability report after a run.
3. Walk through test/rollout.sh. It replaces external commands with local stand-ins. A failed first install has no revision to restore. An upgrade can roll back and still return a failure to the operator.
4. Explain the difference between the SLO supplied by a caller and the health of this API. Its Prometheus endpoint measures HTTP response counts, including probes. It does not track a customer's historical availability.

## Scope

This is a portfolio implementation. Before production, validate all cloud resources in a sandbox, move state into locked encrypted remote storage, pin scanner and base images by reviewed digest, add signed provenance and admission verification, and configure on-call routing. Use separate accounts for staging and production. The isolated VPC needs a private administration path and mirrored third-party images. Add identity, TLS and rate limits before exposing the API outside the cluster.
