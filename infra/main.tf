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
    error_message = "Supply the operator's public IPv4 address with /32."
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
  public_subnets  = ["10.42.10.0/24", "10.42.11.0/24"]
  enable_nat_gateway   = true
  single_nat_gateway   = true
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
  endpoint_public_access                   = true
  endpoint_public_access_cidrs             = [var.operator_cidr]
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
  depends_on = [module.network]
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
