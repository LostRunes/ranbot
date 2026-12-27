// Decides which actions run at once, which wait a moment so the user can say "stop",
// and which need a clear "yes". This is code, not a prompt, so text on a web page can't talk Claude out of it.
const NEEDS_YES = /\b(pay|buy|purchase|order now|place (your )?order|checkout|delete|erase|format|uninstall|transfer|reset|shut ?down|restart|empty recycle bin|deactivate)\b/i;
const NEEDS_PAUSE = /\b(send|post|publish|submit|tweet|call|apply|sign out|log ?out|unsubscribe|block|merge)\b/i;
const PRESSABLE = new Set(['button', 'splitbutton', 'menuitem', 'link', 'item']);
const TERMINALS = /^(windowsterminal|cmd|powershell|pwsh|conhost|openconsole|mintty|wezterm-gui|alacritty)$/i;

/**
 * @param action  what Claude wants to do
 * @param target  { name, type } of the element, when the action has one
 * @param front   { process, title, class } of the window that would receive it
 * @param focused { name, type } of the element that has the keyboard, for key presses
 * @returns 'go' | 'pause' | 'yes'
 */
export function risk(action, target, front = {}, focused = null) {
  let level = action.risk === 'high' ? 'yes' : action.risk === 'send' ? 'pause' : 'go';
  const pressesEnter = (action.do === 'key' && /\b(enter|return)\b/i.test(action.key ?? '')) || (action.do === 'type' && /\n/.test(action.text ?? ''));
  const runDialog = front.class === '#32770' && /^run$/i.test(front.title ?? '');
  const ideTerminal = /^terminal\b/i.test(focused?.name ?? ''); // the terminal panel inside VS Code and its relatives
  if (pressesEnter && (TERMINALS.test(front.process ?? '') || runDialog || ideTerminal)) return 'yes'; // runs a command
  // enter or space on a focused button is a click on it
  const press = action.do === 'click' || pressesEnter || (action.do === 'key' && /^space$/i.test(action.key ?? ''));
  if (action.do !== 'click') target = focused;
  if (action.do === 'key' && /shift\+del(ete)?\b/i.test(action.key ?? '')) return 'yes';
  if (action.do === 'key' && /^del(ete)?$/i.test(action.key ?? '') && /^explorer$/i.test(front.process ?? '')) return 'yes';
  if (press && target && PRESSABLE.has(target.type) && target.name.length <= 45) {
    if (NEEDS_YES.test(target.name)) return 'yes';
    if (NEEDS_PAUSE.test(target.name) && level === 'go') level = 'pause';
  }
  return level;
}

const strip = (t) => t.toLowerCase().replace(/\u2019/g, "'").replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim();
export const isStop = (t) => /^(ok(ay)? |no |hey |please )*(stop|wait|cancel|hold on|pause|abort|never ?mind)( (it|that|now|please|stop|wait|there|everything))*$/.test(strip(t));
export const isYes = (t) => /^(yes|yeah|yep|yup|sure|ok|okay|confirm|do it|go ahead|go for it)( (yes|please|do it|go ahead|confirm|sure))*$/.test(strip(t));
export const isNo = (t) => /^(no|nope|nah|don't|do not)( (no|don't|do it|do that|please|thanks))*$/.test(strip(t)) || isStop(t);

const YES_WORDS = new Set('yes yeah yep yup sure ok okay confirm confirmed approve approved absolutely definitely'.split(' '));
const FILLER = new Set('you can may please just now it that this the a on one button link for me go ahead do and so right'.split(' '));
const PRESS_WORDS = new Set('click press hit tap push'.split(' '));
const NEGATIVE = /\b(no|not|never|dont|stop|wait|cancel|but|instead|except|\w+n't)\b/;

/**
 * Does this sentence say yes to the action that is waiting? Every word must be a yes, a filler, or about that very action,
 * so "yes, click the authorize button" counts and "yes but...", "yes, click Cancel" or "yes, and open Gmail" do not.
 * @param pending { do, name } the waiting action and the name of the element it presses
 */
export function confirms(text, pending) {
  if (isYes(text)) return true;
  const said = strip(text).replace(/\bi (already |just )?(said|told you)\b/g, ' ').replace(/\bi (approve|confirm|agree|allow it)\b/g, 'yes').trim();
  if (!said || NEGATIVE.test(said)) return false;
  const presses = pending.do === 'click' || pending.do === 'key';
  const name = new Set(pending.do === 'click' ? strip(pending.name ?? '').split(' ').filter((w) => w && !FILLER.has(w)) : []);
  let yes = /\b(do it|do that|go ahead|you can|you may)\b/.test(said);
  for (const w of said.split(' ')) {
    if (YES_WORDS.has(w) || (presses && PRESS_WORDS.has(w)) || name.has(w)) yes = true;
    else if (!FILLER.has(w)) return false;
  }
  return yes;
}

/** "Close yourself", "quit Ranbot": meant for this app, not for a window on the screen. */
export const isQuit = (t) => /^((ok|okay|hey|please|now|you|can|could|ranbot|ran bot) )*(close|quit|exit|shut down|turn off|switch off|kill)( down| off)? (yourself|(the |this )?(ranbot|ran bot|voice agent|voice assistant))( (down|off|now|please|app))*$/.test(strip(t))
  || /^((ok|okay|please|now|you|can|could) )*(turn|shut|switch) (yourself|ranbot|ran bot|the voice agent) (off|down)( (now|please))*$/.test(strip(t));
