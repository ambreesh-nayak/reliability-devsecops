# Operator runbook

## 1. Protect the source

Require review and the verify check on main wherever the GitHub plan supports it. Review modifications to the workflow and Terraform separately. Leave AWS variables unset until the trust configuration is reviewed. The workflow runs on pull requests and pushes to main. Only a manual run on main can publish. The image scan fails on HIGH or CRITICAL findings including unfixed ones. Review reports, update the image or package and rerun. Check scanner logs if a database download or registry request fails. Never add credentials to the repository.

## 2. Prepare the AWS sandbox

EKS, EC2, interface endpoints, storage, logging and network traffic incur charges. Use a dedicated AWS account with a budget alert. Install Terraform 1.10+, AWS CLI v2, kubectl compatible with 1.35, Helm and GitHub CLI. Sign in to AWS with a short-lived operator session. The Terraform caller becomes the cluster administrator. Keep the same identity for deployment.

Configure the AWS IAM OIDC provider for https://token.actions.githubusercontent.com with audience sts.amazonaws.com once per account. Verify the [GitHub subject format](https://docs.github.com/en/actions/reference/security/oidc) for this repository. Trust is scoped to owner ambreesh-nayak, its numeric ID, this repository ID and main. For a fork or customized subject change the exact trust string before applying. Avoid wildcards.

```bash
aws sts get-caller-identity
export TF_VAR_repository_id=$(gh api repos/ambreesh-nayak/reliability-devsecops --jq .id)
account=$(aws sts get-caller-identity --query Account --output text)
export TF_VAR_github_provider_arn="arn:aws:iam::$account:oidc-provider/token.actions.githubusercontent.com"
read -rp 'Your private operator IPv4 address with /32 suffix: ' TF_VAR_operator_cidr
export TF_VAR_operator_cidr
terraform -chdir=infra init
terraform -chdir=infra validate
terraform -chdir=infra plan -out=review.tfplan
terraform -chdir=infra show review.tfplan
```

Review region ap-south-1, two nodes, routing, network policy support, account permissions and cost. The lab defaults to local state. Protect the machine, back up state securely, keep plan files private and commit the reviewed provider lock file. Use an encrypted versioned S3 backend with locking before collaborating. After approval:

```bash
terraform -chdir=infra apply review.tfplan
gh variable set PUBLISH_ROLE --body "$(terraform -chdir=infra output -raw publisher_role)"
gh variable set ECR_REPOSITORY --body "$(terraform -chdir=infra output -raw repository)"
```

## 3. Publish and deploy

The VPC has no Internet gateway route for workers. Use a corporate private connection or an operator instance in the VPC with AWS Systems Manager access. Provide routing and DNS resolution for the private EKS endpoint. Use the private source /32 seen by the API. The operator host and connectivity are prerequisites outside this stack. The cluster creator needs to be accessible from that host via a short-lived role session. Confirm kubectl access before deploying.

From GitHub Actions choose Verify and publish, Run workflow, main. Inspect evidence before promotion. Copy the exact scripts/deploy.sh command from the run summary and run from the repository root on the operator machine. Use one operator at a time. The script checks the registry against Terraform state and creates a temporary kubeconfig. It applies the namespace, network policy, service account, service and disruption budget, then deploys the image by SHA-256 digest. It checks the rollout and one forwarded service endpoint. Rollback covers the Deployment only. Review platform changes separately.

For routine inspection use a dedicated kubeconfig:

```bash
export KUBECONFIG="$HOME/.kube/budget-lab"
aws eks update-kubeconfig --region ap-south-1 --name budget
kubectl -n budget get pods,svc,pdb,networkpolicy
kubectl -n budget port-forward service/budget 18080:8080
# In another terminal
scripts/smoke.sh http://localhost:18080
```

## 4. Observe the service

Mirror chart images including hooks and sidecars into private ECR first. Prepare a values file with those image overrides and disable external dashboard downloads. Review rendered image references with helm template before installing. Configure internal alert delivery or an approved private relay.

```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm upgrade --install monitor prometheus-community/kube-prometheus-stack -n monitoring --create-namespace -f "$HOME/monitor-private-values.yaml" --wait
kubectl apply -f observability/prometheus.yaml
kubectl -n monitoring port-forward svc/monitor-grafana 3000:80
```

Access Grafana locally with the chart's generated admin credential. In Explore select Prometheus and graph `sum by (code) (rate(budget_http_requests_total{namespace="budget"}[5m]))`. Check the BudgetUnavailable rule in Prometheus. Configure Alertmanager receivers separately. If targets are absent, check the release label, service selectors, endpoints and monitoring namespace. Verify the VPC CNI network policy agent is running. The policy permits monitoring namespace traffic to port 8080 and blocks pod egress. Restrict membership of that namespace.

## 5. Recover and clean up

- **OIDC denied** — check the exact subject format, main ref, provider audience and role ARN. Never print tokens.
- **ImagePullBackOff** — compare the digest with ECR, node pull permissions and private endpoint reachability.
- **Readiness failure** — inspect `kubectl -n budget describe deployment budget`, pod events and logs. Check `kubectl -n budget rollout history deployment/budget` before any manual undo. If the first deployment failed, repair the cause and rerun.
- **Cleanup** — confirm the sandbox identity and context. Remove the monitoring resources and Helm release, then the application deployment and platform resources. Review ECR retention needs. Terraform intentionally refuses to remove a nonempty repository. Preserve required images and remove only disposable sandbox images before running `terraform -chdir=infra plan -destroy` and, after review, `terraform -chdir=infra destroy`. Verify billing resources and any retained volumes or logs. Leave shared OIDC infrastructure intact.
