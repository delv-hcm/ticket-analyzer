// lambda/handler.js - Main Lambda handler with AWS Bedrock integration
const { AwsLambdaReceiver } = require('@slack/bolt');
const { App } = require('@slack/bolt');
const axios = require('axios');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');

const bedrockClient = new BedrockRuntimeClient({ 
  region: process.env.AWS_REGION || 'us-east-1' 
});

const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' });
const docClient = DynamoDBDocumentClient.from(dynamoClient);

const awsLambdaReceiver = new AwsLambdaReceiver({
  signingSecret: process.env.SLACK_SIGNING_SECRET,
});

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  receiver: awsLambdaReceiver,
  processBeforeResponse: true
});

const jiraConfig = {
  baseURL: process.env.JIRA_BASE_URL,
  username: process.env.JIRA_USERNAME,
  apiToken: process.env.JIRA_API_TOKEN
};

const datadogConfig = {
  apiKey: process.env.DATADOG_API_KEY,
  appKey: process.env.DATADOG_APP_KEY,
  baseURL: 'https://api.datadoghq.com/api/v1'
};

const bedrockConfig = {
  modelId: process.env.BEDROCK_MODEL_ID || 'anthropic.claude-3-sonnet-20240229-v1:0',
  maxTokens: parseInt(process.env.BEDROCK_MAX_TOKENS) || 4000,
  temperature: parseFloat(process.env.BEDROCK_TEMPERATURE) || 0.2
};

async function getCachedAnalysis(ticketId) {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: process.env.ANALYSIS_CACHE_TABLE,
      Key: { ticketId }
    }));
    
    if (result.Item && result.Item.ttl > Math.floor(Date.now() / 1000)) {
      return result.Item.analysis;
    }
    return null;
  } catch (error) {
    console.error('Cache read error:', error);
    return null;
  }
}

async function setCachedAnalysis(ticketId, analysis) {
  try {
    const ttl = Math.floor(Date.now() / 1000) + (45 * 60); // 45 minutes
    await docClient.send(new PutCommand({
      TableName: process.env.ANALYSIS_CACHE_TABLE,
      Item: {
        ticketId,
        analysis,
        ttl,
        createdAt: new Date().toISOString()
      }
    }));
  } catch (error) {
    console.error('Cache write error:', error);
  }
}

async function getEnhancedJiraTicket(ticketId) {
  try {
    const auth = Buffer.from(`${jiraConfig.username}:${jiraConfig.apiToken}`).toString('base64');
    
    // Fetch detailed ticket information with expanded fields
    const response = await axios.get(
      `${jiraConfig.baseURL}/rest/api/3/issue/${ticketId}?expand=comments,worklog,subtasks,issuelinks`,
      {
        headers: {
          'Authorization': `Basic ${auth}`,
          'Accept': 'application/json'
        },
        timeout: 15000
      }
    );

    const ticket = response.data;
    
    // Extract environment from description or custom fields
    const description = ticket.fields.description?.content?.[0]?.content?.[0]?.text || 'No description';
    const environment = extractEnvironment(description, ticket.fields.customfield_10333?.map(_ => _.value) ??  ([ticket.fields.customfield_10153?.value] || ticket.fields.labels || []));
    
    // Get recent comments
    const recentComments = ticket.fields.comment?.comments
      ?.slice(-3)
      ?.map(comment => ({
        author: comment.author.displayName,
        created: comment.created,
        body: comment.body.content?.[0]?.content?.[0]?.text?.substring(0, 200) || 'No content'
      })) || [];

    // Get related issues
    const relatedIssues = ticket.fields.issuelinks?.map(link => ({
      key: link.outwardIssue?.key || link.inwardIssue?.key,
      summary: link.outwardIssue?.fields?.summary || link.inwardIssue?.fields?.summary,
      type: link.type.name
    })).filter(Boolean) || [];

    return {
      key: ticket.key,
      summary: ticket.fields.summary,
      description: description,
      status: ticket.fields.status.name,
      priority: ticket.fields.priority?.name || 'None',
      assignee: ticket.fields.assignee?.displayName || 'Unassigned',
      reporter: ticket.fields.reporter?.displayName || 'Unknown',
      created: ticket.fields.created,
      updated: ticket.fields.updated,
      labels: ticket.fields.labels || [],
      components: ticket.fields.components?.map(c => c.name) || [],
      environment: environment,
      recentComments: recentComments,
      relatedIssues: relatedIssues,
      subtasks: ticket.fields.subtasks?.map(sub => ({
        key: sub.key,
        summary: sub.fields.summary,
        status: sub.fields.status.name
      })) || [],
      project: {
        key: ticket.fields.project.key,
        name: ticket.fields.project.name
      },
      modules: ticket.fields.customfield_10155?.map(_ => _.toLowerCase()) || []
    };
  } catch (error) {
    throw new Error(`Failed to fetch Jira ticket: ${error.message}`);
  }
}

