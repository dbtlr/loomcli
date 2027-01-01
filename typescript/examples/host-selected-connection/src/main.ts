import { app } from './app.js';
import { reportCalls } from './service.js';

await app.run();
reportCalls();
