import { useEffect, useMemo, useRef, useState } from 'react';
import { ScanLine, Sparkles, X } from 'lucide-react';
import { cloudNames, pcKeys } from '../lib/brain';
import { readQr, type PhoneLink } from '../lib/phone';
import { linkCode, qr, readLinkCode } from '../lib/qr';
import { CAM_CSS, openCam } from './PhoneVision';

/** On the PC: the code the phone scans. Dark on white, with the quiet border readers need. */
export function LinkQr({ address, pairKey }: { address: string; pairKey: string }) {
  const path = useMemo(() => {
    try {
      return qr(linkCode(address, pairKey)).flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
    } catch {
      return ''; // a very long PC name: type it in instead
    }
  }, [address, pairKey]);
  if (!path) return null;
  return (
    <svg viewBox="0 0 45 45" role="img" aria-label="QR code that links your phone" shapeRendering="crispEdges" style={{ width: 220, maxWidth: '100%', borderRadius: 12, background: '#fff' }}>
      <path d={path} fill="#000" />
    </svg>
  );
}

/** On the phone: run alone, or linked to the PC. */
export function PhoneLinkSettings(p: {
  link: PhoneLink;
  linked: boolean;
  onChange: (l: PhoneLink) => void;
  onSave: (l: PhoneLink) => void;
  onScan: () => void;
  onSetup: () => void;
  onForget: () => void;
}) {
  const { link } = p;
  const paired = !!(link.address && link.key);
  const clouds = cloudNames(link);
  const field = (k: 'address' | 'key' | 'cloudBase' | 'cloudKey' | 'cloudModel') => ({
    value: link[k],
    onChange: (e: { target: { value: string } }) => p.onChange({ ...link, [k]: e.target.value }),
  });
  return (
    <fieldset>
      <legend>How Ultron runs</legend>
      <div className="ph-tabs pl-mode" role="group" aria-label="How Ultron runs">
        <button aria-pressed={link.standalone} onClick={() => p.onSave({ ...link, standalone: true })}>Standalone</button>
        <button aria-pressed={!link.standalone} onClick={() => p.onSave({ ...link, standalone: false })}>Linked to my PC</button>
      </div>
      {link.standalone ? (
        <p className="jv-hint">Ultron runs on this phone alone.</p>
      ) : (
        <>
          <p className="jv-hint" role="status">
            {p.linked
              ? `Linked to ${link.address.replace('https://', '')}. Same brain, tools and chat as your PC.`
              : paired
                ? 'Your PC isn’t answering, so Ultron runs on this phone until it does.'
                : 'On your PC, open Ultron, then Settings, Phone, Pair my phone. Scan the code it shows.'}
          </p>
          <button className="jv-reset jv-go" onClick={p.onScan}>
            <ScanLine size={18} aria-hidden /> {paired ? 'Scan a new code' : 'Scan the QR code'}
          </button>
          <details>
            <summary>Type it in instead</summary>
            <label>
              PC address (Tailscale)
              <input {...field('address')} placeholder="https://my-pc.tail1234.ts.net" autoCapitalize="none" />
            </label>
            <label>
              Pairing key (from the PC)
              <input type="password" {...field('key')} />
            </label>
            <button className="jv-reset" onClick={() => p.onSave(link)}>Save and connect</button>
          </details>
          {paired && <button className="jv-reset" onClick={p.onForget}>Forget this PC and its AI keys</button>}
        </>
      )}
      <p className="jv-hint">
        {clouds.length
          ? `Without the PC: ${clouds.join(', ')}${Object.values(pcKeys()).some(Boolean) ? ' (keys copied from your PC)' : ''}.`
          : 'Without the PC, Ultron needs a free AI key or Gemma on this phone.'}
      </p>
      <button className="jv-reset jv-go" onClick={p.onSetup}><Sparkles size={18} aria-hidden /> Set up Ultron’s brain</button>
      <details>
        <summary>Use another AI (advanced)</summary>
        <label>
          API key
          <input type="password" {...field('cloudKey')} />
        </label>
        <label>
          Model
          <input {...field('cloudModel')} autoCapitalize="none" />
        </label>
        <label>
          API address
          <input {...field('cloudBase')} autoCapitalize="none" />
        </label>
        <button className="jv-reset" onClick={() => p.onSave(link)}>Save</button>
        <p className="jv-hint">Your key stays on this phone and goes only to this address. It may cost you, so it stays off until you switch it on: Set up Ultron’s brain, AI key.</p>
      </details>
    </fieldset>
  );
}

/** On the phone: point the back camera at the PC's code. Links only after you say yes. */
export function PhoneScan({ onLink, onExit }: { onLink: (l: { address: string; key: string }) => void; onExit: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [found, setFound] = useState<{ address: string; key: string } | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (found) return;
    let dead = false;
    let stream: MediaStream | null = null;
    void (async () => {
      try {
        const s = await openCam('back');
        if (dead) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current!;
        v.srcObject = s;
        await v.play();
        while (!dead) {
          const text = await readQr(v);
          if (dead) return;
          if (text) {
            const l = readLinkCode(text);
            if (l) return setFound(l);
            setNote('That isn’t an Ultron code. On your PC: Settings, Phone, Pair my phone.');
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch (e) {
        if (!dead) setNote((e as Error).name === 'NotAllowedError' ? 'Ultron needs the camera. Allow it in Android Settings, Apps, Ultron, Permissions.' : 'The scanner didn’t start. Choose “Type it in instead”.');
      }
    })();
    return () => {
      dead = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [found]);

  return (
    <div className="pv pl-scan" role="dialog" aria-label="Scan the code on your PC">
      <video ref={video} className="pv-cam" muted playsInline />
      <div className="pv-frame" aria-hidden><i /><i /><i /><i /></div>
      <header className="pv-top">
        <button className="ph-ico" onClick={onExit} aria-label="Close the scanner"><X size={24} /></button>
        <b>Scan your PC’s code</b>
      </header>
      {found ? (
        <section className="pl-ask" role="alertdialog" aria-label="Link this phone?">
          <h3>Link to this PC?</h3>
          <p>{found.address.replace('https://', '')}</p>
          <p>Ultron will use this PC’s brain and tools, share its chat, and copy its AI keys to this phone. Say yes only if it’s yours.</p>
          <button className="jv-reset jv-go" onClick={() => onLink(found)}>Yes, link it</button>
          <button className="jv-reset" onClick={onExit}>No</button>
        </section>
      ) : (
        note && <p className="pv-note" role="status">{note}</p>
      )}
      <style>{CAM_CSS + CSS}</style>
    </div>
  );
}

const CSS = `
.pl-scan{z-index:12}
.pl-scan .pv-top{min-height:56px;font-weight:500;font-size:17px}
.pl-scan .pv-frame{inset:0;margin:auto;width:70vw;height:70vw;max-width:340px;max-height:340px}
.pl-ask{position:absolute;left:14px;right:14px;bottom:max(env(safe-area-inset-bottom),14px);z-index:4;display:flex;flex-direction:column;gap:12px;padding:24px;border-radius:32px;background:#1d0b0b;color:var(--text)}
.pl-ask h3{margin:0;font-size:24px;font-weight:400;letter-spacing:-.02em}
.pl-ask p{margin:0;line-height:1.45;overflow-wrap:anywhere}.pl-ask p+p{color:var(--muted)}
.pl-ask .jv-reset{height:52px;border-radius:26px;border:1px solid var(--edge);background:none;color:var(--text);font:500 16px "Geist Variable",sans-serif}
`;
