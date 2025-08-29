terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
  required_version = ">= 1.0"
}

provider "aws" {
  region = var.aws_region
}

# Lambda function
resource "aws_lambda_function" "slack_bot" {
  filename         = "../dist/slack-bot.zip"
  function_name    = "slack-bot-analyzer-${var.environment}"
  role            = aws_iam_role.lambda_role.arn
  handler         = "lambda/handler.handler"
  runtime         = "nodejs18.x"
  timeout         = 60
  memory_size     = 1536
  
  source_code_hash = filebase64sha256("../dist/slack-bot.zip")

  environment {
    variables = {
      SLACK_BOT_TOKEN           = var.slack_bot_token
      SLACK_SIGNING_SECRET      = var.slack_signing_secret
      JIRA_BASE_URL            = var.jira_base_url
      JIRA_USERNAME            = var.jira_username
      JIRA_API_TOKEN           = var.jira_api_token
      DATADOG_API_KEY          = var.datadog_api_key
      DATADOG_APP_KEY          = var.datadog_app_key
      BEDROCK_MODEL_ID         = var.bedrock_model_id
      BEDROCK_MAX_TOKENS       = var.bedrock_max_tokens
      BEDROCK_TEMPERATURE      = var.bedrock_temperature
      ANALYSIS_CACHE_TABLE     = aws_dynamodb_table.analysis_cache.name
    }
  }

  depends_on = [
    aws_iam_role_policy_attachment.lambda_logs,
    aws_iam_role_policy_attachment.lambda_dynamodb,
    aws_iam_role_policy_attachment.lambda_bedrock,
    aws_cloudwatch_log_group.lambda_logs,
  ]

  tags = {
    Name        = "SlackBotAnalyzer"
    Environment = var.environment
    Project     = "xxx"
  }
}

# API Gateway
resource "aws_api_gateway_rest_api" "slack_api" {
  name = "slack-bot-api-${var.environment}"
  
  endpoint_configuration {
    types = ["REGIONAL"]
  }

  tags = {
    Name        = "SlackBotAPI"
    Environment = var.environment
  }
}

resource "aws_api_gateway_resource" "slack_events" {
  rest_api_id = aws_api_gateway_rest_api.slack_api.id
  parent_id   = aws_api_gateway_rest_api.slack_api.root_resource_id
  path_part   = "slack"
}

resource "aws_api_gateway_resource" "events" {
  rest_api_id = aws_api_gateway_rest_api.slack_api.id
  parent_id   = aws_api_gateway_resource.slack_events.id
  path_part   = "events"
}

resource "aws_api_gateway_method" "slack_post" {
  rest_api_id   = aws_api_gateway_rest_api.slack_api.id
  resource_id   = aws_api_gateway_resource.events.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "lambda_integration" {
  rest_api_id = aws_api_gateway_rest_api.slack_api.id
  resource_id = aws_api_gateway_resource.events.id
  http_method = aws_api_gateway_method.slack_post.http_method

  integration_http_method = "POST"
  type                   = "AWS_PROXY"
  uri                    = aws_lambda_function.slack_bot.invoke_arn
}

resource "aws_api_gateway_deployment" "slack_deployment" {
  depends_on = [
    aws_api_gateway_integration.lambda_integration,
  ]

  rest_api_id = aws_api_gateway_rest_api.slack_api.id
  stage_name  = var.environment

  lifecycle {
    create_before_destroy = true
  }
}

# Lambda permissions
resource "aws_lambda_permission" "allow_api_gateway" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.slack_bot.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.slack_api.execution_arn}/*/*"
}

# DynamoDB table for caching
resource "aws_dynamodb_table" "analysis_cache" {
  name           = "slack-bot-cache-${var.environment}"
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "ticketId"

  attribute {
    name = "ticketId"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  tags = {
    Name        = "SlackBotCache"
    Environment = var.environment
    Project     = "xxx"
  }
}

# IAM Role for Lambda
resource "aws_iam_role" "lambda_role" {
  name = "slack-bot-lambda-role-${var.environment}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
      }
    ]
  })

  tags = {
    Name        = "SlackBotLambdaRole"
    Environment = var.environment
  }
}

# IAM Policy for DynamoDB
resource "aws_iam_role_policy" "lambda_dynamodb" {
  name = "lambda-dynamodb-policy"
  role = aws_iam_role.lambda_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem"
        ]
        Resource = aws_dynamodb_table.analysis_cache.arn
      }
    ]
  })
}

# IAM Policy for Bedrock
resource "aws_iam_role_policy" "lambda_bedrock" {
  name = "lambda-bedrock-policy"
  role = aws_iam_role.lambda_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "bedrock:InvokeModel"
        ]
        Resource = [
          "arn:aws:bedrock:${var.aws_region}::foundation-model/anthropic.claude-*"
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_logs" {
  role       = aws_iam_role.lambda_role.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy_attachment" "lambda_dynamodb" {
  role       = aws_iam_role.lambda_role.name
  policy_arn = aws_iam_role_policy.lambda_dynamodb.arn
}

resource "aws_iam_role_policy_attachment" "lambda_bedrock" {
  role       = aws_iam_role.lambda_role.name
  policy_arn = aws_iam_role_policy.lambda_bedrock.arn
}

# CloudWatch Log Group
resource "aws_cloudwatch_log_group" "lambda_logs" {
  name              = "/aws/lambda/slack-bot-analyzer-${var.environment}"
  retention_in_days = 14

  tags = {
    Name        = "SlackBotLogs"
    Environment = var.environment
  }
}