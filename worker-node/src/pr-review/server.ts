import './env-init.js';
import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import triggerRouter from './trigger.js';
import applyRouter from './apply.js';
import chatRouter from './chat.js';
import { getRecentReviews, getReviewForPullRequest } from './review-service.js';

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = parseInt(process.env.PR_REVIEW_RATE_LIMIT_PER_MIN || '60', 10);

function createRateLimiter() {
  const buckets = new Map<string, { start: number; count: number }>();

  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path === '/health' || req.method === 'OPTIONS') {
      return next();
    }

    const now = Date.now();
    const forwarded = req.headers['x-forwarded-for'];
    const ip = typeof forwarded === 'string' && forwarded.length > 0
      ? forwarded.split(',')[0].trim()
      : (req.ip || req.socket.remoteAddress || 'unknown');

    let bucket = buckets.get(ip);
    if (!bucket || now - bucket.start >= RATE_LIMIT_WINDOW_MS) {
      bucket = { start: now, count: 0 };
      buckets.set(ip, bucket);
    }

    bucket.count += 1;
    const resetAt = bucket.start + RATE_LIMIT_WINDOW_MS;
    const remaining = Math.max(0, RATE_LIMIT_MAX_REQUESTS - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(RATE_LIMIT_MAX_REQUESTS));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.floor(resetAt / 1000)));

    if (buckets.size > 5000) {
      for (const [k, v] of buckets.entries()) {
        if (now - v.start >= RATE_LIMIT_WINDOW_MS * 2) buckets.delete(k);
      }
    }

    if (bucket.count > RATE_LIMIT_MAX_REQUESTS) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: 'Too many requests. Rate limit exceeded.',
        retryAfterSeconds: retryAfterSec
      });
    }

    return next();
  };
}

export function createPrReviewApp() {
  const app = express();

  app.use(cors());
  app.use(bodyParser.json({ limit: '10mb' }));
  app.use(createRateLimiter());

  // Routes directly matching the PR analysis capabilities
  app.use('/github/trigger', triggerRouter);
  app.use('/github/apply-fix', applyRouter);
  app.use('/github/chat', chatRouter);

  app.get('/reviews', async (req, res) => {
    try {
      const reviews = await getRecentReviews(20);
      res.json(reviews);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/reviews/:owner/:repo/:number', async (req, res) => {
    try {
      const { owner, repo, number } = req.params;
      const review = await getReviewForPullRequest({ owner, repo, pullNumber: Number(number) });
      if (!review) return res.status(404).json({ error: 'Review not found' });
      res.json(review);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'forgeflow-pr-review-engine' });
  });

  return app;
}

export function startPrReviewServer(port = 4005) {
  const app = createPrReviewApp();
  return app.listen(port, () => {
    console.log(`🛡️  [PR Review Engine] Running at http://localhost:${port}`);
  });
}