function extractEnvironment(description, labels) {
  const envKeywords = {
    'Production': ['prod', 'production', 'live', 'vinpearl','non-vinpearl','melia'],
    'Staging': ['staging', 'stage', 'uat'],
    'Development': ['dev', 'development', 'local'],
  };

  const content = (description + ' ' + labels && labels.length> 0 ? labels.join(' '): '').toLowerCase();
  let envResult = [];
  for (const [env, keywords] of Object.entries(envKeywords)) {
    if (keywords.some(keyword => content.includes(keyword))) {
      envResult.push(env);
    }
  }
  
  return envResult.join(', ') || 'unknown';
}

async function queryEnhancedDatadogLogs(ticketInfo, timeRange = '4h') {
  try {
    const now = Math.floor(Date.now() / 1000);
    const timeRangeSeconds = {
      '15m': 15 * 60,
      '1h': 60 * 60,
      '4h': 4 * 60 * 60,
      '1d': 24 * 60 * 60
    };
    var moduleMapping = {
      "2": ["xxx"],
      "1": ["yyy"],
    }
    const serviceNames = Object.keys(moduleMapping).filter(key =>ticketInfo.modules.includes(key)).map(item => moduleMapping[item]).flat()
    .map(item => `service:${item}`).filter(Boolean);
    
    const from = now - (timeRangeSeconds[timeRange] || 14400);

    // Build enhanced search queries based on ticket context
    const searchTerms = [
      ...ticketInfo.labels,
      ticketInfo.project.key.toLowerCase()
    ].filter(Boolean);

    // Multiple targeted queries for better coverage
    const queries = [
      `(${serviceNames.join(' OR ')})` +' AND'+ ` env:${ticketInfo.environment}`,
    ].filter(query => query.trim());

    console.log('Querying Datadog with enhanced context:', queries);

    // Execute multiple queries in parallel
    const logPromises = queries.map(async (query) => {
      try {
        const response = await axios.post(
          `${datadogConfig.baseURL}/logs-queries/list`,
          {
            query: query,
            time: {
              from: from * 1000,
              to: now * 1000
            },
            sort: 'desc',
            limit: 100
          },
          {
            headers: {
              'DD-API-KEY': datadogConfig.apiKey,
              'DD-APPLICATION-KEY': datadogConfig.appKey,
              'Content-Type': 'application/json'
            },
            timeout: 15000
          }
        );
        return response.data.logs || [];
      } catch (error) {
        console.error(`Enhanced log query failed for: ${query}`, error.message);
        return [];
      }
    });

    const allLogsArrays = await Promise.all(logPromises);
    const allLogs = allLogsArrays.flat();

    // Deduplicate logs by message content
    const uniqueLogs = allLogs.filter((log, index, self) => 
      index === self.findIndex(l => l.content.message === log.content.message)
    );

    // Sort by timestamp and return most recent
    return uniqueLogs
      .sort((a, b) => new Date(b.content.timestamp) - new Date(a.content.timestamp))
      .slice(0, 20);

  } catch (error) {
    throw new Error(`Failed to query enhanced Datadog logs: ${error.message}`);
  }
}

