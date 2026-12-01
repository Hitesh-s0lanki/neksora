// Run from the repository root after building and configuring the server key:
// node --env-file=.env examples/node-tracking/main.mjs
import { createAnalytics } from '@neksora/sdk-node';

const analytics = createAnalytics({
  writeKey: process.env.NEKSORA_SERVER_WRITE_KEY,
  endpoint: process.env.NEKSORA_SERVER_INGESTION_URL ?? 'http://127.0.0.1:8080/v1/server/batch',
});
try {
  analytics.track({ userId: 'node-demo-customer', event: 'server_demo_event', properties: { origin: 'node-example' } });
  const result = await analytics.shutdown();
  console.log('Node SDK delivery:', result);
} catch (error) {
  console.error('Node SDK delivery failed:', error.message);
  process.exitCode = 1;
}
