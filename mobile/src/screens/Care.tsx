import Feather from '@expo/vector-icons/Feather';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, Image, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { askForFiles, block, care, getShizuku, reachOn, type App, type AppAction, type Blocks, type BuiltIn, type CareAccess, type ControlState, type Done, type Found, type Kind, type Moved, type Overview, type Part, type Permit, type Scan, type Trashed, type Using } from '../phone/care';
import { PERMISSION, advice, ago, beforeBlock, choosable, cleared, did, ofKind, picked, plain, reason, setup, shelf, size, slowing, sortApps, undoable, unusedFor, used, verdict, withCache, without, type Shelf, type Sort } from '../phone/sizes';
import { runTool } from '../phone/run';
import { DEFAULTS } from '../storage';
import { C } from '../theme';
import { Button, Sheet, Tabs } from '../ui';

export type Tab = 'clean' | 'speed' | 'apps' | 'built' | 'undo';
const TABS: [Tab, string][] = [['clean', 'Clean'], ['speed', 'Speed'], ['apps', 'Apps'], ['built', 'Built-in'], ['undo', 'Undo']];

const KINDS: [Kind, string, string][] = [
  ['junk', 'Junk', 'Unfinished downloads and temporary files, a week old or more'],
  ['leftover', 'Left by removed apps', 'Folders of apps that are no longer installed'],
  ['duplicate', 'Duplicates', 'Exact copies. One of each always stays'],
  ['apk', 'App installers', 'Not needed once the app is installed'],
  ['download', 'Old downloads', 'In Downloads for more than 90 days'],
  ['large', 'Large files', 'Bigger than 50 MB'],
];

/**
 * Android 14 keeps the data of a removed built-in app. Android 9 deletes it, whatever it is asked. The versions in between
 * are not tested, so there the owner is warned too.
 */
const KEEPS_DATA = Number(Platform.Version) >= 34;

/** See what fills this phone, and clear it. Nothing is deleted before the owner has seen it. */
export function Care({ open, first, onClose }: { open: boolean; first: Tab; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>(first);
  useEffect(() => {
    if (open) setTab(first);
  }, [open, first]);
  const [access, setAccess] = useState<CareAccess | null>(null);
  const [power, setPower] = useState<ControlState>('missing');
  const [reach, setReach] = useState(false); // Ultron can press buttons in Android's settings itself
  const [emptied, setEmptied] = useState(0); // counts changes made in the trash
  // Android grants these in its own settings, so look again after every return.
  useEffect(() => {
    if (!open) return;
    const look = () => {
      void care!.access().then(setAccess, () => undefined);
      void care!.controlState().then(setPower, () => undefined);
      void reachOn().then(setReach);
    };
    look();
    // Shizuku can also start or stop while this is open.
    const timer = setInterval(look, 3000);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && look());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [open]);
  return (
    <Sheet title="Phone care" open={open} onClose={onClose}>
      <Tabs tabs={TABS} value={tab} onPick={setTab} />
      {open && access && (
        <>
          {/* Kept alive, so a look at Apps doesn't lose a scan. Not collapsable: React Native would drop this plain view and
              make it again each time it is hidden, sometimes forgets to, and then crashes. */}
          <View collapsable={false} style={tab === 'clean' ? s.fill : s.gone}>
            <Clean access={access} power={power} reach={reach} emptied={emptied} />
          </View>
          {tab === 'speed' && <Speed power={power} />}
          {tab === 'apps' && <Apps usage={access.usage} power={power} reach={reach} />}
          {tab === 'built' && <BuiltInApps power={power} />}
          {tab === 'undo' && <Undo power={power} files={access.files} onChange={() => setEmptied((n) => n + 1)} />}
        </>
      )}
    </Sheet>
  );
}

function Allow({ title, why, button, onPress }: { title: string; why: string; button: string; onPress: () => void }) {
  return (
    <View style={s.card}>
      <Text style={s.name}>{title}</Text>
      <Text style={s.help}>{why}</Text>
      <Button title={button} onPress={onPress} />
    </View>
  );
}

const Tick = ({ on, some }: { on: boolean; some?: boolean }) => (
  <View style={[s.tick, (on || some) && s.tickOn]}>{on || some ? <Feather name={on ? 'check' : 'minus'} size={16} color={C.onAccent} /> : null}</View>
);

function Use() {
  const [o, setO] = useState<Overview | null>(null);
  useEffect(() => {
    const look = () => void care!.overview().then(setO, () => undefined);
    look();
    const sub = AppState.addEventListener('change', (x) => x === 'active' && look());
    return () => sub.remove();
  }, []);
  if (!o) return <View style={{ height: 120 }} />;
  const used = o.storageTotal - o.storageFree;
  const apps = Math.min(o.appsSize ?? 0, used);
  const part = (n: number) => `${(n / o.storageTotal) * 100}%` as const;
  const facts = [
    `Memory: ${size(o.ramFree)} free of ${size(o.ramTotal)}`,
    o.batteryTemperature === null ? '' : `Battery: ${Math.round(o.batteryTemperature)} °C${o.batteryHealth ? `, ${o.batteryHealth} health` : ''}${o.batteryCycles ? `, ${o.batteryCycles} charges` : ''}`,
    `${o.model}, Android ${o.android}`,
  ].filter(Boolean);
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.big}>{size(used)} used of {size(o.storageTotal)}</Text>
      <View style={s.bar}>
        {apps > 0 && <View style={{ width: part(apps), backgroundColor: C.accent }} />}
        <View style={{ width: part(used - apps), backgroundColor: apps ? C.warn : C.accent }} />
      </View>
      {apps > 0 && (
        <View style={s.keys}>
          <View style={[s.key, { backgroundColor: C.accent }]} />
          <Text style={s.small}>Apps {size(apps)}</Text>
          <View style={[s.key, { backgroundColor: C.warn, marginLeft: 12 }]} />
          <Text style={s.small}>Files and system {size(used - apps)}</Text>
        </View>
      )}
      <Text style={s.text}>{advice(o)}</Text>
      {facts.map((f) => (
        <Text key={f} style={s.small}>
          {f}
        </Text>
      ))}
    </View>
  );
}

type Row = { key: string; kind: Kind; file?: Found };

