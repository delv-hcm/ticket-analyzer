output "api_gateway_url" {
  description = "API Gateway URL for Slack events"
  value       = "${aws_api_gateway_deployment.slack_deployment.invoke_url}/slack/events"
}

output "lambda_function_name" {
  description = "Lambda function name"
  value       = aws_lambda_function.slack_bot.function_name
}

output "lambda_function_arn" {
  description = "Lambda function ARN"
  value       = aws_lambda_function.slack_bot.arn
}

output "dynamodb_table_name" {
  description = "DynamoDB table name"
  value       = aws_dynamodb_table.analysis_cache.name
}

output "cloudwatch_log_group" {
  description = "CloudWatch log group name"
  value       = aws_cloudwatch_log_group.lambda_logs.name
}