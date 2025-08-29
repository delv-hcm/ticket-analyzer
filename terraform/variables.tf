variable "aws_region" {
  description = "AWS region"
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Environment name"
  type        = string
  default     = "prod"
}

# Sensitive variables - set via environment or terraform.tfvars
variable "slack_bot_token" {
  description = "Slack Bot Token"
  type        = string
  sensitive   = true
}

variable "slack_signing_secret" {
  description = "Slack Signing Secret"
  type        = string
  sensitive   = true
}

variable "jira_base_url" {
  description = "Jira Base URL"
  type        = string
}

variable "jira_username" {
  description = "Jira Username"
  type        = string
}

variable "jira_api_token" {
  description = "Jira API Token"
  type        = string
  sensitive   = true
}

variable "datadog_api_key" {
  description = "Datadog API Key"
  type        = string
  sensitive   = true
}

variable "datadog_app_key" {
  description = "Datadog Application Key"
  type        = string
  sensitive   = true
}

variable "bedrock_model_id" {
  description = "AWS Bedrock Model ID"
  type        = string
  default     = "anthropic.claude-4-20250514-v1:0"
}

variable "bedrock_max_tokens" {
  description = "Maximum tokens for Bedrock model"
  type        = string
  default     = "4000"
}

variable "bedrock_temperature" {
  description = "Temperature setting for Bedrock model"
  type        = string
  default     = "0.2"
}