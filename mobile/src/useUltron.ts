import * as Haptics from 'expo-haptics';
import { fetch } from 'expo/fetch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppRegistry, AppState, Platform } from 'react-native';
import { SERVICES, problem, think, type Ai, type Done, type Message } from './brain';
import { newOrbInputs, type Phase } from './orbStates';
import { allowed, groupsOn, parseCommand, stamp, type Args } from './phone/commands';
import { findApp } from './phone/apps';
import { canUseApps, care, reachOn, type App } from './phone/care';
import { aim, isAgain, pick } from './phone/here';
import { matchApp } from './phone/sizes';
import { runTool, type Question, type Result } from './phone/run';
import { Screen, type Answer, type Step } from './phone/screen';
import { aloud, onlyName, whileLocked, yesNo } from './phone/spoken';
import { toolsFor } from './phone/tools';
import type { Settings } from './storage';
import { cleanForSpeech, speakable, systemPrompt, takeSentences, toolLabel } from './text';
import { SILENT, doneTalking, hear, say } from './voice';

export type Line = { id: number; role: 'user' | 'ultron' | 'note'; text: string };

/** A change to the phone waiting for the owner's tap. */
export type Pending = Question & { answer: (yes: Answer) => void };

const HISTORY = 12;
const ANSWER_MS = 90_000; // an unanswered question counts as no
const NEEDS_AI = 'For that I need an AI model. Add one in Settings; until then I can do simple phone commands.';

const SLOW_MS = 2500; // before Ultron says that it is on it
const MOMENT = { en: ['One moment.', 'On it.', 'Let me see.'], hi: ['एक पल।', 'अभी करता हूँ।', 'देखता हूँ।'] };

/**
 * What made Ultron listen. *tap*: the owner. *again*: the conversation goes on by itself.
 * *called*: "Hey Ultron". What they say right after it, in one breath, comes too early for the
 * phone's speech recognition, and half a command can mean the opposite. So Ultron says "Yes?" first.
 */
type How = 'tap' | 'again' | 'called';
const UNLOCK_S = 30;

const buzz = () => {
  if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
};
const inFront = () => AppState.currentState === 'active';
/** Back to the app the owner was in before Ultron. No timer here: React Native stops them as soon as Ultron is behind. */
const goBehind = () => new Promise<void>((done) => {
  const sub = AppState.addEventListener('change', () => inFront() || (sub.remove(), done()));
  const stay = () => (sub.remove(), done());
  void care!.behind().then((went) => (went && inFront() ? undefined : stay()), stay);
});
const moment = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// React Native stops timers behind another app, unless a task like this one runs. See "busy" in PhoneCareModule.kt.
let working = false;
let release = () => {};
if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask('UltronBusy', () => () => new Promise<void>((done) => {
    if (working) release = done;
    else done();
  }));
}

