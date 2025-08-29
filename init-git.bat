@echo off
echo 🚀 Initializing Git repository for HMS Slack Bot Jira Analyzer...

REM Initialize git repository
git init

REM Add all files
git add .

REM Create initial commit
git commit -m "Initial commit: HMS Slack Bot with AWS Bedrock and enhanced Jira integration

Features:
- Enhanced Jira ticket analysis with rich context extraction
- AWS Bedrock integration for AI-powered insights
- Datadog log correlation and analysis
- Component health monitoring- Smart caching with DynamoDB
- Comprehensive Slack integration with interactive buttons
- Serverless deployment with Lambda
- Terraform infrastructure as code
- Complete documentation and setup guides"

echo ✅ Git repository initialized successfully!
echo.
echo Next steps:
echo 1. Add your remote repository:
echo    git remote add origin https://github.com/yourusername/hms.slack-bot.jira-analyze.git
echo 2. Push to remote:
echo    git push -u origin main
echo 3. Set up environment variables and deploy:
echo    copy .env.example .env
echo    REM Edit .env with your values
echo    scripts\deploy.sh prod

REM Create main branch (modern Git default)
git branch -M main

echo.
echo 📁 Project structure created:
echo ├── lambda/                 # Lambda function code
echo ├── terraform/              # Infrastructure as Code
echo ├── scripts/                # Deployment scripts
echo ├── docs/                   # Documentation
echo ├── serverless.yml          # Serverless Framework config
echo ├── package.json            # Project dependencies
echo ├── README.md               # Main documentation
echo └── .env.example            # Environment template

pause