function Clean({ access, power, reach, emptied }: { access: CareAccess; power: ControlState; reach: boolean; emptied: number }) {
  const [scan, setScan] = useState<Scan | null>(null);
  const [found, setFound] = useState<Found[]>([]);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [shut, setShut] = useState<Set<Kind>>(new Set());
  const [seen, setSeen] = useState<{ files: number; stage: string } | null>(null); // scanning
  const [moving, setMoving] = useState(false);
  const [done, setDone] = useState<Moved | null>(null);
  const [error, setError] = useState('');
  const [caches, setCaches] = useState(''); // what clearing them did
  const [round, setRound] = useState(0); // a new one rereads the free space
  const list = useRef<FlatList<Row>>(null);

  // The trash was changed on its own page, so "Undo" here may no longer be possible.
  useEffect(() => {
    setDone(null);
    setRound((n) => n + 1);
  }, [emptied]);
  // Opening the trash clears what is older than 30 days.
  useEffect(() => {
    if (access.files) void care!.trash().catch(() => undefined);
  }, [access.files]);

  useEffect(() => {
    const sub = care!.addListener('onScan', setSeen);
    return () => {
      sub.remove();
      void care!.cancelScan();
    };
  }, []);

  const start = async () => {
    setError('');
    setDone(null);
    setSeen({ files: 0, stage: 'looking' });
    try {
      const result = await care!.scan();
      setScan(result);
      setFound(result.found);
      setChosen(picked(result.found));
      setShut(new Set(KINDS.map(([k]) => k))); // an overview first
    } catch (e) {
      setError(reason(e));
    }
    setSeen(null);
  };

  const move = async () => {
    setMoving(true);
    setError('');
    try {
      const result = await care!.discard([...chosen]);
      const failed = new Set(result.failed.map((f) => f.id));
      setFound((all) => without(all, new Set([...chosen].filter((id) => !failed.has(id)))));
      setChosen(new Set());
      setDone(result);
      list.current?.scrollToOffset({ offset: 0 });
    } catch (e) {
      setError(reason(e));
    }
    setMoving(false);
  };

  const settle = async (act: () => Promise<unknown>, again: boolean) => {
    setMoving(true);
    await act().catch((e) => setError(reason(e)));
    setMoving(false);
    setDone(null);
    setRound((n) => n + 1);
    if (again) void start();
  };

  const toggle = useCallback((ids: number[], on: boolean) => {
    setChosen((was) => {
      const next = new Set(was);
      for (const id of ids) if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const flip = useCallback((id: number) => setChosen((was) => new Set(was.has(id) ? [...was].filter((x) => x !== id) : [...was, id])), []);

  const groups = useMemo(() => new Map(KINDS.map(([k]) => [k, ofKind(found, k)] as const)), [found]);
  const rows = useMemo(
    () => KINDS.flatMap(([kind]): Row[] => {
      const files = groups.get(kind)!;
      if (!files.length) return [];
      return [{ key: kind, kind }, ...(shut.has(kind) ? [] : files.map((file) => ({ key: `${kind}-${file.id}`, kind, file })))];
    }),
    [groups, shut],
  );
  const bytes = useMemo(() => found.reduce((n, f) => n + (chosen.has(f.id) ? f.size : 0), 0), [found, chosen]);
  const cut = scan ? KINDS.some(([k]) => scan.totals[k].count > scan.found.filter((f) => f.kinds.includes(k) && (k !== 'duplicate' || !f.keep)).length) : false;

  const head = (
    <View style={s.head}>
      <Use key={round} />
      {!access.files ? (
        <Allow
          title="Let Ultron look for files to clear"
          why={`${Number(Platform.Version) >= 30 ? 'Android calls this “All files access”. ' : ''}Ultron lists junk, copies and large files here on your phone. The list isn’t sent anywhere.`}
          button="Allow file access"
          onPress={() => void askForFiles().catch((e) => setError(reason(e)))}
        />
      ) : seen ? (
        <View style={s.card}>
          <Text style={s.name} accessibilityLiveRegion="polite">
            {seen.stage === 'comparing' ? 'Comparing files of the same size…' : 'Looking through your files…'}
          </Text>
          <Text style={s.help}>{seen.files.toLocaleString()} files so far</Text>
          <Button title="Stop" quiet onPress={() => void care!.cancelScan()} />
        </View>
      ) : (
        <Button title={scan ? 'Scan again' : 'Scan for things to clear'} quiet={!!scan} disabled={moving} onPress={() => void start()} />
      )}
      {error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      {done && (
        <View style={s.card} accessibilityLiveRegion="polite">
          <Text style={s.name}>
            {done.moved.length ? `Moved ${count(done.moved.length)} to the trash, ${size(done.bytes)}` : 'Nothing was moved'}
          </Text>
          {done.failed.slice(0, 4).map((f) => (
            <Text key={f.id} style={s.help}>
              {f.name}: {f.why}
            </Text>
          ))}
          {done.failed.length > 4 && <Text style={s.help}>And {done.failed.length - 4} more stayed.</Text>}
          {done.moved.length > 0 && (
            <>
              <Text style={s.help}>They are under Undo now. The space is free once they are deleted. That happens after 30 days, when you next open Phone care.</Text>
              <View style={s.pair}>
                <View style={s.fill}>
                  <Sure title="Delete now" again="Delete for good?" disabled={moving} onPress={() => void settle(() => care!.deleteForever(done.moved), false)} />
                </View>
                <View style={s.fill}>
                  <Button title="Undo" quiet disabled={moving} onPress={() => void settle(() => care!.restore(done.moved), true)} />
                </View>
              </View>
            </>
          )}
        </View>
      )}
      {scan && !seen && (
        <Text style={s.help}>
          {rows.length ? `Checked ${scan.files.toLocaleString()} files. Tick what should go.` : `Checked ${scan.files.toLocaleString()} files. There is nothing to clear.`}
          {cut ? ' Only the largest of each kind are listed.' : ''}
        </Text>
      )}
    </View>
  );

  const clearCaches = async () => {
    setMoving(true);
    setCaches('');
    try {
      if (power === 'ready') setCaches(cleared((await care!.control('clear_caches', '')).freed));
      else if (reach && access.usage) {
        const some = withCache(await care!.apps(true));
        if (!some.length) setCaches('Your apps’ caches are almost empty already.');
        else {
          const { done, freed } = await care!.clearCachesOf(some.map((a) => a.id));
          setCaches(done ? cleared(freed, done) : 'I couldn’t find the “Clear cache” button on this phone.');
        }
      }
      else if (await care!.clearCaches()) setCaches('The caches in shared storage are cleared.');
      setRound((n) => n + 1);
    } catch (e) {
      setCaches(reason(e));
    }
    setMoving(false);
  };
  const every = power === 'ready' || (reach && access.usage);
  const cacheCard = !seen && (every || (access.files && Number(Platform.Version) >= 30)) ? (
    <View style={[s.card, { marginTop: 20 }]}>
      <Text style={s.name}>App caches</Text>
      <Text style={s.help}>
        {every
          ? `Empties the temporary files of your apps. Accounts, chats, photos and settings stay. Apps make these files again when needed, so do it when space is short, not every day.${power === 'ready' ? '' : ' Ultron does it on Android’s page for each app, which takes a few seconds per app.'}`
          : 'Android asks you first, then empties the cache folders that apps keep in shared storage. Apps make them again when needed.'}
      </Text>
      {every ? (
        <Sure title={moving ? 'Working…' : 'Clear every app’s cache'} again="Clear them all?" disabled={moving} onPress={() => void clearCaches()} />
      ) : (
        <Button title="Clear app caches" quiet disabled={moving} onPress={() => void clearCaches()} />
      )}
      {caches ? <Text style={s.text} accessibilityLiveRegion="polite">{caches}</Text> : null}
    </View>
  ) : undefined;

  return (
    <View style={s.fill}>
      <FlatList
        keyboardShouldPersistTaps="handled"
        ref={list}
        data={seen ? [] : rows}
        keyExtractor={(r) => r.key}
        ListHeaderComponent={head}
        ListFooterComponent={cacheCard}
        contentContainerStyle={s.page}
        initialNumToRender={10}
        windowSize={7}
        renderItem={({ item: { kind, file } }) =>
          file ? (
            <FileRow file={file} on={chosen.has(file.id)} stays={kind === 'duplicate' && file.keep} onPress={flip} />
          ) : (
            <KindRow
              kind={kind}
              files={groups.get(kind)!}
              chosen={chosen}
              shut={shut.has(kind)}
              onShut={() => setShut((was) => new Set(was.has(kind) ? [...was].filter((k) => k !== kind) : [...was, kind]))}
              onAll={(on) => toggle(choosable(found, kind).map((f) => f.id), on)}
            />
          )
        }
      />
      {chosen.size > 0 && !seen && (
        <View style={s.foot}>
          <Button title={moving ? 'Moving…' : `Move ${count(chosen.size)} to the trash · ${size(bytes)}`} disabled={moving} onPress={() => void move()} />
        </View>
      )}
    </View>
  );
}

const count = (n: number, what = 'item') => `${n.toLocaleString()} ${what}${n === 1 ? '' : 's'}`;

function KindRow({ kind, files, chosen, shut, onShut, onAll }: { kind: Kind; files: Found[]; chosen: Set<number>; shut: boolean; onShut: () => void; onAll: (on: boolean) => void }) {
  const [, title, help] = KINDS.find(([k]) => k === kind)!;
  const can = files.filter((f) => kind !== 'duplicate' || !f.keep);
  const on = can.filter((f) => chosen.has(f.id)).length;
  return (
    <View style={s.kind}>
      <Pressable
        style={s.tickBox}
        onPress={() => onAll(on < can.length)}
        accessibilityRole="checkbox"
        accessibilityLabel={`All of ${title}`}
        accessibilityState={{ checked: on === can.length ? true : on ? 'mixed' : false }}
      >
        <Tick on={on === can.length} some={on > 0} />
      </Pressable>
      <Pressable style={s.kindText} onPress={onShut} accessibilityRole="button" accessibilityState={{ expanded: !shut }} accessibilityLabel={`${title}, ${count(can.length)}, ${size(can.reduce((n, f) => n + f.size, 0))}`}>
        <View style={s.fill}>
          <Text style={s.name}>{title}</Text>
          <Text style={s.small}>{help}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={s.name}>{size(can.reduce((n, f) => n + f.size, 0))}</Text>
          <Text style={s.small}>{count(can.length)}</Text>
        </View>
        <Feather name={shut ? 'chevron-down' : 'chevron-up'} size={20} color={C.muted} />
      </Pressable>
    </View>
  );
}

const PICTURE = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

const FileRow = memo(function FileRow({ file, on, stays, onPress }: { file: Found; on: boolean; stays: boolean; onPress: (id: number) => void }) {
  return (
    <Pressable
      style={s.file}
      disabled={stays}
      onPress={() => onPress(file.id)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled: stays }}
      accessibilityLabel={`${file.name}, ${size(file.size)}, in ${file.folder}${stays ? ', this copy stays' : ''}`}
    >
      <View style={s.tickBox}>{stays ? <Feather name="lock" size={16} color={C.muted} /> : <Tick on={on} />}</View>
      {PICTURE.test(file.name) && <Image source={{ uri: file.uri }} style={s.thumb} resizeMethod="resize" />}
      <View style={s.fill}>
        <Text style={s.fileName} numberOfLines={2}>
          {file.name}
        </Text>
        <Text style={s.small} numberOfLines={1} ellipsizeMode="middle">
          {file.folder}
        </Text>
        <Text style={s.small}>{stays ? 'This copy stays' : `Changed ${ago(file.modified)}`}</Text>
      </View>
      <Text style={s.text}>{size(file.size)}</Text>
    </Pressable>
  );
});

/** True for a moment after a first tap. */
function useSure() {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const timer = setTimeout(() => setSure(false), 4000);
    return () => clearTimeout(timer);
  }, [sure]);
  return [sure, setSure] as const;
}

/** A button that needs a second tap. */
function Sure({ title, again, onPress, disabled }: { title: string; again: string; onPress: () => void; disabled?: boolean }) {
  const [sure, setSure] = useSure();
  return <Button title={sure ? again : title} quiet={!sure} disabled={disabled} onPress={() => (sure ? (setSure(false), onPress()) : setSure(true))} />;
}

const PARTS: [Part, string, string, string][] = [
  ['processor', 'Right now', 'What works at this moment, over four seconds. Ultron leaves itself out, as looking is work too.', 'Looking for a few seconds…'],
  ['memory', 'Memory', '“Kept ready” is not running. Android takes that memory back the moment it needs it.', 'Adding it up. This can take half a minute…'],
  ['battery', 'Battery', 'Android’s own estimate of what apps and Android itself used since the last full charge.', 'Reading Android’s records…'],
];

/** What slows this phone down or drains it, app by app, and what helps. It only looks when asked: looking costs power too. */
function Speed({ power }: { power: ControlState }) {
  const [o, setO] = useState<Overview | null>(null);
  const [part, setPart] = useState<Part>('processor');
  const [seen, setSeen] = useState<Partial<Record<Part, Using>>>({});
  const [looking, setLooking] = useState<Part | ''>('');
  const [failed, setFailed] = useState<Partial<Record<Part, string>>>({});
  const [shown, setShown] = useState('');
  const alive = useRef(true);
  const { busy, error, note, act, clear, setError } = useActions(nothing);
  const ready = power === 'ready';
  const old = Number(Platform.Version) < 28;
  useEffect(() => {
    alive.current = true;
    const look = () => void care!.overview().then(setO, () => undefined);
    look();
    const sub = AppState.addEventListener('change', (x) => x === 'active' && look());
    return () => {
      alive.current = false;
      sub.remove();
    };
  }, []);
  const look = useCallback(async (at: Part) => {
    setLooking(at);
    setFailed((f) => ({ ...f, [at]: '' }));
    try {
      const use = await care!.using(at);
      const now = await care!.overview();
      if (!alive.current) return;
      setSeen((x) => ({ ...x, [at]: use }));
      setO(now);
    } catch (e) {
      if (alive.current) setFailed((f) => ({ ...f, [at]: reason(e) }));
    }
    if (alive.current) setLooking('');
  }, []);
  const use = seen[part];
  useEffect(() => {
    if (ready && !old && !looking && !use && !failed[part]) void look(part);
  }, [ready, old, looking, use, failed, part, look]);
  const slow = o ? slowing(o) : [];
  const limit = (id: string, on: boolean, said: string) =>
    void act(
      care!.control(on ? 'limit' : 'unlimit', id).then(() => setSeen((x) => Object.fromEntries(Object.entries(x).map(([p, y]) => [p, { ...y, apps: y.apps.map((u) => (u.id === id ? { ...u, limited: on } : u)) }])))),
      said,
    );
  const [, , help, wait] = PARTS.find(([id]) => id === part)!;
  return (
    <FlatList
      keyboardShouldPersistTaps="handled"
      data={ready && use ? use.apps : []}
      extraData={[shown, busy, note, error, part]}
      keyExtractor={(u) => u.id || u.name}
      contentContainerStyle={s.page}
      ListHeaderComponent={
        <View style={s.head}>
          {o && (
            <View style={{ gap: 8 }}>
              <Text style={s.big} accessibilityRole="header">
                {slow.length ? 'This can slow your phone down' : `Storage${o.hot === null ? ' and memory' : ', memory and heat'} are fine`}
              </Text>
              {slow.map((x) => (
                <Text key={x} style={s.text}>
                  {x}
                </Text>
              ))}
              {!slow.length && <Text style={s.text}>If your phone still feels slow, an app may be the reason.</Text>}
            </View>
          )}
          {old ? <Text style={s.help}>Seeing which app uses the most needs Android 9 or newer.</Text> : <Power state={power} onError={setError} />}
          {!old && !ready && <Text style={s.help}>Android tells other apps nothing about which app uses the battery or the processor. Its own battery page does show it.</Text>}
          {!old && !ready && <Button title="Open the battery page" quiet onPress={() => void runTool('phone_open_settings', { page: 'battery' }, DEFAULTS.access, async () => false).catch((e) => setError(reason(e)))} />}
          {ready && !old && (
            <>
              <View style={s.sorts} accessibilityRole="radiogroup" accessibilityLabel="What to look at">
                {PARTS.map(([id, name]) => (
                  <Pressable key={id} style={[s.sort, id === part && s.sortOn]} onPress={() => (clear(), setShown(''), setPart(id))} accessibilityRole="radio" accessibilityState={{ checked: id === part }}>
                    <Text style={[s.sortText, id === part && { color: C.onAccent }]}>{name}</Text>
                  </Pressable>
                ))}
              </View>
              {use && o && <Text style={s.text}>{verdict(part, use, o)}</Text>}
              {looking === part || (!use && !failed[part]) ? (
                <Text style={s.help} accessibilityLiveRegion="polite">
                  {wait}
                </Text>
              ) : (
                <>
                  {failed[part] ? <Text style={s.error}>{failed[part]}</Text> : <Text style={s.help}>{help}</Text>}
                  <Button title="Look again" quiet disabled={!!looking || busy} onPress={() => (clear(), void look(part))} />
                </>
              )}
            </>
          )}
          {error && !shown ? <Text style={s.error}>{error}</Text> : null}
        </View>
      }
      renderItem={({ item: u }) => {
        const out = !!u.id && shown === u.id;
        const about = [used(part, u), u.limited ? 'Limited' : ''].filter(Boolean).join(' · ');
        const line = (
          <>
            <View style={s.fill}>
              <Text style={s.name} numberOfLines={1}>
                {u.name}
              </Text>
              <Text style={s.small}>{about}</Text>
            </View>
            {u.id ? <Feather name={out ? 'chevron-up' : 'chevron-down'} size={20} color={C.muted} /> : null}
          </>
        );
        if (!u.id) return <View style={[s.appBox, s.appHead]}>{line}</View>;
        return (
          <View style={s.appBox}>
            <Pressable style={s.appHead} onPress={() => (clear(), setShown(out ? '' : u.id))} accessibilityRole="button" accessibilityState={{ expanded: out }} accessibilityLabel={`${u.name}, ${about}`}>
              {line}
            </Pressable>
            {out && (
              <View style={s.acts}>
                {error || note ? (
                  <Text style={error ? s.error : s.text} accessibilityLiveRegion="polite">
                    {error || note}
                  </Text>
                ) : null}
                {u.stoppable ? (
                  <Act
                    title="Stop"
                    help={part === 'memory' ? 'Closes it now. Worth it for an app that is stuck, not for one you use often: starting again costs more.' : 'Closes it now. It can’t notify you until you open it again.'}
                    disabled={busy}
                    onPress={() => void act(care!.control('stop', u.id), `${u.name} is stopped. Look again to see the difference.`)}
                  />
                ) : (
                  <Text style={s.small}>Your phone needs it, so it keeps running.</Text>
                )}
                {u.limited ? (
                  <Act title="Allow in background" help="It only runs while you use it now." disabled={busy} onPress={() => limit(u.id, false, did('unlimit', u.name))} />
                ) : u.limitable ? (
                  <Act title="Limit" help="It only runs while you use it. Saves battery, but its messages may come late." disabled={busy} onPress={() => limit(u.id, true, did('limit', u.name))} />
                ) : null}
                <Act title="Open settings" help="Android’s own page for this app." disabled={busy} onPress={() => void care!.openAppInfo(u.id).catch((e) => setError(reason(e)))} />
              </View>
            )}
          </View>
        );
      }}
    />
  );
}

const SORTS: [Sort, string][] = [['size', 'Biggest'], ['unused', 'Unused'], ['name', 'A to Z']];

/** An extra that most people don't need, so it stays folded until it is asked for or half set up. Nothing once it works. */
function Power({ state, onError }: { state: ControlState; onError: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  const next = setup(state, Number(Platform.Version));
  if (!next) return null;
  if (state === 'missing' && !open) return <Button title="Optional extra control" quiet onPress={() => setOpen(true)} />;
  const go: Record<Exclude<ControlState, 'ready'>, () => Promise<unknown>> = {
    missing: getShizuku, old: getShizuku, ask: () => care!.askControl(), stopped: () => care!.openShizuku(), refused: () => care!.openShizuku(),
  };
  return <Allow title={next.title} why={next.why} button={next.button} onPress={() => void go[state as Exclude<ControlState, 'ready'>]().catch((e) => onError(reason(e)))} />;
}

const nothing = () => Promise.resolve();
/** Do one thing, tell what came of it, and read the list again. */
function useActions(reload: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState(''); // what the last tap did
  const act = useCallback(
    async (what: Promise<unknown>, said: string) => {
      setBusy(true);
      setError('');
      setNote('Working…');
      let now = '';
      try {
        await what;
        now = said;
      } catch (e) {
        setError(reason(e));
      }
      await reload();
      setNote(now);
      setBusy(false);
    },
    [reload],
  );
  const clear = useCallback(() => {
    setError('');
    setNote('');
  }, []);
  return { busy, error, note, act, clear, setError };
}

function Apps({ usage, power, reach }: { usage: boolean; power: ControlState; reach: boolean }) {
  const [apps, setApps] = useState<App[] | null>(null);
  const [limited, setLimited] = useState<Set<string>>(new Set());
  const [blocks, setBlocks] = useState<Blocks>({ apps: [], on: false, otherVpn: false, asks: false });
  const [by, setBy] = useState<Sort>(usage ? 'size' : 'name');
  const [shown, setShown] = useState(''); // the app whose buttons are out
  const ready = power === 'ready';
  const [failed, setFailed] = useState('');
  const load = useCallback(() => Promise.all([care!.apps(usage).then(setApps, (e) => setFailed(reason(e))), care!.blocks().then(setBlocks, () => undefined)]), [usage]);
  const loadLimited = useCallback(() => care!.limited().then((ids) => setLimited(new Set(ids)), () => undefined), []);
  const { busy, error, note, act, clear, setError } = useActions(load);
  useEffect(() => {
    void load();
    // Back from Android's uninstall question, or an app's own page.
    const sub = AppState.addEventListener('change', (x) => x === 'active' && void load());
    return () => sub.remove();
  }, [load]);
  useEffect(() => {
    if (ready) void loadLimited();
    else setLimited(new Set());
  }, [ready, loadLimited]);
  useEffect(() => setBy(usage ? 'size' : 'name'), [usage]);
  const frozen = useMemo(() => (apps ?? []).filter((a) => a.frozen).length, [apps]);
  const order = by === 'frozen' && !frozen ? 'name' : by; // the last one was just unfrozen
  const list = useMemo(() => sortApps(apps ?? [], order), [apps, order]);
  const sorts: [Sort, string][] = [...(usage ? SORTS : [SORTS[2]]), ...(frozen ? [['frozen', 'Frozen'] as [Sort, string]] : [])];
  const run = (act: Promise<unknown>) => void act.then(() => setError(''), (e) => setError(reason(e)));
  const control = (action: AppAction, { id, name }: App) =>
    void act(care!.control(action, id).then(() => (action.endsWith('limit') ? loadLimited() : undefined)), did(action, name));
  return (
    <FlatList
      keyboardShouldPersistTaps="handled"
      data={list}
      extraData={[shown, busy, note, limited, blocks, ready, reach, error]}
      keyExtractor={(a) => a.id}
      contentContainerStyle={s.page}
      initialNumToRender={12}
      ListHeaderComponent={
        <View style={s.head}>
          {!usage && (
            <Allow
              title="See how big your apps are"
              why="Android calls this “Usage access”. It shows each app’s size and when you last used it. On the page that opens, pick Ultron if you see a list, and switch it on."
              button="Allow usage access"
              onPress={() => run(care!.openAccess('usage'))}
            />
          )}
          <Power state={power} onError={setError} />
          {blocks.apps.length > 0 && !blocks.on && (
            <Allow
              title="The internet block is off"
              why={`Another VPN took its place, it was disconnected in Android’s settings, or your phone ended it. ${count(blocks.apps.length, 'app')} can go online again.`}
              button="Block them again"
              onPress={() => void act(block('', true), '')}
            />
          )}
          {sorts.length > 1 && (
            <View style={s.sorts} accessibilityRole="radiogroup" accessibilityLabel="Order">
              {sorts.map(([id, name]) => (
                <Pressable key={id} style={[s.sort, id === order && s.sortOn]} onPress={() => setBy(id)} accessibilityRole="radio" accessibilityState={{ checked: id === order }}>
                  <Text style={[s.sortText, id === order && { color: C.onAccent }]}>{name}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {(error && !shown) || failed ? <Text style={s.error}>{error || failed}</Text> : null}
          {order === 'unused' && list.length > 0 && <Text style={s.help}>You haven’t opened these for a month or more.</Text>}
        </View>
      }
      ListEmptyComponent={<Text style={s.help}>{!apps ? 'Loading…' : order === 'unused' ? 'You have used every app you installed in the last month.' : 'No apps found.'}</Text>}
      renderItem={({ item: a }) => {
        const out = shown === a.id;
        const offline = blocks.on && blocks.apps.includes(a.id);
        const about = [
          a.frozen ? 'Frozen' : limited.has(a.id) ? 'Limited' : '',
          offline ? 'No internet' : '',
          a.size === null ? '' : size(a.size),
          a.cache && a.cache > 1e6 ? `${size(a.cache)} cache` : '',
          order === 'unused' ? (a.lastUsed ? `used ${ago(a.lastUsed)}` : `not used since ${Math.floor(unusedFor(a) / 86_400_000) > 364 ? 'a year or more' : 'it was installed'}`) : '',
        ].filter(Boolean).join(' · ') || (a.system ? 'Came with the phone' : 'Installed by you');
        return (
          <View style={s.appBox}>
            <Pressable style={s.appHead} onPress={() => (clear(), setShown(out ? '' : a.id))} accessibilityRole="button" accessibilityState={{ expanded: out }} accessibilityLabel={`${a.name}, ${about}`}>
              <View style={s.fill}>
                <Text style={s.name} numberOfLines={1}>
                  {a.name}
                </Text>
                <Text style={s.small}>{about}</Text>
              </View>
              <Feather name={out ? 'chevron-up' : 'chevron-down'} size={20} color={C.muted} />
            </Pressable>
            {out && (
              <View style={s.acts}>
                {error || note ? (
                  <Text style={error ? s.error : s.text} accessibilityLiveRegion="polite">
                    {error || note}
                  </Text>
                ) : null}
                {ready && a.frozen && (
                  <Act title="Unfreeze" help="Brings the app and its icon back." disabled={busy} onPress={() => control('unfreeze', a)} />
                )}
                {(ready || reach) && !a.frozen && a.stoppable && (
                  <Act title="Stop" help="Closes it now. It can’t notify you until you open it again." disabled={busy} onPress={() => control('stop', a)} />
                )}
                {ready && !a.frozen && a.freezable && Number(Platform.Version) >= 28 && (
                  limited.has(a.id) ? (
                    <Act title="Allow in background" help="It only runs while you use it now." disabled={busy} onPress={() => control('unlimit', a)} />
                  ) : (
                    <Act title="Limit" help="It only runs while you use it. Messages may come late." disabled={busy} onPress={() => control('limit', a)} />
                  )
                )}
                {ready && !a.frozen && a.freezable && (
                  <Act title="Freeze" help="It can’t run and its icon disappears. Its data stays." disabled={busy} onPress={() => control('freeze', a)} />
                )}
                {ready && !a.frozen && !a.freezable && (
                  <Text style={s.small}>{a.system ? 'It came with your phone. If it can go, it is under Built-in.' : 'Your phone needs it right now, so it can’t be frozen here.'}</Text>
                )}
                {offline ? (
                  <Act title="Allow internet" help="It can’t go online now." disabled={busy} onPress={() => void act(block(a.id, false), `${a.name} may use the internet again.`)} />
                ) : !a.frozen ? (
                  <Act
                    title="Block internet"
                    help={['It can’t go online, on Wi-Fi or mobile data. Android shows a key at the top.', ...beforeBlock(blocks)].join(' ')}
                    disabled={busy}
                    onPress={() => void act(block(a.id, true), `${a.name} is off the internet.`)}
                  />
                ) : null}
                <May id={a.id} ready={ready} busy={busy} act={act} />
                <Act title="Open settings" help="Android’s own page for this app." disabled={busy} onPress={() => run(care!.openAppInfo(a.id))} />
                {!a.system && <Act title="Uninstall" help="Android asks you first." disabled={busy} onPress={() => run(care!.uninstall(a.id))} />}
              </View>
            )}
          </View>
        );
      }}
    />
  );
}

/** What an app may use. Without Shizuku it only shows; Android's own page is one tap away. */
function May({ id, ready, busy, act }: { id: string; ready: boolean; busy: boolean; act: (what: Promise<unknown>, said: string) => Promise<void> }) {
  const [permits, setPermits] = useState<Permit[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // Again after each change, and after a visit to Android's page.
    if (!open || busy) return;
    const look = () => void care!.permissions(id).then(setPermits, () => setPermits([]));
    look();
    const sub = AppState.addEventListener('change', (x) => x === 'active' && look());
    return () => sub.remove();
  }, [id, open, busy]);
  return (
    <View>
      <Pressable style={s.act} onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel="Permissions">
        <Text style={s.removeText}>Permissions</Text>
        <Text style={s.small}>{!open ? 'What this app may use.' : ready ? 'Switching one off closes the app. It may ask you again.' : 'To change them, tap Open settings, then Permissions.'}</Text>
      </Pressable>
      {open && permits?.length === 0 && <Text style={s.small}>It asks for nothing.</Text>}
      {open &&
        permits?.map(({ group, has, give }) => {
          const [title, thing] = PERMISSION[group];
          const on = has.length > 0;
          return (
            <View key={group} style={s.may}>
              <Text style={[s.text, s.fill]}>{title}</Text>
              {ready ? (
                <Switch
                  value={on}
                  disabled={busy}
                  onValueChange={(allow) => void act(care!.permit(id, allow ? give : has, allow), allow ? `It may use ${thing} now.` : `It can’t use ${thing} any more.`)}
                  trackColor={{ true: C.accent, false: C.line }}
                  thumbColor={C.text}
                  accessibilityLabel={title}
                />
              ) : (
                <Text style={s.small}>{on ? 'Allowed' : 'Not allowed'}</Text>
              )}
            </View>
          );
        })}
    </View>
  );
}

/** With *again*, it needs a second tap. */
function Act({ title, help, again, disabled, onPress }: { title: string; help: string; again?: string; disabled: boolean; onPress: () => void }) {
  const [sure, setSure] = useSure();
  return (
    <Pressable
      style={[s.act, disabled && { opacity: 0.5 }]}
      disabled={disabled}
      onPress={() => (again && !sure ? setSure(true) : (setSure(false), onPress()))}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={sure ? again : title}
      accessibilityHint={help}
    >
      <Text style={[s.removeText, sure && { color: C.warn }]}>{sure ? again : title}</Text>
      <Text style={s.small}>{help}</Text>
    </Pressable>
  );
}

const SHELVES: [Shelf, string, string][] = [
  ['safe', 'Can go', 'The phone works without these. Read what each one does: you may be using it.'],
  ['careful', 'Think first', 'These do something you might miss. They can be frozen, not removed.'],
  ['off', 'Switched off', 'Put back whatever you miss.'],
];

/** The apps that came with the phone: what each one is, and a way back for each that goes. */
function BuiltInApps({ power }: { power: ControlState }) {
  const [all, setAll] = useState<{ known: boolean; apps: BuiltIn[] } | null>(null);
  const [on, setOn] = useState<Shelf>('safe');
  const [shown, setShown] = useState('');
  const [getting, setGetting] = useState(false);
  const ready = power === 'ready';
  const load = useCallback(() => care!.builtIn().then(setAll, () => undefined), []);
  const { busy, error, note, act, clear, setError } = useActions(load);
  useEffect(() => void load(), [load]);
  const get = async () => {
    setGetting(true);
    setError('');
    await care!.fetchBuiltIn().catch((e) => setError(reason(e)));
    await load();
    setGetting(false);
  };
  const rows = useMemo(() => shelf(all?.apps ?? [], on), [all, on]);
  return (
    <FlatList
      keyboardShouldPersistTaps="handled"
      data={rows}
      extraData={[shown, busy, note, error, ready]}
      keyExtractor={(a) => a.id}
      contentContainerStyle={s.page}
      initialNumToRender={12}
      ListHeaderComponent={
        <View style={s.head}>
          {all && !all.known && (
            <Allow
              title="Find out what can go"
              why="Ultron gets a list of built-in apps from GitHub, 1.6 MB. Volunteers of Universal Android Debloater wrote down what each app does and whether a phone works without it. Nothing about your phone is sent."
              button={getting ? 'Getting the list…' : 'Get the list'}
              onPress={() => !getting && void get()}
            />
          )}
          {all?.known && <Power state={power} onError={setError} />}
          <View style={s.sorts} accessibilityRole="radiogroup" accessibilityLabel="Which apps">
            {SHELVES.map(([id, name]) => (
              <Pressable key={id} style={[s.sort, id === on && s.sortOn]} onPress={() => (clear(), setShown(''), setOn(id))} accessibilityRole="radio" accessibilityState={{ checked: id === on }}>
                <Text style={[s.sortText, id === on && { color: C.onAccent }]}>{name}</Text>
              </Pressable>
            ))}
          </View>
          {rows.length > 0 && <Text style={s.help}>{SHELVES.find(([id]) => id === on)![2]}</Text>}
          {error || note ? (
            <Text style={error ? s.error : s.text} accessibilityLiveRegion="polite">
              {error || note}
            </Text>
          ) : null}
        </View>
      }
      ListEmptyComponent={<Text style={s.help}>{!all ? 'Loading…' : on === 'off' ? 'No built-in app is switched off.' : all.known ? 'None on this phone.' : 'Get the list first.'}</Text>}
      ListFooterComponent={all?.known && rows.length > 0 ? <Text style={[s.small, { marginTop: 20 }]}>Descriptions: Universal Android Debloater Next Generation. Apps that could break the phone are not shown.</Text> : undefined}
      renderItem={({ item: a }) => {
        const out = shown === a.id;
        const state = a.state === 'removed' ? 'Removed' : a.state === 'frozen' ? 'Frozen' : '';
        return (
          <View style={s.appBox}>
            <Pressable style={s.appHead} onPress={() => (clear(), setShown(out ? '' : a.id))} accessibilityRole="button" accessibilityState={{ expanded: out }} accessibilityLabel={[a.name, state].filter(Boolean).join(', ')}>
              <View style={s.fill}>
                <Text style={s.name} numberOfLines={1}>
                  {a.name}
                </Text>
                <Text style={s.small} numberOfLines={1} ellipsizeMode="middle">
                  {[state, a.name === a.id ? '' : a.id].filter(Boolean).join(' · ') || 'A part of Android without a name'}
                </Text>
              </View>
              <Feather name={out ? 'chevron-up' : 'chevron-down'} size={20} color={C.muted} />
            </Pressable>
            {out && (
              <View style={s.acts}>
                <Text style={s.help}>{plain(a.about) || 'The list says nothing about this one.'}</Text>
                {a.why && <Text style={s.text}>{a.why}</Text>}
                {!ready && all?.known ? <Text style={s.small}>Changing it here needs the optional extra above.</Text> : null}
                {ready && a.state === 'on' && !a.why && (
                  <Act title="Freeze" help="It can’t run, and its icon disappears. The gentlest way to try life without it." disabled={busy} onPress={() => void act(care!.control('freeze', a.id), `${a.name} is frozen. It is under “Switched off”.`)} />
                )}
                {ready && a.removable && (
                  <Act
                    title="Remove"
                    again={KEEPS_DATA ? `Really remove ${a.name}?` : `Remove ${a.name} and its data?`}
                    help={
                      KEEPS_DATA
                        ? 'Gone for you, but Android keeps a copy, so it can come back with its data. That also means it frees little space.'
                        : 'Gone for you. Android keeps a copy of the app, so it can come back, but on this Android version its data may be deleted. To keep the data, freeze it instead.'
                    }
                    disabled={busy}
                    onPress={() => void act(care!.control('remove', a.id), `${a.name} is removed. It is under “Switched off”.`)}
                  />
                )}
                {ready && a.state === 'frozen' && <Act title="Unfreeze" help="Brings it back." disabled={busy} onPress={() => void act(care!.control('unfreeze', a.id), did('unfreeze', a.name))} />}
                {ready && a.state === 'removed' && <Act title="Put back" help={KEEPS_DATA ? 'Brings it back with the data it had.' : 'Brings it back. On this Android version it may start empty.'} disabled={busy} onPress={() => void act(care!.control('restore', a.id), did('restore', a.name))} />}
              </View>
            )}
          </View>
        );
      }}
    />
  );
}

const DID: Record<Done['what'], string> = {
  moved: 'Moved to the trash', restored: 'Put back', deleted: 'Deleted for good', uninstall: 'Asked Android to uninstall', used: 'Used for you', pressed: 'Pressed with your yes', clear_caches: 'Cleared caches',
  stop: 'Stopped', freeze: 'Froze', unfreeze: 'Unfroze', limit: 'Limited', unlimit: 'Allowed in the background', remove: 'Removed', restore: 'Put back',
  block: 'Blocked the internet', unblock: 'Allowed the internet', grant: 'Allowed', revoke: 'Took away',
};
const what = (d: Done) => `${DID[d.what] ?? d.what}${d.group ? ` ${PERMISSION[d.group][1]}` : ''}`;

/** The way back from a change to an app, exactly as far as it went. */
const back = (d: Done): Promise<unknown> =>
  d.what === 'block' ? block(d.app, false) : d.what === 'revoke' ? care!.permit(d.app, d.permissions, true) : care!.control(({ freeze: 'unfreeze', remove: 'restore', limit: 'unlimit' } as const)[d.what as 'freeze' | 'remove' | 'limit'], d.app);

function Undo({ files, power, onChange }: { files: boolean; power: ControlState; onChange: () => void }) {
  const [items, setItems] = useState<Trashed[] | null>(null);
  const [past, setPast] = useState<Done[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const changed = useRef(onChange);
  changed.current = onChange;
  const run = useCallback(async (act?: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      if (act) {
        await act();
        changed.current();
      }
      const now = await care!.trash(); // first: it also clears what is older than 30 days
      const then = await care!.history();
      if (!alive.current) return;
      setItems(now);
      setPast(then);
    } catch (e) {
      setError(reason(e));
    }
    setBusy(false);
  }, []);
  useEffect(() => {
    alive.current = true;
    void run();
    return () => void (alive.current = false);
  }, [run, files]);
  const all = items?.map((i) => i.id) ?? [];
  const changes = useMemo(() => undoable(past), [past]);
  return (
    <FlatList
      keyboardShouldPersistTaps="handled"
      data={items ?? []}
      keyExtractor={(i) => i.id}
      contentContainerStyle={s.page}
      ListHeaderComponent={
        <View style={s.head}>
          {error ? <Text style={s.error}>{error}</Text> : null}
          {changes.length > 0 && (
            <View>
              <Text style={s.big} accessibilityRole="header">
                Changes to apps
              </Text>
              {changes.some((d) => d.what !== 'block') && power !== 'ready' && <Text style={s.help}>Most of these were made with Shizuku, and need it to be undone. Start it under Apps.</Text>}
              {changes.map((d) => {
                const can = !busy && (d.what === 'block' || power === 'ready');
                return (
                  <View key={`${d.at}-${d.app}`} style={s.app}>
                    <View style={s.fill}>
                      <Text style={s.name} numberOfLines={1}>
                        {d.names}
                      </Text>
                      <Text style={s.small}>
                        {what(d)} {ago(d.at)}
                      </Text>
                    </View>
                    <Pressable style={[s.remove, !can && { opacity: 0.5 }]} disabled={!can} onPress={() => void run(() => back(d))} accessibilityRole="button" accessibilityState={{ disabled: !can }} accessibilityLabel={`Undo: ${what(d)}, ${d.names}`}>
                      <Text style={s.removeText}>Undo</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
          {all.length > 0 && (
            <>
              <Text style={s.big}>{size(items!.reduce((n, i) => n + i.size, 0))} in the trash</Text>
              <Text style={s.help}>Files are deleted for good after 30 days, when you next open Phone care. Empty the trash to get the space back now. Uninstalling Ultron leaves these files in a hidden folder.</Text>
              <View style={s.pair}>
                <View style={s.fill}>
                  <Sure title="Empty trash" again="Delete for good?" disabled={busy} onPress={() => void run(() => care!.deleteForever(all))} />
                </View>
                <View style={s.fill}>
                  <Button title="Put all back" quiet disabled={busy} onPress={() => void run(() => care!.restore(all))} />
                </View>
              </View>
            </>
          )}
        </View>
      }
      ListEmptyComponent={<Text style={s.help}>{!files ? 'Allow file access under Clean first.' : items ? 'The trash is empty. What you clear goes here first, so you can put it back.' : 'Loading…'}</Text>}
      renderItem={({ item: i }) => (
        <View style={s.app}>
          <View style={s.fill}>
            <Text style={s.name} numberOfLines={1}>
              {i.name}
            </Text>
            <Text style={s.small} numberOfLines={1} ellipsizeMode="middle">
              {size(i.size)} · {i.folder}
            </Text>
          </View>
          <Pressable style={s.remove} disabled={busy} onPress={() => void run(() => care!.restore([i.id]))} accessibilityRole="button" accessibilityLabel={`Put ${i.name} back`}>
            <Text style={s.removeText}>Put back</Text>
          </Pressable>
        </View>
      )}
      ListFooterComponent={
        past.length ? (
          <View style={s.past}>
            <Text style={s.name} accessibilityRole="header">
              History
            </Text>
            {past.slice(0, 50).map((p, i) => (
              <Text key={`${p.at}-${i}`} style={s.small}>
                {what(p)} {ago(p.at)}
                {p.bytes ? `, ${size(p.bytes)}` : ''}: {p.names}
              </Text>
            ))}
          </View>
        ) : undefined
      }
    />
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  gone: { display: 'none' },
  page: { padding: 20, paddingBottom: 48 },
  head: { gap: 14, marginBottom: 10 },
  card: { borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, borderRadius: 16, padding: 16, gap: 10 },
  pair: { flexDirection: 'row', gap: 10 },
  big: { color: C.text, fontSize: 22, fontWeight: '700' },
  name: { color: C.text, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  text: { color: C.text, fontSize: 16, lineHeight: 23 },
  small: { color: C.muted, fontSize: 14, lineHeight: 20 },
  help: { color: C.muted, fontSize: 15, lineHeight: 22 },
  error: { color: C.warn, fontSize: 15, lineHeight: 21 },
  bar: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden', backgroundColor: C.line },
  keys: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  key: { width: 10, height: 10, borderRadius: 5 },
  kind: { flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: C.line, paddingVertical: 6 },
  kindText: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56 },
  tickBox: { width: 48, minHeight: 48, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
  tick: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: C.muted, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: C.accent, borderColor: C.accent },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingVertical: 8, paddingLeft: 12 },
  fileName: { color: C.text, fontSize: 15, lineHeight: 20 },
  thumb: { width: 48, height: 48, borderRadius: 8, backgroundColor: C.line },
  foot: { padding: 12, borderTopWidth: 1, borderColor: C.line },
  sorts: { flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: C.panel },
  sort: { flex: 1, minHeight: 44, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  sortOn: { backgroundColor: C.accent },
  sortText: { color: C.text, fontSize: 15, fontWeight: '600' },
  app: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  appBox: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  appHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64 },
  acts: { paddingBottom: 12, gap: 4 },
  may: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 },
  act: { minHeight: 52, justifyContent: 'center', paddingVertical: 4 },
  past: { marginTop: 28, gap: 8 },
  remove: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 },
  removeText: { color: C.text, fontSize: 15, fontWeight: '600', textDecorationLine: 'underline' },
});
