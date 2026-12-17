/**
 * Using other apps for the owner, one step at a time. What may be read or pressed
 * is decided on the Android side (Screen.kt), right before it happens. This is the
 * conversation around it: which question to ask, and when the task is over.
 */
import type { Question, Result } from './run.ts';

export const ACTIONS = ['open', 'look', 'tap', 'hold', 'type', 'replace', 'enter', 'scroll_down', 'scroll_up', 'back'] as const;
export type Action = (typeof ACTIONS)[number];

/** How a step went, as Work.kt tells it. */
export type Step = {
  /**
   * *new*: the owner hasn't allowed this app yet. *ask*: this needs a yes first. *never*, *secret*: off limits.
   * *wait*: Android itself asks the owner something. *home*: the home screen. *back*: Ultron itself is in front. *changed*: not what it was. *failed*: see *why*.
   */
  state: 'ok' | 'new' | 'ask' | 'never' | 'secret' | 'wait' | 'home' | 'back' | 'changed' | 'failed';
  why: string; app: string; name: string;
  /** Something was pressed or typed, whatever the screen did next. */
  acted: boolean;
  screen?: string[]; note?: string;
  what?: 'tap' | 'hold' | 'replace' | 'enter'; button?: string; on?: boolean | null; now?: string; new?: string; about?: string[];
};
export type Phone = {
  start(): Promise<void>;
  step(action: Action | 'allow', number: number, text: string, agreed: boolean): Promise<Step>;
  /** While Android waits for the owner's answer: a moment between two looks. */
  waiting(): Promise<void>;
  /** Apps the owner said "always" to, by their ids. */
  always(app: string): boolean;
};
/** *always*: yes, and don't ask about this app again. */
export type Answer = boolean | 'always';

const GONE = /\b(delete|remove|erase|uninstall|clear|trash|buy|pay|order|purchase|subscribe|checkout)\b|हटा|मिटा|डिलीट|खरीद|भुगतान|ऑर्डर/i;
const ANSWER_MS = 90_000; // how long to wait for the owner's answer to Android itself
const STUCK = 3; // times the same step without any change

export class Screen {
  /** Ultron is at work in another app. */
  started = false;
  private over = '';
  /** The last step ended in an app, so a home screen now is the owner's doing. */
  private inside = false;
  private last = '';
  private same = 0;

  private phone: Phone;
  private ask: (q: Question) => Promise<Answer>;
  private task: { request: string; service: string };
  constructor(phone: Phone, ask: (q: Question) => Promise<Answer>, task: { request: string; service: string }) {
    this.phone = phone;
    this.ask = ask;
    this.task = task;
  }

  /** The owner said no, or took over, or it is off limits: nothing more happens in this task. */
  get finished() {
    return !!this.over;
  }

  /** *text* is the id of the app for "open", and otherwise what to type. */
  async use(action: Action, number: number, text: string): Promise<Result> {
    if (this.over) return { ok: false, say: this.over, data: 'The task is over. Do nothing more; tell the user.' };
    if (!this.started) {
      if (action !== 'open' && action !== 'look') return { ok: false, say: 'Open an app first, or look at the one in front.' };
      await this.phone.start();
      this.started = true;
    }

    let step = await this.phone.step(action, number, text, false);
    for (;;) {
      if (step.state === 'new') {
        const { app, acted } = step;
        if (!this.phone.always(app) && !(await this.ask(this.mayUse(step)))) return this.end(`Okay, I stay out of ${step.name}.`, acted);
        const allowed = await this.phone.step('allow', 0, app, false);
        if (allowed.state !== 'ok') return this.end(allowed.why, acted);
        const opening = action === 'open' && app === text;
        step = { ...(await this.phone.step(opening ? 'open' : 'look', 0, opening ? app : '', false)), acted };
      } else if (step.state === 'ask') {
        if (!(await this.ask(confirm(step)))) return this.end('Okay, I left it at that.', false);
        step = await this.phone.step(action, number, text, true);
        // The screen isn't what the owner saw any more. Asking again without end helps nobody.
        if (step.state === 'ask') return this.end('The screen kept changing, so I didn’t press anything.', false);
      } else if (step.state === 'wait') {
        const { acted } = step;
        for (const end = Date.now() + ANSWER_MS; step.state === 'wait' && Date.now() < end; ) {
          await this.phone.waiting();
          step = await this.phone.step('look', 0, '', false);
        }
        if (step.state === 'wait') return this.end('Your phone is still waiting for your answer, so I stopped.', acted);
        step = { ...step, acted: acted || step.acted };
      } else break;
    }

    const left = step.state === 'home' && this.inside && action !== 'open' && action !== 'back';
    const was = this.inside;
    this.inside = step.state === 'ok' || (this.inside && step.state !== 'home');
    if (left) return this.end('You went to the home screen, so I stopped.', step.acted);
    if (step.state === 'ok') {
      const what = `${action} ${number} ${text} ${step.note ?? ''}`;
      this.same = step.note && what === this.last ? this.same + 1 : 0;
      this.last = what;
      const stuck = this.same >= STUCK - 1 ? ' You did this several times without any effect: try something else, or tell the user what is in the way.' : '';
      return { ok: true, say: `This is ${step.name} now.`, data: { app: step.name, ...(step.note ? { note: step.note + stuck } : {}), screen: step.screen ?? [] } };
    }
    if (step.state === 'back') return was ? this.end('You came back to me, so I stopped.', step.acted) : { ok: false, say: 'Ultron itself is in front. Open an app first.' };
    if (step.state === 'never' || step.state === 'secret') return this.end(step.why, step.acted);
    return { ok: false, say: `${step.acted ? 'That was done. ' : ''}${step.why}` };
  }

  private end(why: string, acted: boolean): Result {
    this.over = why;
    return { ok: false, say: why, data: `${acted ? 'Your last step was done. ' : 'Your last step was NOT done. '}The task is over. Do nothing more; tell the user.` };
  }

  private mayUse(step: Step): Question {
    return {
      title: `Let Ultron use ${step.name}?`,
      lines: [
        `For: “${this.task.request.slice(0, 200)}”`,
        `It reads what is on the screen there, and sends that to ${this.task.service}, your AI service.`,
        'It asks you again before it sends, buys or deletes anything. To stop it, tap its button.',
      ],
      yes: 'This time',
      always: 'Always',
      app: step.app,
    };
  }
}

/** The question before a button is pressed, in words from the screen itself and never from the AI model. */
export function confirm(step: Step): Question {
  const about = step.about ?? [];
  const why = step.why ? [step.why] : [];
  if (step.what === 'replace') {
    return { title: `Replace this text in ${step.name}?`, lines: [`Now: ${(step.now ?? '').slice(0, 400)}`, `New: ${(step.new ?? '').slice(0, 400)}`], yes: 'Replace', danger: true };
  }
  if (step.what === 'enter') return { title: `Press enter in ${step.name}?`, lines: [...about, 'In many apps that sends the text.'], yes: 'Press it' };
  const button = (step.button ?? '').slice(0, 80);
  if (typeof step.on === 'boolean') return { title: `Change “${button}” in ${step.name}?`, lines: [`It is ${step.on ? 'on' : 'off'} now.`, ...why, ...about], yes: step.on ? 'Switch it off' : 'Switch it on' };
  const way = step.what === 'hold' ? 'Hold' : 'Tap';
  return {
    title: button ? `${way} “${button}” in ${step.name}?` : `${way} a button without a name in ${step.name}?`,
    lines: [...why, ...about], yes: `${way} it`, danger: GONE.test(`${step.button} ${about[0] ?? ''}`),
  };
}
