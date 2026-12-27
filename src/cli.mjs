// Typed commands, no microphone:  npm run do -- "open notepad and type hello"
import readline from 'node:readline/promises';
import { Agent } from './agent.mjs';
import { Hands } from './hands.mjs';
import { loadConfig } from './config.mjs';

const config = loadConfig();
if (process.env.RANBOT_MODEL) config.model = process.env.RANBOT_MODEL;
const hands = new Hands();
const agent = new Agent({ hands, config });
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
agent.on('state', (s, t) => console.log(`[${s}] ${t}`));
agent.on('say', (t) => console.log(`> ${t}`));
agent.on('log', (t) => console.log(`  ${t}`));
agent.on('confirm', async ({ level, label }) => {
  if (level === 'pause') { console.log(`about to: ${label}`); return; }
  agent.hear(process.stdin.isTTY ? await rl.question(`${label}? yes/no: `) : 'no');
});
agent.on('quit', () => { hands.close(); process.exit(0); });
await agent.warm();
const command = process.argv.slice(2).join(' ');
if (command) await agent.hear(command);
else for (;;) { const t = await rl.question('you: '); if (!t || t === 'exit') break; await agent.hear(t); }
agent.close(); hands.close(); rl.close();
process.exit(0);
