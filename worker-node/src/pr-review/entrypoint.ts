import './env-init.js';
import { startPrReviewServer } from './server.js';

const port = parseInt(process.env.PR_REVIEW_PORT || process.env.PORT || '4005', 10);
const server = startPrReviewServer(port);

const shutdown = (signal: string) => {
  console.log(`\n[PR Review Engine] Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
