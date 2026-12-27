// Can Ranbot reach Claude with the login on this PC? Sends one short message; touches nothing on the screen.
import { Brain, isAccountError } from '../src/brain.mjs';
import { loadConfig } from '../src/config.mjs';

const config = loadConfig();
const brain = new Brain({ model: config.model, system: 'Reply with the single word ready.', account: config.account, log: console.log });
const timer = setTimeout(() => { console.log('PROBLEM: no answer from Claude within 60 seconds'); process.exit(1); }, 60_000);
let answer = '';
try {
  await brain.turn('Are you there?', (line) => { answer += line; });
  if (!answer) throw new Error('Claude sent an empty answer');
  console.log(`CLAUDE OK (${config.model})`);
} catch (e) {
  console.log(`PROBLEM: ${e.message}`);
  if (isAccountError(e)) console.log('Run "claude" in a terminal, sign in with /login, then try again. If it mentions a limit, wait until it resets.');
  process.exitCode = 1;
}
clearTimeout(timer);
brain.close();
process.exit();
