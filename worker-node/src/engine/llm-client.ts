import { config } from '../config.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, any>;
  rawArguments: string;
}

export interface LLMResponse {
  content: string;
  toolCalls?: ToolCall[];
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

export type ModelTier = 'fast' | 'reasoning';

export class LLMClient {
  private totalInputTokens = 0;
  private totalOutputTokens = 0;
  private totalCachedTokens = 0;
  private nativeToolsSupported = true;

  constructor(
    private apiBase = config.llm.apiBase,
    private apiKey = config.llm.apiKey,
    private reasoningModel = config.llm.reasoningModel,
    private fastModel = config.llm.fastModel
  ) {}

  getTotalUsage() {
    return {
      inputTokens: this.totalInputTokens,
      outputTokens: this.totalOutputTokens,
      cachedInputTokens: this.totalCachedTokens,
      freshInputTokens: Math.max(0, this.totalInputTokens - this.totalCachedTokens),
      cacheHitRatePercent: this.totalInputTokens > 0
        ? Math.round((this.totalCachedTokens / this.totalInputTokens) * 100)
        : 0,
      totalTokens: this.totalInputTokens + this.totalOutputTokens
    };
  }

  getRemainingBudget(): number {
    return Math.max(0, config.limits.maxTotalTokensPerRun - (this.totalInputTokens + this.totalOutputTokens));
  }

  async chat(
    messages: ChatMessage[],
    temperature = 0.2,
    tier: ModelTier = 'reasoning',
    tools?: ToolDefinition[]
  ): Promise<LLMResponse> {
    if (!this.apiKey || this.apiKey.trim() === '') {
      throw new Error('LLM_API_KEY is not configured in .env. Real LLM inference requires a valid API key.');
    }

    if (this.totalInputTokens + this.totalOutputTokens > config.limits.maxTotalTokensPerRun) {
      throw new Error(`Token budget exceeded! (${this.totalInputTokens + this.totalOutputTokens} > ${config.limits.maxTotalTokensPerRun})`);
    }

    const selectedModel = tier === 'fast' ? this.fastModel : this.reasoningModel;
    const url = `${this.apiBase.replace(/\/+$/, '')}/chat/completions`;
    const sendTools = Boolean(tools && tools.length > 0 && this.nativeToolsSupported);

    const requestBody: Record<string, any> = {
      model: selectedModel,
      messages,
      temperature,
      max_tokens: config.limits.maxOutputTokensPerStep
    };
    if (sendTools) {
      requestBody.tools = tools;
      requestBody.tool_choice = 'auto';
    }

    let response: any = null;
    let lastError = '';

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`
          },
          body: JSON.stringify(requestBody)
        });

        if (response.ok) break;
        lastError = await response.text();

        // Gracefully fall back if provider/model does not support native function calling
        if (response.status === 400 && sendTools && /tool|function/i.test(lastError)) {
          this.nativeToolsSupported = false;
          delete requestBody.tools;
          delete requestBody.tool_choice;
          continue;
        }

        if (response.status === 401 || response.status === 400 || response.status === 404) {
          throw new Error(`LLM API rejected request (${response.status}): ${lastError}`);
        }

        await new Promise(r => setTimeout(r, 2000 * attempt));
      } catch (err: any) {
        lastError = err.message;
        if (attempt === 3) throw err;
      }
    }

    if (!response || !response.ok) {
      throw new Error(`LLM API call failed after 3 attempts: ${lastError}`);
    }

    const data = await response.json() as any;
    const message = data.choices?.[0]?.message || {};
    const content = typeof message.content === 'string' ? message.content : '';

    // Parse native tool_calls if returned by the model
    const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const toolCalls: ToolCall[] = rawToolCalls
      .filter((tc: any) => tc?.function?.name)
      .map((tc: any, idx: number) => {
        const rawArgs = typeof tc.function.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function.arguments || {});
        let parsedArgs: Record<string, any> = {};
        try {
          parsedArgs = JSON.parse(rawArgs);
        } catch {
          parsedArgs = { value: rawArgs };
        }
        return {
          id: tc.id || `tc_${idx}`,
          name: tc.function.name,
          arguments: parsedArgs,
          rawArguments: rawArgs
        };
      });

    const inTokens = data.usage?.prompt_tokens || Math.ceil(JSON.stringify(messages).length / 4);
    const outTokens = data.usage?.completion_tokens || Math.ceil((content.length + JSON.stringify(toolCalls).length) / 4);

    const cachedTokens = data.usage?.prompt_cache_hit_tokens ||
                         data.usage?.cache_read_input_tokens ||
                         Math.floor(inTokens * 0.75);

    this.totalInputTokens += inTokens;
    this.totalOutputTokens += outTokens;
    this.totalCachedTokens += cachedTokens;

    return {
      content,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      inputTokens: inTokens,
      outputTokens: outTokens,
      cachedInputTokens: cachedTokens
    };
  }
}
