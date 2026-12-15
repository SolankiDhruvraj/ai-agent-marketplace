import * as dotenv from 'dotenv';
import * as os from 'os';
dotenv.config();

export const config = {
  workerMode: 'job' as const,
  taskId: process.env.TASK_ID || '',
  redisUrl: process.env.REDIS_URL || '',
  redisQueueKey: process.env.REDIS_QUEUE_KEY || 'forgeflow:runs:queue',

  controlPlaneUrl: process.env.CONTROL_PLANE_URL || 'http://localhost:8080',
  workerId: process.env.WORKER_ID || `worker-${Math.random().toString(36).substring(2, 8)}`,
  hostname: process.env.WORKER_HOSTNAME || os.hostname(),
  ipAddress: process.env.WORKER_IP || '127.0.0.1',
  skills: (process.env.WORKER_SKILLS || 'bug-fix,dependency-remediation,test-repair')
    .split(',')
    .map(s => s.trim()),

  llm: {
    apiBase: process.env.LLM_API_BASE || 'https://api.groq.com/openai/v1',
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || 'llama-3.3-70b-versatile',
    fastModel: process.env.LLM_FAST_MODEL || process.env.LLM_MODEL || 'llama-3.3-70b-versatile',
    reasoningModel: process.env.LLM_REASONING_MODEL || process.env.LLM_MODEL || 'llama-3.3-70b-versatile',
  },

  limits: {
    maxInputTokensPerStep: parseInt(process.env.MAX_INPUT_TOKENS_PER_STEP || '6000', 10),
    maxOutputTokensPerStep: parseInt(process.env.MAX_OUTPUT_TOKENS_PER_STEP || '800', 10),
    maxTotalTokensPerRun: parseInt(process.env.MAX_TOTAL_TOKENS_PER_RUN || '30000', 10),
    maxIterations: parseInt(process.env.MAX_AGENT_ITERATIONS || '10', 10),
  }
};
