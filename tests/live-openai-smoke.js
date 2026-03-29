const path = require('path');
const { OpenAIProvider } = require('../src/providers/openai-provider');
const { TOOL_DEFINITIONS, runToolCall } = require('../src/tool-runner');

async function main() {
  const apiKey = process.env.OPENAI_API_KEY || process.env.WEBEX_COWORK_OPENAI_API_KEY;
  if (!apiKey) {
    console.log('Skipping live OpenAI smoke test because OPENAI_API_KEY is missing.');
    process.exit(0);
  }

  const provider = new OpenAIProvider({
    apiKey,
    baseURL: process.env.WEBEX_COWORK_BASE_URL,
    model: process.env.WEBEX_COWORK_MODEL || 'gpt-5.4'
  });

  const projectRoot = path.resolve(__dirname, '..');
  const fixturePath = path.join(projectRoot, 'tests', 'fixtures', 'sample-note.txt');
  const thread = {
    id: 'live-smoke-thread',
    soul: {
      name: 'Live Smoke',
      instructions: 'Use the provided tools exactly as requested.',
      allowedRoots: [projectRoot],
      blockedCommands: []
    },
    autoApproveRules: []
  };

  const first = await provider.createResponse({
    instructions: [
      'You are validating local function calling.',
      'Call the forced function with the provided file path, then answer with only the first line of the file.'
    ].join('\n'),
    input: [
      {
        role: 'user',
        content: `Read the file at "${fixturePath}" and answer with only its first line.`
      }
    ],
    tools: TOOL_DEFINITIONS,
    toolChoice: { type: 'function', name: 'read_file' }
  });

  if (!first.toolCalls.length || first.toolCalls[0].name !== 'read_file') {
    throw new Error('Expected OpenAI to call read_file during the live smoke test.');
  }

  const toolResult = await runToolCall(first.toolCalls[0], thread, {
    projectRoot,
    store: {
      getGlobalRules: () => [],
      addGlobalRule: () => [],
      addThreadAutoApproveRule: () => null
    },
    requestApproval: async () => ({ approved: true, scope: 'once' })
  });

  const second = await provider.createResponse({
    instructions: 'Answer with only the first line from the tool output.',
    previousResponseId: first.id,
    input: [
      {
        type: 'function_call_output',
        call_id: first.toolCalls[0].callId,
        output: JSON.stringify(toolResult)
      }
    ],
    tools: TOOL_DEFINITIONS
  });

  if (!second.text.includes('Alpha note line')) {
    throw new Error(`Expected final live response to mention "Alpha note line" but got: ${second.text}`);
  }

  console.log('Live OpenAI smoke test passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

