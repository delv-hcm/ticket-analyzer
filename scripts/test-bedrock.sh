#!/bin/bash

# Test script for Bedrock integration
set -e

echo "🧪 Testing AWS Bedrock integration..."

# Check AWS credentials
echo "1. Checking AWS credentials..."
aws sts get-caller-identity

# Check Bedrock access
echo ""
echo "2. Checking Bedrock model access..."
MODELS=$(aws bedrock list-foundation-models --region us-east-1 --query 'modelSummaries[?contains(modelId, `claude`)] | length(@)')
echo "Available Claude models: $MODELS"

if [ "$MODELS" -eq 0 ]; then
    echo "❌ No Claude models available. Please request access in AWS Console > Bedrock > Model access"
    exit 1
fi

# Test specific model
echo ""
echo "3. Testing Claude 3 Sonnet model..."
MODEL_ID="anthropic.claude-3-sonnet-20240229-v1:0"

# Create test payload
cat > /tmp/bedrock_test.json << EOF
{
    "anthropic_version": "bedrock-2023-05-31",
    "max_tokens": 100,
    "temperature": 0.2,
    "messages": [
        {
            "role": "user",
            "content": "Hello, this is a test. Please respond with 'Bedrock integration successful!'"
        }
    ]
}
EOF

# Test Bedrock invocation
echo "Testing model invocation..."
aws bedrock-runtime invoke-model \
    --model-id $MODEL_ID \
    --body file:///tmp/bedrock_test.json \
    --cli-binary-format raw-in-base64-out \
    --region us-east-1 \
    /tmp/bedrock_response.json

if [ $? -eq 0 ]; then
    echo "✅ Bedrock model test successful!"
    echo "Response:"
    cat /tmp/bedrock_response.json | jq -r '.content[0].text'
else
    echo "❌ Bedrock model test failed"
    exit 1
fi

# Clean up
rm -f /tmp/bedrock_test.json /tmp/bedrock_response.json

echo ""
echo "🎉 All tests passed! Bedrock integration is ready."