/** One conversation with Ultron: listen, think, speak, and stop on demand. In its own app, or on its button over another one. */
export function useUltron(ai: Ai, settings: Settings, onSettings: (s: Settings) => void, onShow: (screen: NonNullable<Result['show']>) => void) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [lines, setLines] = useState<Line[]>([]);
  const [tool, setTool] = useState(''); // the tool in use, in words
  const [heard, setHeard] = useState(''); // what is being said right now
  const [question, setQuestion] = useState<Pending | null>(null); // a change waits for a yes
  const [front, setFront] = useState(inFront);

  const orb = useRef(newOrbInputs());
  const cfg = useRef(settings);
  cfg.current = settings;
  const model = useRef(ai);
  model.current = ai;
  const history = useRef<Message[]>([]);
  const turn = useRef<AbortController | null>(null); // the turn in progress; aborting it stops everything
  const lineId = useRef(0);
  const screen = useRef<Screen | null>(null); // the work in other apps, in this turn
  const installed = useRef<App[]>([]); // what "open …" or "unfreeze …" can mean on this phone
  const began = useRef(0); // the last line before this turn
  const asked = useRef(''); // the last request, for "try again"
  const spokenTurn = useRef(false); // this request was spoken, so questions are too
  const mouth = useRef(Promise.resolve()); // one sentence after another
  const waits = useRef(false); // for the owner's yes or no
  const unheard = useRef<AbortSignal | null>(null); // the turn in which speaking failed: no more tries in it
  const silent = useRef(''); // why the owner can't hear Ultron; told once
  const fresh = useRef(false); // the last turn wasn't seen in Ultron's own app

  useEffect(() => {
    const look = () => void care?.apps(false).then((all) => (installed.current = all.filter((a) => a.opens || a.frozen)), () => undefined);
    look();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && look());
    return () => sub.remove();
  }, []);

  const go = useCallback((p: Phase) => {
    orb.current.phase = p;
    if (p !== 'listening') {
      orb.current.level = 0;
      setHeard('');
    }
    if (p !== 'thinking') setTool('');
    setPhase(p);
  }, []);

  const add = useCallback((role: Line['role'], text: string) => {
    const id = ++lineId.current;
    setLines((l) => [...l.slice(-80), { id, role, text }]);
    return id;
  }, []);

  /** Start a new turn; whatever was going on stops. */
  const begin = useCallback(() => {
    turn.current?.abort();
    const t = new AbortController();
    t.signal.addEventListener('abort', () => void care?.screenEnd().catch(() => undefined));
    turn.current = t;
    orb.current.tools = 0;
    orb.current.effort = 'easy';
    fresh.current = true;
    began.current = lineId.current;
    return t.signal;
  }, []);

  const stop = useCallback(() => {
    turn.current?.abort();
    turn.current = null;
    go('idle');
  }, [go]);

  /** Voice it after what is being said already. *moves*: the orb shows it. */
  const voice = useCallback((words: string, signal: AbortSignal, moves = true): Promise<void> => {
    const clean = cleanForSpeech(words);
    if (!cfg.current.speak || !speakable(clean)) return mouth.current;
    mouth.current = mouth.current.then(async () => {
      // Its button shows over other apps, so it may talk there too.
      if (signal.aborted || unheard.current === signal || (AppState.currentState === 'background' && !(await reachOn()))) return;
      if (moves) go('speaking');
      const how = await say(clean, signal);
      if (how === 'said') silent.current = '';
      const why = SILENT[how];
      if (why) unheard.current = signal;
      if (why && silent.current !== how) {
        silent.current = how;
        add('note', why);
      }
    }).catch(() => undefined);
    return mouth.current;
  }, [add, go]);

  const fail = useCallback(
    (e: unknown, signal?: AbortSignal) => {
      orb.current.errorAt = Date.now();
      const words = e instanceof Error ? e.message : 'Something went wrong.';
      add('note', words);
      if (!signal) return go('idle');
      // Whoever talks to Ultron isn't looking at the screen: what went wrong is said as well.
      void voice(words, signal).then(() => !signal.aborted && go('idle'));
    },
    [add, go, voice],
  );

  const listenRef = useRef<(how?: How) => Promise<void>>(async () => {});

  /** Stopping the turn, or no answer, counts as no. */
  const ask = useCallback(
    (q: Question, signal: AbortSignal) =>
      new Promise<Answer>((resolve) => {
        if (signal.aborted) return resolve(false);
        const ears = new AbortController();
        const answer = (yes: Answer) => {
          clearTimeout(timer);
          ears.abort();
          waits.current = false;
          signal.removeEventListener('abort', no);
          setQuestion(null);
          if (yes === 'always' && q.app && !cfg.current.apps.includes(q.app)) onSettings({ ...cfg.current, apps: [...cfg.current.apps, q.app] });
          resolve(yes);
        };
        const no = () => answer(false);
        const timer = setTimeout(no, ANSWER_MS);
        signal.addEventListener('abort', no);
        waits.current = true;
        setQuestion({ ...q, answer });
        buzz();
        if (!spokenTurn.current) return;
        // Asked aloud, and a spoken yes or no is enough. What can't be undone still needs a tap.
        void (async () => {
          await voice(aloud(q), ears.signal, false);
          for (let i = 0; i < 2 && !q.danger && !ears.signal.aborted; i++) {
            const said = await hear(cfg.current.language, ears.signal, { start: buzz, level: () => {}, words: () => {} }).catch(() => '');
            if (ears.signal.aborted) return;
            const meant = yesNo(said);
            if (meant !== null) return answer(meant === 'always' && !q.always ? true : meant);
            if (i === 0) await voice(cfg.current.language === 'hi' ? 'हाँ या नहीं?' : 'Sorry, yes or no?', ears.signal, false);
          }
        })();
      }),
    [onSettings, voice],
  );
  /** Do something on this phone. */
  const act = useCallback((name: string, args: Args, signal: AbortSignal): Promise<Result> => {
    return runTool(name, args, cfg.current.access, async (q) => !!(await ask(q, signal)), screen.current ?? undefined).then((r) => {
      if (r.show && !signal.aborted) {
        onShow(r.show);
        // The page is in Ultron's own app.
        if (!inFront()) void care?.hand('view', 'com.openultron.mobile', '', '').catch(() => undefined);
      }
      return r;
    });
  }, [ask, onShow]);

  const respond = useCallback(
    async (text: string, signal: AbortSignal, spoken: boolean) => {
      go('thinking');
      add('user', text);
      const again = !!asked.current && isAgain(text);
      const meant = again ? asked.current : text;
      asked.current = meant;
      history.current.push({ role: 'user', content: again ? `${text} (Do this again: ${meant})` : text });
      const s = cfg.current;
      const groups = groupsOn(s.access).filter((g) => (g !== 'care' || care) && (g !== 'screen' || canUseApps));
      const { service, url } = model.current;
      const work = new Screen(
        {
          start: () => care!.screenStart(),
          step: async (...step) => JSON.parse(await care!.screenStep(...step)) as Step,
          waiting: () => new Promise((r) => setTimeout(r, 1000)),
          always: (app) => cfg.current.apps.includes(app),
        },
        (q) => ask(q, signal),
        { request: meant, service: service === 'other' ? url.replace(/^https?:\/\//, '').replace(/\/.*/, '') : SERVICES[service].name },
      );
      screen.current = work;

      // Each finished sentence is voiced in order, so speech starts early.
      const talks = await reachOn();
      const speak = (sentence: string) => void voice(sentence, signal);
      // A longer job is silent for a while. Whoever asked by voice hears that it was understood.
      const soon = spoken ? setTimeout(() => {
        const ways = MOMENT[s.language];
        if (!signal.aborted && !full && !waits.current) void voice(ways[id % ways.length], signal, false);
      }, SLOW_MS) : undefined;

      const id = add('ultron', '');
      let full = '';
      let pending = '';
      const show = () => {
        const shown = cleanForSpeech(full);
        setLines((l) => l.map((x) => (x.id === id ? { ...x, text: shown } : x)));
      };
      const using = (name: string, start: boolean) => {
        if (signal.aborted) return; // a newer turn shows its own
        orb.current.tools = Math.max(0, orb.current.tools + (start ? 1 : -1));
        setTool(start ? toolLabel(name) : '');
      };
      const tell = (words: string) => {
        full = words;
        show();
        takeSentences(`${full} `).sentences.forEach(speak);
      };
      try {
        const isHere = (name: string) => matchApp(installed.current, name).length > 0 || installed.current.some((a) => findApp(name)?.android?.includes(a.id));
        const front = inFront() || !care ? '' : await care.front().catch(() => '');
        let command = parseCommand(meant, new Date(), (name) => matchApp(installed.current, name).length > 0);
        // "Open messages" over LinkedIn, on a phone without an app of that name, means the ones in LinkedIn.
        if (front && command?.name === 'phone_open_app' && installed.current.length && !isHere(String(command.args.name))) command = null;
        const target = command || !groups.includes('screen') ? null : aim(meant, !!front, isHere);

        // Look first: then it is either plainly there, or the AI model starts from what is really on the screen.
        const steps: Done[] = [];
        if (target) {
          const step = async (args: Args) => {
            using('phone_use_app', true);
            const result = await act('phone_use_app', args, signal);
            using('phone_use_app', false);
            steps.push({ name: 'phone_use_app', args, result });
            return { result, screen: (result.data as { screen?: string[] } | undefined)?.screen ?? [], note: (result.data as { note?: string } | undefined)?.note };
          };
          if (!target.app && talks && inFront()) {
            await goBehind();
            for (let i = 0; i < 10 && !(await care!.front().catch(() => '')); i++) await moment(200);
          }
          let seen = await step(target.app ? { action: 'open', name: target.app } : { action: 'look' });
          let there = target.thing ? pick(seen.screen, target.thing) : null;
          // An app that just opened may still be loading.
          for (let i = 0; i < 3 && !there && target.thing && target.app && seen.result.ok && !signal.aborted; i++) {
            await moment(1000);
            steps.length = 0;
            seen = await step({ action: 'look' });
            there = pick(seen.screen, target.thing);
          }
          if (there && !signal.aborted) {
            seen = await step({ action: 'tap', number: there.number });
            if (seen.result.ok && !seen.note) {
              if (!signal.aborted) tell(`I opened ${there.name}.`);
            }
          }
          if (signal.aborted) return;
          if (!full && (work.finished || seen.result.show)) tell(seen.result.say);
        }

        if (full) {
          // Done, or the owner said no.
        } else if (command && allowed(command.name, s.access)) {
          // Simple phone commands need no AI model, and work offline.
          using(command.name, true);
          const result = await act(command.name, command.args, signal);
          using(command.name, false);
          if (signal.aborted) return;
          tell(result.say);
        } else if (problem(model.current)) tell(NEEDS_AI);
        else {
          const messages: Message[] = [
            { role: 'system', content: systemPrompt(s, groups.length ? stamp(new Date()) : '', groups.includes('screen'), groups.includes('screen') ? front : '') },
            // A worked example holds the persona better than the prompt alone.
            { role: 'user', content: 'Who are you, and are you made by NVIDIA?' },
            { role: 'assistant', content: 'I am Ultron, an Artificial Intelligence created by your creator.' },
            ...history.current.slice(-HISTORY),
          ];
          for await (const item of think(model.current, messages, toolsFor(groups), (name, args) => act(name, args, signal), signal, fetch, undefined, steps)) {
            if (signal.aborted) return;
            if (typeof item === 'string') {
              full += item;
              show();
              const { sentences, rest } = takeSentences(pending + item);
              pending = rest;
              // What it says between two steps in another app is for nobody; the last words are.
              if (work.started) pending = sentences.join(' ') + (sentences.length ? ' ' : '') + rest;
              else sentences.forEach(speak);
            } else if (item.type === 'effort') orb.current.effort = item.level;
            else {
              if (item.phase === 'start' && work.started) full = pending = '';
              using(item.name, item.phase === 'start');
            }
          }
          if (work.started) await care!.screenEnd();
          const { sentences, rest } = takeSentences(pending);
          sentences.forEach(speak);
          speak(rest);
        }
        if (signal.aborted) return;
        if (full.trim()) history.current.push({ role: 'assistant', content: cleanForSpeech(full) });
        await mouth.current;
        if (signal.aborted) return;
        if (!full.trim()) throw new Error('The AI model gave no answer. Try again, or pick another one in Settings.');
        orb.current.doneAt = Date.now();
        go('idle');
        // Over another app it listens again only when it asked something: else it would hear that app.
        if (spoken && s.handsFree && (inFront() || /[?？]\s*$/.test(full))) void listenRef.current('again');
      } catch (e) {
        if (!signal.aborted) fail(e, signal);
      } finally {
        clearTimeout(soon);
        if (screen.current === work) {
          screen.current = null;
          if (work.started) void care!.screenEnd().catch(() => undefined);
        }
        setLines((l) => l.filter((x) => x.id !== id || x.text)); // no empty bubbles
      }
    },
    [act, add, ask, fail, go, voice],
  );

  const listen = useCallback(async (how: How = 'tap') => {
    const signal = begin();
    spokenTurn.current = true;
    if (!inFront()) {
      go('thinking'); // shows on the button at once, and keeps timers running
      setTool('Getting ready');
    }
    try {
      const hindi = cfg.current.language === 'hi';
      if (how === 'called') await voice(hindi ? 'जी?' : 'Yes?', signal, false);
      if (signal.aborted) return;
      let said = await hear(cfg.current.language, signal, {
        start: () => {
          if (signal.aborted) return;
          buzz();
          orb.current.wakeAt = Date.now();
          go('listening');
        },
        level: (n) => (orb.current.level = n),
        words: setHeard,
      });
      if (signal.aborted) return;
      if (how === 'called' && onlyName(said)) said = '';
      if (said && care && (await care.locked().catch(() => false)) && !whileLocked(parseCommand(said))) {
        go('thinking');
        await voice(hindi ? 'फ़ोन अनलॉक कीजिए, फिर मैं यह करता हूँ।' : 'Unlock your phone and I’ll do it.', signal, false);
        const open = await care.unlocked(UNLOCK_S).catch(() => false);
        if (signal.aborted) return;
        if (!open) {
          add('note', `The phone stayed locked, so I didn’t do this: “${said}”`);
          return go('idle');
        }
      }
      // Silence after the owner's own tap gets an answer. Otherwise it only ends the conversation.
      if (said) await respond(said, signal, true);
      else if (how !== 'tap') go('idle');
      else throw new Error(cfg.current.language === 'hi' ? 'मैंने कुछ नहीं सुना। फिर से टैप करके बोलिए।' : 'I didn’t hear anything. Tap and say it again.');
    } catch (e) {
      if (!signal.aborted) fail(e, signal);
    }
  }, [add, begin, fail, go, respond, voice]);
  listenRef.current = listen;

  /** Tapping the orb or the button: talk, finish talking, or cut Ultron off. */
  const tap = useCallback(() => {
    const p = orb.current.phase;
    if (p === 'idle') void listen();
    else if (p === 'listening') {
      buzz();
      doneTalking();
    } else stop();
  }, [listen, stop]);

  const send = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t) return;
      const signal = begin();
      spokenTurn.current = false;
      void respond(t, signal, false);
    },
    [begin, respond],
  );

  const clear = useCallback(() => {
    stop();
    history.current = [];
    asked.current = '';
    setLines([]);
  }, [stop]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      setFront(s === 'active');
      // Leaving Ultron ends listening. A turn that is thinking goes on: opening another app may be what it was asked to do.
      if (s === 'background' && orb.current.phase === 'listening') stop();
      if (s === 'background' && orb.current.phase === 'speaking') void reachOn().then((on) => !on && !inFront() && stop());
      // Opening Ultron while it works in another app means: stop, I take over.
      if (s === 'active' && screen.current?.started) {
        stop();
        add('note', 'You came back, so I stopped.');
      }
    });
    return () => sub.remove();
  }, [add, stop]);

  // -- the button over other apps ----------------------------------------------------------

  const pending = useRef(question);
  pending.current = question;
  const touched = useRef((_what: string, _text: string) => {});
  touched.current = (what, text) => {
    if (what === 'tap') tap();
    else if (what === 'wake') orb.current.phase === 'idle' && void listen('called');
    else if (what === 'text') send(text);
    else if (what === 'close') stop();
    else pending.current?.answer(what === 'always' ? 'always' : what === 'yes');
  };
  useEffect(() => {
    if (!care) return;
    const hands = care.addListener('onHands', (e) => setTool(`Clearing caches: ${e.name}, ${e.at} of ${e.of}`));
    const sub = care.addListener('onBubble', (e) => touched.current(e.what, e.text));
    void (async () => {
      const first = await care!.hearBubble(true).catch(() => null);
      if (!first) return;
      // Android had closed Ultron, so the button had to open it. The owner was in another app, and goes back there.
      await goBehind();
      touched.current(first.what, first.text);
    })();
    return () => {
      hands.remove();
      sub.remove();
      void care!.hearBubble(false).catch(() => undefined);
    };
  }, []);

  const busy = phase !== 'idle';
  useEffect(() => {
    if (!care || !busy) return;
    working = true;
    void care.busy().catch(() => undefined);
    return () => {
      working = false;
      release();
      release = () => {};
    };
  }, [busy]);

  useEffect(() => {
    if (!care) return;
    if (front && !busy) fresh.current = false;
    const turns = fresh.current ? lines.filter((l) => l.id > began.current) : [];
    const told = phase === 'listening' ? '' : turns.filter((l) => l.role !== 'user').map((l) => l.text).filter(Boolean).join('\n');
    void care.show(JSON.stringify({
      front, phase,
      status: question ? 'Ultron asks' : phase === 'listening' ? 'Listening… Tap the button when you’re done' : phase === 'thinking' ? `${tool || 'Thinking'}…` : 'Ultron',
      heard: phase === 'listening' ? heard : turns.findLast((l) => l.role === 'user')?.text ?? '',
      text: told,
      question: question && { title: question.title, lines: question.lines, yes: question.yes, always: question.always },
    })).catch(() => undefined);
  }, [front, phase, busy, tool, heard, lines, question]);

  useEffect(
    () => () => turn.current?.abort(),
    [],
  );

  return { phase, lines, working: tool, heard, question, orb, tap, send, stop, clear };
}
