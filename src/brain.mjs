// One long-lived Claude session on the user's own Claude login (no API key).
// Keeping the process open is what makes it fast: a warm turn answers in about a second.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';

const creds = (dir) => path.join(os.homedir(), dir, '.credentials.json');
const readToken = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).claudeAiOauth?.accessToken; } catch { return undefined; }
};

// The account is chosen only by the environment of the Claude process; tokens are read at run time, never copied.
export function claudeEnv(account) {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  delete env.ANTHROPIC_API_KEY; // always the subscription, never a paid key
  delete env.ELECTRON_RUN_AS_NODE;
  const token = readToken(creds(account === 'laptop1' ? '.claude-laptop1' : '.claude-main'));
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  else if (account === 'laptop1') throw new Error('laptop1 has no token file');
  return env;
}

const ACCOUNT_CODES = new Set(['authentication_failed', 'rate_limit', 'billing_error', 'account_on_hold', 'oauth_org_not_allowed', 'verification_required']);
const ACCOUNT_TEXT = /hit your|usage limit|rate limit|session limit|weekly limit|\b429\b|\b401\b|authenticat|not logged in|\/login/i;
export const isAccountError = (e) => ACCOUNT_CODES.has(e?.code) || ACCOUNT_TEXT.test(String(e?.message));
// auto: the normal login, then the second one if this PC has it
export const accountOrder = (setting) => (setting !== 'auto' ? [setting] : readToken(creds('.claude-laptop1')) ? ['main', 'laptop1'] : ['main']);

const textOf = (m) => (m.message?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
function accountError(m) {
  return Object.assign(new Error(textOf(m) || m.error), { code: m.error });
}

export class Brain {
  constructor({ model, system, account, log = () => {} }) {
    Object.assign(this, { model, system, log, accounts: accountOrder(account), chars: 0, turns: 0 });
  }

  get account() { return this.accounts[0]; }

  open() {
    const inbox = [];
    let wake;
    const session = { alive: true };
    session.push = (content) => { inbox.push(content); wake?.(); };
    session.close = () => { session.alive = false; wake?.(); session.abort.abort(); };
    session.abort = new AbortController();
    async function* prompt() {
      while (session.alive) {
        while (!inbox.length && session.alive) await new Promise((r) => { wake = r; });
        if (!session.alive) return;
        yield { type: 'user', message: { role: 'user', content: inbox.shift() }, parent_tool_use_id: null };
      }
    }
    session.q = query({
      prompt: prompt(),
      options: {
        model: this.model,
        systemPrompt: this.system,
        thinking: { type: 'disabled' },
        effort: 'low',
        tools: [], // it can only act through the action lines that agent.mjs checks and runs
        settingSources: [],
        persistSession: false,
        includePartialMessages: true,
        cwd: os.tmpdir(),
        env: claudeEnv(this.account),
        abortController: session.abort,
      },
    });
    session.pump = this.pump(session);
    this.session = session;
    this.chars = 0;
    this.turns = 0;
    return session;
  }

  async pump(session) {
    let failure = new Error('Claude session ended');
    try {
      for await (const m of session.q) {
        const t = session.turn;
        if (!t) continue;
        if (m.type === 'assistant' && m.error) t.error = accountError(m);
        else if (m.type === 'stream_event' && m.event.delta?.type === 'text_delta') t.onText(m.event.delta.text);
        else if (m.type === 'result') {
          session.turn = null;
          if (t.error) t.reject(t.error);
          else if (m.is_error && !t.interrupted) t.reject(new Error(m.result || m.subtype));
          else t.resolve();
        }
      }
    } catch (e) { failure = e; }
    session.alive = false;
    session.turn?.reject(session.turn.error ?? failure);
    session.turn = null;
  }

  /** Sends one message and streams complete output lines to onLine. */
  async turn(content, onLine) {
    if (!this.session?.alive) this.open();
    const session = this.session;
    let buf = '', any = false;
    const flush = (all) => {
      const parts = buf.split('\n');
      buf = all ? '' : parts.pop();
      for (const p of parts) if (p.trim()) { any = true; onLine(p.trim()); }
    };
    this.chars += JSON.stringify(content).length;
    this.turns++;
    try {
      await new Promise((resolve, reject) => {
        session.turn = { resolve, reject, onText: (t) => { buf += t; flush(false); } };
        session.push(content);
      });
      flush(true);
    } catch (e) {
      session.close();
      // Change account only if nothing has been acted on yet, so no step ever runs twice.
      if (!any && isAccountError(e) && this.accounts.length > 1) {
        this.log(`${this.account} can't answer (${e.message.slice(0, 80)}), switching to ${this.accounts[1]}`);
        this.accounts.push(this.accounts.shift());
        this.accounts.length = 1;
        this.open();
        return this.turn(content, onLine);
      }
      throw e;
    }
  }

  /** Cuts Claude off mid-reply. The session stays open for the next message. */
  async interrupt() {
    const t = this.session?.turn;
    if (!t) return;
    t.interrupted = true;
    t.onText = () => {};
    try { await this.session.q.interrupt(); } catch { this.session?.close(); }
  }

  close() { this.session?.close(); }
}

/** A second Claude agent with web search, for questions the driver can't answer from the screen. */
export async function research(question, { model, account, signal }) {
  let lastError;
  for (const acc of accountOrder(account)) {
    const abort = new AbortController();
    const stop = () => abort.abort();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const q = query({
        prompt: question,
        options: {
          model, effort: 'low', tools: ['WebSearch', 'WebFetch'], allowedTools: ['WebSearch', 'WebFetch'], maxTurns: 8,
          systemPrompt: 'Look up what is asked and answer in at most 80 words of plain text. Give exact names, numbers and links when they matter.',
          settingSources: [], persistSession: false, cwd: os.tmpdir(), env: claudeEnv(acc), abortController: abort,
        },
      });
      for await (const m of q) {
        if (m.type === 'assistant' && m.error) throw accountError(m);
        if (m.type === 'result') {
          if (m.is_error || m.subtype !== 'success') throw new Error(m.result || m.subtype);
          return m.result;
        }
      }
      throw new Error('no answer');
    } catch (e) {
      lastError = e;
      if (signal?.aborted || !isAccountError(e)) throw e;
    } finally { signal?.removeEventListener('abort', stop); }
  }
  throw lastError;
}
