# AWS Bedrock Enhanced Slack Bot Setup Guide

## Quick Start Deployment

### 1. Environment Setup
```bash
# Copy the example environment file
cp .env.example .env

# Edit with your actual values
nano .env
```

### 2. AWS Bedrock Model Access

**CRITICAL**: You must enable Bedrock model access before deployment.

1. **Go to AWS Console** → Bedrock → Model access
2. **Request access** to Anthropic Claude models:
   - `anthropic.claude-3-sonnet-20240229-v1:0` (recommended)
   - `anthropic.claude-3-haiku-20240307-v1:0` (faster/cheaper)
   - `anthropic.claude-3-opus-20240229-v1:0` (most capable)

3. **Wait for approval** (typically 24-48 hours for first-time requests)

4. **Verify access**:
   ```bash
   aws bedrock list-foundation-models --region us-east-1 --query 'modelSummaries[?contains(modelId, `anthropic`)]'
   ```

### 3. Slack App Setup

1. **Create new Slack app** at https://api.slack.com/apps
2. **App Manifest** (copy this JSON):
   ```json
   {
     "display_information": {
       "name": "Jira Ticket Analyzer",
       "description": "AI-powered Jira ticket analysis with Datadog integration",
       "background_color": "#2c3e50"
     },
     "features": {
       "bot_user": {
         "display_name": "Jira Analyzer",
         "always_online": true
       },
       "slash_commands": [
         {
           "command": "/analyze-ticket",
           "description": "Analyze Jira ticket with AI insights",
           "usage_hint": "PROJ-123"
         },
         {
           "command": "/search-logs",
           "description": "Search Datadog logs",
           "usage_hint": "error database"
         }
       ]
     },
     "oauth_config": {
       "scopes": {
         "bot": [
           "app_mentions:read",
           "chat:write",
           "commands",
           "im:history",
           "im:read",
           "im:write"
         ]
       }
     },
     "settings": {
       "event_subscriptions": {
         "bot_events": [
           "app_mention",
           "message.im"
         ]
       },
       "interactivity": {
         "is_enabled": true
       },
       "org_deploy_enabled": false,
       "socket_mode_enabled": false,
       "token_rotation_enabled": false
     }
   }
   ```

3. **Get tokens**:
   - Bot Token: `xoxb-...` (OAuth & Permissions)
   - Signing Secret: (Basic Information)

### 4. Deploy to AWS

```bash
# Make scripts executable
chmod +x scripts/*.sh

# Install Serverless Framework
npm install -g serverless

# Deploy
./scripts/deploy.sh prod us-east-1
```

### 5. Configure Slack Webhook

1. **Copy API Gateway URL** from deployment output
2. **Update Slack app**:
   - Go to Interactivity & Shortcuts
   - Set Request URL to: `https://your-api-gateway-url/slack/events`
   - Go to Slash Commands
   - Update both commands with the same URL

### 6. Test the Bot

```bash
# In Slack
/analyze-ticket TEST-123
```

## Advanced Configuration

### Bedrock Model Comparison

| Model | Best For | Tokens/$ | Speed | Context |
|-------|----------|----------|--------|---------|
| Claude 3 Haiku | Quick responses | High | Fast | 200K |
| Claude 3 Sonnet | Production use | Medium | Medium | 200K |
| Claude 3 Opus | Complex analysis | Low | Slow | 200K |

### Performance Tuning

**Lambda Configuration**:
```yaml
# serverless.yml
provider:
  timeout: 30        # Bedrock can take 10-20s
  memorySize: 1024   # More memory = faster processing
```

**Cache Settings**:
```javascript
// Adjust cache TTL in handler.js
const ttl = Math.floor(Date.now() / 1000) + (45 * 60); // 45 minutes
```

### Cost Monitoring

**Set up billing alerts**:
```bash
aws budgets create-budget --account-id YOUR_ACCOUNT_ID --budget '{
  "BudgetName": "SlackBotBedrock",
  "BudgetLimit": {"Amount": "100", "Unit": "USD"},
  "TimeUnit": "MONTHLY",
  "BudgetType": "COST"
}'
```

**Monitor usage**:
- CloudWatch → Bedrock metrics
- Cost Explorer → Bedrock service costs
- Lambda → Duration and invocation metrics

