terraform {
  required_version = ">= 1.10.0, < 2.0.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

variable "operator_cidr" {
  type = string
  validation {
    condition     = can(cidrnetmask(var.operator_cidr)) && endswith(var.operator_cidr, "/32")
    error_message = "Supply the operator's VPC-connected private IPv4 address with /32."
  }
}

variable "github_provider_arn" {
  type        = string
  description = "Existing IAM OIDC provider for token.actions.githubusercontent.com in this account"
}

provider "aws" {
  region = "ap-south-1"
  default_tags {
    tags = { Project = "reliability-devsecops" }
  }
}

module "network" {
  source          = "terraform-aws-modules/vpc/aws"
  version         = "6.0.1"
  name            = "budget"
  cidr            = "10.42.0.0/16"
  azs             = ["ap-south-1a", "ap-south-1b"]
  private_subnets = ["10.42.0.0/24", "10.42.1.0/24"]
  public_subnets  = []
  enable_nat_gateway   = false
  enable_dns_support   = true
  enable_dns_hostnames = true
}

module "eks" {
  source                                   = "terraform-aws-modules/eks/aws"
  version                                  = "21.24.2"
  name                                     = "budget"
  kubernetes_version                       = "1.35"
  vpc_id                                   = module.network.vpc_id
  subnet_ids                               = module.network.private_subnets
  endpoint_private_access                  = true
  endpoint_public_access                   = false
  node_security_group_enable_recommended_rules = false
  security_group_additional_rules = {
    operator = {
      description = "Private administration host"
      type        = "ingress"
      protocol    = "tcp"
      from_port   = 443
      to_port     = 443
      cidr_blocks = [var.operator_cidr]
    }
  }
  node_security_group_additional_rules = {
    internal = {
      description = "Pod and node traffic"
      type        = "ingress"
      protocol    = "-1"
      from_port   = 0
      to_port     = 0
      self        = true
    }
    webhooks = {
      description                   = "Control plane webhooks"
      type                          = "ingress"
      protocol                      = "tcp"
      from_port                     = 443
      to_port                       = 9443
      source_cluster_security_group = true
    }
    private = {
      description = "VPC traffic including private API endpoints"
      type        = "egress"
      protocol    = "-1"
      from_port   = 0
      to_port     = 0
      cidr_blocks = ["10.42.0.0/16"]
    }
    layers = {
      description     = "ECR image layers via S3"
      type            = "egress"
      protocol        = "tcp"
      from_port       = 443
      to_port         = 443
      prefix_list_ids = [aws_vpc_endpoint.s3.prefix_list_id]
    }
  }
  enable_cluster_creator_admin_permissions = true
  addons = {
    coredns    = {}
    kube-proxy = {}
    vpc-cni = {
      before_compute       = true
      configuration_values = jsonencode({ enableNetworkPolicy = "true" })
    }
  }
  eks_managed_node_groups = {
    workers = {
      instance_types = ["t3.medium"]
      min_size       = 2
      desired_size   = 2
      max_size       = 4
    }
  }
  depends_on = [module.network, aws_vpc_endpoint.services]
}

resource "aws_ecr_repository" "api" {
  name                 = "budget-api"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
  encryption_configuration {
    encryption_type = "KMS"
  }
}

resource "aws_iam_role" "publisher" {
  name = "budget-image-publisher"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = var.github_provider_arn }
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "repo:ambreesh-nayak@195434460/reliability-devsecops@${var.repository_id}:ref:refs/heads/main"
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "publish" {
  role = aws_iam_role.publisher.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      {
        Effect   = "Allow"
        Resource = aws_ecr_repository.api.arn
        Action = [
          "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload",
          "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage",
          "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:DescribeImages"
        ]
      }
    ]
  })
}

output "publisher_role" {
  value = aws_iam_role.publisher.arn
}
output "repository" {
  value = aws_ecr_repository.api.repository_url
}

variable "repository_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]+$", var.repository_id))
    error_message = "Use the GitHub numeric repository ID."
  }
}

resource "aws_vpc_endpoint" "s3" {
  vpc_id          = module.network.vpc_id
  service_name    = "com.amazonaws.ap-south-1.s3"
  route_table_ids = module.network.private_route_table_ids
}

resource "aws_security_group" "endpoints" {
  name        = "budget-private-services"
  description = "HTTPS from the budget VPC"
  vpc_id      = module.network.vpc_id
  ingress {
    description = "Private AWS API clients"
    protocol    = "tcp"
    from_port   = 443
    to_port     = 443
    cidr_blocks = ["10.42.0.0/16"]
  }
}

resource "aws_vpc_endpoint" "services" {
  for_each = toset([
    "ecr.api", "ecr.dkr", "ec2", "sts", "eks", "eks-auth",
    "logs", "ssm", "ssmmessages", "autoscaling"
  ])
  vpc_id              = module.network.vpc_id
  service_name        = "com.amazonaws.ap-south-1.${each.key}"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true
  subnet_ids          = module.network.private_subnets
  security_group_ids  = [aws_security_group.endpoints.id]
}
