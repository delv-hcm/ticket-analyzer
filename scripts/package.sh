#!/bin/bash

set -e

echo "📦 Packaging Lambda function..."

# Clean previous builds
rm -rf dist/
mkdir -p dist/

# Install dependencies
cd lambda/
npm ci --only=production
cd ..

# Create deployment package
cd lambda/
zip -r ../dist/slack-bot.zip . -x "*.git*" "node_modules/.cache/*"
cd ..

echo "✅ Package created: dist/slack-bot.zip"