## Troubleshooting

### Common Deployment Issues

**1. Bedrock Access Denied**
```
Error: AccessDeniedException: Your account is not authorized to invoke this model
```
**Solution**: Request model access in AWS Console → Bedrock → Model access

**2. Slack Verification Failed**
```
Error: Invalid signature
```
**Solution**: Check SLACK_SIGNING_SECRET environment variable

**3. Lambda Timeout**
```
Error: Task timed out after 30.00 seconds
```
**Solution**: Increase timeout in serverless.yml or optimize queries

**4. DynamoDB Access Denied**
```
Error: User is not authorized to perform: dynamodb:PutItem
```
**Solution**: Check IAM permissions in serverless.yml

### Debugging Commands

```bash
# View real-time logs
serverless logs -f slackBot --tail --stage prod

# Test Lambda locally
serverless invoke local -f slackBot --data '{
  "body": "{\"type\":\"url_verification\",\"challenge\":\"test\"}"
}'

# Check AWS resources
aws lambda list-functions --query 'Functions[?contains(FunctionName, `slack-bot`)]'
aws dynamodb list-tables --query 'TableNames[?contains(@, `slack-bot`)]'
```

### Performance Optimization

**1. Reduce Token Usage**:
```javascript
// Truncate large logs
const logSample = logs.slice(0, 8).map(log => ({
  message: log.message?.substring(0, 200) // Reduce from 300
}));
```

**2. Implement Request Deduplication**:
```javascript
// Check for duplicate requests
const requestId = `${ticketId}-${Date.now()}`;
```

**3. Optimize Jira Queries**:
```javascript
// Limit related tickets
return related.slice(0, 5); // Reduce from 10
```

## Security Best Practices

### 1. Environment Variables
- Never commit `.env` files
- Use AWS Systems Manager Parameter Store for production
- Rotate API tokens regularly

### 2. IAM Least Privilege
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "bedrock:InvokeModel"
      ],
      "Resource": [
        "arn:aws:bedrock:*:*:foundation-model/anthropic.claude-*"
      ]
    }
  ]
}
```

### 3. API Rate Limiting
```yaml
# serverless.yml
provider:
  apiGateway:
    throttle:
      rateLimit: 100
      burstLimit: 200
```

### 4. Slack Request Validation
```javascript
// The bot automatically validates Slack signatures
// Ensure SLACK_SIGNING_SECRET is correct
```

## Monitoring & Alerting

### CloudWatch Alarms

```bash
# High error rate
aws cloudwatch put-metric-alarm \
  --alarm-name "SlackBot-HighErrors" \
  --alarm-description "Slack bot error rate > 5%" \
  --metric-name Errors \
  --namespace AWS/Lambda \
  --statistic Sum \
  --period 300 \
  --threshold 5 \
  --comparison-operator GreaterThanThreshold

# High duration
aws cloudwatch put-metric-alarm \
  --alarm-name "SlackBot-HighDuration" \
  --alarm-description "Slack bot duration > 25s" \
  --metric-name Duration \
  --namespace AWS/Lambda \
  --statistic Average \
  --period 300 \
  --threshold 25000 \
  --comparison-operator GreaterThanThreshold
```

### Custom Metrics

```javascript
// Add to handler.js
const cloudwatch = new CloudWatchClient({});

await cloudwatch.send(new PutMetricDataCommand({
  Namespace: 'SlackBot/Analysis',
  MetricData: [{
    MetricName: 'ContextRichness',
    Value: analysis.context_richness,
    Unit: 'Percent'
  }]
}));
```

## Maintenance

### Regular Tasks

**Weekly**:
- Review CloudWatch logs for errors
- Check Bedrock usage and costs
- Monitor cache hit rates

**Monthly**:
- Rotate API tokens
- Review and update dependencies
- Analyze usage patterns and optimize

**Quarterly**:
- Review IAM permissions
- Update documentation
- Performance testing and optimization

### Backup Strategy

```bash
# Backup DynamoDB table
aws dynamodb create-backup \
  --table-name slack-bot-cache-prod \
  --backup-name slack-bot-backup-$(date +%Y%m%d)

# Export Lambda function
aws lambda get-function \
  --function-name slack-bot-analyzer-prod \
  --query 'Code.Location' > lambda-backup-url.txt
```