#!/bin/bash

# Deploy script for Slack Bot with Bedrock integration
set -e

echo "🚀 Deploying Slack Bot with AWS Bedrock..."

# Check if AWS CLI is configured
if ! aws sts get-caller-identity > /dev/null 2>&1; then
    echo "❌ AWS CLI not configured. Please run 'aws configure' first."
    exit 1
fi

# Check if Bedrock access is enabled
echo "🔍 Checking Bedrock model access..."
if ! aws bedrock list-foundation-models --region us-east-1 --query 'modelSummaries[?contains(modelId, `claude-3-sonnet`)]' > /dev/null 2>&1; then
    echo "⚠️  Warning: Bedrock access may not be enabled. Please check AWS Console > Bedrock > Model access"
fi

# Install dependencies
echo "📦 Installing dependencies..."
cd lambda
npm install
cd ..

# Package the function
echo "📦 Packaging Lambda function..."
./scripts/package.sh

# Deploy with Serverless
echo "🚀 Deploying to AWS..."
STAGE=${1:-dev}
REGION=${2:-us-east-1}

serverless deploy --stage $STAGE --region $REGION --debug --force

echo "✅ Deployment complete!"
echo ""
echo "📝 Next steps:"
echo "1. Copy the API Gateway URL from the output above"
echo "2. Update your Slack app's Request URL with: <API_GATEWAY_URL>/slack/events"
echo "3. Test with: /analyze-ticket YOUR-TICKET-ID"
echo ""
echo "🔧 To view logs: serverless logs -f slackBot --tail --stage $STAGE"
echo "🗑️  To remove: serverless remove --stage $STAGE"