async function analyzeWithBedrock(logs, ticketInfo) {
  const logSample = logs.slice(0, 10).map(log => ({
    timestamp: log.content.timestamp,
    level: log.content?.status || 'info',
    message: log.content?.message?.substring(0, 500) || 'No message',
    service: log.content?.service || 'unknown',
    host: log.content?.host || 'unknown'
  }));

  // Calculate context richness score
  const contextScore = calculateContextScore(ticketInfo, logs);
  
  const prompt = `You are a senior Site Reliability Engineer and a Solution Architect analyzing a production issue. Provide expert analysis with specific, actionable recommendations.

TICKET CONTEXT:
- ID: ${ticketInfo.key} - ${ticketInfo.summary}
- Description: ${ticketInfo.description?.substring(0, 400)}
- Priority: ${ticketInfo.priority} | Status: ${ticketInfo.status}
- Environment: ${ticketInfo.environment}
- Components: ${ticketInfo.components.join(', ') || 'None'}
- Project: ${ticketInfo.project.name}
- Labels: ${ticketInfo.labels .join(', ') || 'None'}

RECENT ACTIVITY:
${ticketInfo.recentComments.length > 0 ? 
  ticketInfo.recentComments.map(c => `- ${c.author}: ${c.body}`).join('\n') : 
  'No recent comments'}

RELATED ISSUES:
${ticketInfo.relatedIssues.length > 0 ? 
  ticketInfo.relatedIssues.map(r => `- ${r.key}: ${r.summary} (${r.type})`).join('\n') : 
  'No related issues'}

LOG ANALYSIS (${logs.length} entries, last 4h):
${logSample.map(log => 
  `[${new Date(log.timestamp).toISOString()}] ${log.level} | ${log.service}@${log.host}: ${log.message}`
).join('\n')}

Context Richness Score: ${contextScore}%

Please provide:

🔍 ROOT CAUSE:
Analyze the most likely root cause based on logs, ticket context, source code and patterns

⚡ IMMEDIATE ACTIONS:
List 1-3 specific, prioritized steps to resolve or mitigate this issue right now.

🔧 INVESTIGATION STEPS:
What additional data, logs, or metrics should be examined?

💬 CUSTOMER COMMUNICATION:
Provide a professional, honest customer-facing response that:
- Acknowledges the issue without technical jargon
- Shows empathy for any inconvenience caused
- Provides realistic timeline expectations
- Offers interim solutions if applicable
- Maintains confidence in resolution

Keep the analysis concise but comprehensive. Focus on actionable insights that a DevOps engineer can implement immediately.`;

  try {
    // Prepare the request for Bedrock
    const body = JSON.stringify({
      anthropic_version: "bedrock-2023-05-31",
      max_tokens: bedrockConfig.maxTokens,
      temperature: bedrockConfig.temperature,
      messages: [
        {
          role: "user",
          content: prompt
        }
      ]
    });

    console.log(`Invoking Bedrock model: ${bedrockConfig.modelId}`);
    
    const command = new InvokeModelCommand({
      modelId: bedrockConfig.modelId,
      body: body,
      contentType: 'application/json',
      accept: 'application/json'
    });

    const response = await bedrockClient.send(command);
    const responseBody = JSON.parse(new TextDecoder().decode(response.body));
    
    return {
      analysis: responseBody.content[0].text,
      analysis_timestamp: new Date().toISOString(),
      log_count: logs.length,
      context_score: contextScore,
      model_used: bedrockConfig.modelId,
      ticket_environment: ticketInfo.environment,
      components_analyzed: ticketInfo.components
    };
    
  } catch (error) {
    console.error('Bedrock analysis failed:', error);
    return {
      analysis: `AI analysis unavailable: ${error.message}`,
      fallback_suggestions: [
        'Check recent deployments and consider rollback',
        'Review system resource utilization (CPU, memory, disk)',
        'Examine error patterns and frequencies in monitoring dashboards',
        'Verify service dependencies and network connectivity',
        'Check for configuration changes in the last 24 hours'
      ],
      context_score: contextScore,
      model_used: 'fallback'
    };
  }
}

