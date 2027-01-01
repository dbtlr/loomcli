import { app } from './app.js';
import { reportCalls } from './service.js';

// Code that calls the application names the connection itself. This is not command-line input.
const result = await app.invoke(['list'], { options: { connection: 'billing' } });
if (result.status === 'completed') {
  process.stdout.write(result.output ?? '');
}
reportCalls();
