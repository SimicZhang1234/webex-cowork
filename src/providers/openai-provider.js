const OpenAI = require('openai');
const { ProxyAgent } = require('undici');

function extractText(response) {
  if (typeof response.output_text === 'string' && response.output_text.trim()) {
    return response.output_text.trim();
  }

  const parts = [];
  for (const item of response.output || []) {
    if (item.type !== 'message' || !Array.isArray(item.content)) {
      continue;
    }

    for (const contentItem of item.content) {
      if ((contentItem.type === 'output_text' || contentItem.type === 'text') && contentItem.text) {
        parts.push(contentItem.text);
      }
    }
  }

  return parts.join('\n').trim();
}

class OpenAIProvider {
  constructor({ apiKey, baseURL, model, proxyUrl }) {
    this.model = model;
    const effectiveProxyUrl =
      proxyUrl ||
      process.env.WEBEX_COWORK_PROXY_URL ||
      process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      process.env.https_proxy ||
      process.env.http_proxy;

    const clientOptions = {
      apiKey,
      baseURL,
      timeout: Number(process.env.WEBEX_COWORK_OPENAI_TIMEOUT_MS) || 120000
    };

    if (effectiveProxyUrl) {
      clientOptions.fetchOptions = {
        dispatcher: new ProxyAgent(effectiveProxyUrl)
      };
    }

    this.client = new OpenAI(clientOptions);
  }

  async createResponse(payload) {
    const response = await this.client.responses.create({
      model: this.model,
      instructions: payload.instructions,
      previous_response_id: payload.previousResponseId || undefined,
      input: payload.input,
      tools: payload.tools,
      tool_choice: payload.toolChoice || 'auto',
      reasoning: payload.reasoningEffort ? { effort: payload.reasoningEffort } : undefined,
      parallel_tool_calls: false,
      store: true
    }, {
      signal: payload.signal
    });

    return {
      id: response.id,
      text: extractText(response),
      toolCalls: (response.output || [])
        .filter((item) => item.type === 'function_call')
        .map((item) => ({
          id: item.id,
          callId: item.call_id,
          name: item.name,
          arguments: JSON.parse(item.arguments || '{}')
        })),
      raw: response
    };
  }
}

module.exports = {
  OpenAIProvider
};