// Calculate context richness score
function calculateContextScore(ticketInfo, logs) {
  let score = 0;
  
  // Description quality (10%)
  if (ticketInfo.description && ticketInfo.description.length > 50) score += 10;
  
  // Comments availability (15%)
  if (ticketInfo.recentComments.length > 0) score += 15;
  
  // Recent activity (10%)
  const daysSinceUpdate = (Date.now() - new Date(ticketInfo.updated)) / (1000 * 60 * 60 * 24);
  if (daysSinceUpdate < 1) score += 10;
  
  // Related tickets (15%)
  if (ticketInfo.relatedIssues.length > 0) score += 15;
  
  // Log data (20%)
  if (logs.length > 10) score += 20;
  else if (logs.length > 5) score += 10;
  
  // Components (10%)
  if (ticketInfo.components.length > 0) score += 10;
  
  // Environment detection (10%)
  if (ticketInfo.environment !== 'unknown') score += 10;
  
  // Project information (10%)
  if (ticketInfo.project.name) score += 10;
  
  return Math.min(score, 100);
}

function formatAnalysisForSlack(analysis, ticketInfo) {
  const urgencyEmoji = {
    'CRITICAL': '🚨',
    'HIGH': '⚠️',
    'MEDIUM': '📋',
    'LOW': '📝'
  };

  const envEmoji = {
    'production': '🔴',
    'staging': '🟡',
    'development': '🟢',
    'testing': '🔵',
    'unknown': '⚪'
  };

  const blocks = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `Analysis: ${ticketInfo.key}: ${ticketInfo.summary}`
      }
    },
    {
      type: 'section',
      fields: [
        {
          type: 'mrkdwn',
          text: `*Environment:* ${ticketInfo.environment}`,
          
        },
         {
          type: 'mrkdwn',
          text: `*Status:* ${ticketInfo.status} | *Priority:* ${ticketInfo.priority}`
        }
      ]
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*AI Analysis:*\n${analysis.analysis || 'Analysis unavailable'}`
      }
    },
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `📊 Analyzed ${analysis.log_count || 0} log entries | Context: ${analysis.context_score || 0}% | Model: ${analysis.model_used || 'unknown'} | ${new Date().toLocaleTimeString()}`
        }
      ]
    }
  ];

  // Add action buttons
  blocks.push({
    type: 'actions',
    elements: [
      {
        type: 'button',
        text: {
          type: 'plain_text',
          text: '🔗 View Ticket'
        },
        url: `${jiraConfig.baseURL}/browse/${ticketInfo.key}`,
        action_id: 'view_ticket'
      },
      {
        type: 'button',
        text: {
          type: 'plain_text',
          text: '🔄 Refresh Analysis'
        },
        value: ticketInfo.key,
        action_id: 'refresh_analysis'
      }
    ]
  });
  
  return blocks;
}

app.command('/analyze-ticket', async ({ command, ack, respond }) => {
  await ack();
  
  const ticketId = command.text.trim();
  
  if (!ticketId) {
    await respond({
      text: 'Please provide a Jira ticket ID. Usage: `/analyze-ticket PROJ-123`',
      response_type: 'ephemeral'
    });
    return;
  }
  
  try {
    await respond({
      text: `🔍 Analyzing ticket ${ticketId} with AWS Bedrock... Please wait.`
    });
    
    // Check cache first
    let analysis = await getCachedAnalysis(ticketId);
    
    if (!analysis) {
      console.log(`Fetching enhanced context for ${ticketId}...`);
      
      // Fetch enhanced data concurrently
      const ticketInfo = await getEnhancedJiraTicket(ticketId);
      console.log(`Querying Datadog with enhanced context...`);
      const logs = await queryEnhancedDatadogLogs(ticketInfo, '4h');
      
      console.log(`Generating Bedrock analysis...`);
      // Generate analysis with Bedrock
      analysis = await analyzeWithBedrock(logs, ticketInfo);
      analysis.ticketInfo = ticketInfo;
      
      // Cache the result
      await setCachedAnalysis(ticketId, analysis);
    }
    
    const blocks = formatAnalysisForSlack(analysis, analysis.ticketInfo);
    
    await respond({
      blocks: blocks,
      text: `Analysis complete for ${ticketId}`
    });
    
  } catch (error) {
    console.error('Analysis error:', error);
    await respond({
      text: `❌ Error analyzing ticket ${ticketId}: ${error.message}`,
      response_type: 'ephemeral'
    });
  }
});

app.action('refresh_analysis', async ({ body, ack, respond }) => {
  await ack();
  
  const ticketId = body.actions[0].value;
  
  try {
    const ticketInfo = await getEnhancedJiraTicket(ticketId);
    const logs = await queryEnhancedDatadogLogs(ticketInfo, '4h');
    const analysis = await analyzeWithBedrock(logs, ticketInfo);
    analysis.ticketInfo = ticketInfo;
    
    // Update cache
    await setCachedAnalysis(ticketId, analysis);
    
    const blocks = formatAnalysisForSlack(analysis, ticketInfo);
    
    await respond({
      blocks: blocks,
      text: `Refreshed analysis for ${ticketId}`,
      replace_original: true
    });
    
  } catch (error) {
    await respond({
      text: `❌ Error refreshing analysis: ${error.message}`,
      response_type: 'ephemeral'
    });
  }
});

app.command('/search-logs', async ({ command, ack, respond }) => {
  await ack();
  
  const query = command.text.trim();
  
  if (!query) {
    await respond({
      text: 'Please provide a search query. Usage: `/search-logs error database`',
      response_type: 'ephemeral'
    });
    return;
  }
  
  try {
    const now = Math.floor(Date.now() / 1000);
    const from = now - (60 * 60); // 1 hour
    
    const response = await axios.post(
      `${datadogConfig.baseURL}/logs-queries/list`,
      {
        query: query,
        time: {
          from: from * 1000,
          to: now * 1000
        },
        sort: 'desc',
        limit: 20
      },
      {
        headers: {
          'DD-API-KEY': datadogConfig.apiKey,
          'DD-APPLICATION-KEY': datadogConfig.appKey,
          'Content-Type': 'application/json'
        },
        timeout: 15000
      }
    );
    
    const logs = response.data.logs || [];
    
    if (logs.length === 0) {
      await respond({
        text: `No logs found for query: "${query}"`,
        response_type: 'ephemeral'
      });
      return;
    }
    
    const blocks = [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: `🔍 Logs: "${query}"`
        }
      }
    ];
    
      logs.forEach((log, index) => {
        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${index + 1}.* ${log.message?.substring(0, 200)}...\n_${new Date(log.timestamp).toLocaleString()} | ${log.service || 'unknown'}@${log.host || 'unknown'}_`
          }
        });
      });
   
    await respond({
      blocks: blocks,
      response_type: 'ephemeral'
    });
    
  } catch (error) {
    await respond({
      text: `❌ Error searching logs: ${error.message}`,
      response_type: 'ephemeral'
    });
  }
});

module.exports.handler = async (event, context) => {
  // Set Lambda context for timeout handling
  
  const handler = await awsLambdaReceiver.start();
  return handler(event, context);
};