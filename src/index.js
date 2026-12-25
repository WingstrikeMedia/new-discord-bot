import { validateConfig, config } from './config.js';
import { startBot } from './bot/client.js';
import { app } from './dashboard/app.js';

validateConfig();
await startBot();
app.listen(config.port, config.host, () => {
  console.log(`OrbitBot dashboard listening on ${config.publicBaseUrl}`);
});
