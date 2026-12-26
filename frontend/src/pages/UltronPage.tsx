import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useNavigate } from 'react-router';
import { BookOpen, ChevronDown, Crosshair, Eye, History, LayoutGrid, Mic, MicOff, Send, Settings2, Square, X } from 'lucide-react';
import { authHeaders, synthesizeSpeech, transcribeAudio } from '../lib/api';
import { cameraCommand, checkLink, fetchHistory, hub, hushNative, isSynced, listenOnce, loadLink, logTurn, onPhone, orbCommand, saveLink, shownLook, speakNative, stopNative, takeLaunchListen, ttsErrorMessage, withImage, type Cam, type OrbOverlay, type PhoneLink } from '../lib/phone';
import { SCREEN_DEFAULT_QUESTION, SCREEN_IMAGE_NOTE, SCREEN_SYSTEM_NOTE, clearScreenShot, markScreenUsed, peekScreenShot, recaptureScreen, screenAskText, screenWhy, setScreenShot, takeScreenLaunch } from '../lib/screenVision';
import { checkForUpdate, currentVersionLabel, installApkUpdate, canInAppUpdate, openDownloadPage, updateStatusText, type UpdateResult } from '../lib/appUpdate';
import { syncLiveClover } from '../lib/liveScreen';
import { quickCommand, nowContext } from '../lib/quickCommands';
import { PROBLEM_SOLVE_PROMPT, problemDisplay, problemSpeech } from '../lib/problemSolve';
import { checkWorker, clockLabel, loadWorker, saveWorker, type WorkerInfo } from '../lib/grumWorker';
import { migrateWakeWord, WAKE_OFF_MIGRATED, WAKE_OFF_V } from '../lib/wakeWord';
import { drawSphere, fire, makeMesh } from '../lib/neuralSphere';
import { isBargeIn, isPastEcho } from '../lib/echo';
import { decideHeard, earsActive, hasSpeech, shouldBargeOnPartial, STOP_WORDS, stripWake, WAKE_RE } from '../lib/voiceFlow';
import { buildSystemPrompt, PERSONA_IDS, PERSONAS, TONE_IDS, TONES, voiceDefaults, type PersonaId, type ToneId } from '../lib/persona';
import { checkNoAudio, checkOwnerPcm, ignoredNote, isIgnoredNote, isOwnerBlob, type Verdict } from '../lib/voiceCheck';
import { shouldAutoStartMic, transcriptStandbyHint } from '../lib/handsFree';
import { NeuralOrb } from '../lib/neuralOrb';
import { UltronTour, VOICE } from '../components/UltronTour';
import { PhoneHud, useBack, type Sheet } from '../components/PhoneHud';
import { LinkQr, PhoneLinkSettings, PhoneScan } from '../components/PhoneLink';
import { PhoneSetup, type SetupStep } from '../components/PhoneSetup';
import { answer, cloudNames, forgetPcKeys, gemmaState, pcKeys, routes as phoneRoutes, warmGemma, why } from '../lib/brain';
import { hydrateVault } from '../lib/vault';
import { parseCommand, runCommand } from '../lib/commands';
import { fly, pilotReady, pilotState } from '../lib/pilot';
import { allowDive, DIVE_ABOUT, DIVE_NEED_ACCESSIBILITY, DIVE_OFF, DIVE_RUNNING_HINT, diveState, diveStatusLine, diveTrigger, startDive, stopDive, type DiveState } from '../lib/dive';
import { AUTO_SCAN_TIMEOUT_MS, CAMERA_OFF_REPLY, CAMERA_ON_REPLY, autoScanNotice, detectAutoScan, runAutoScan } from '../lib/autoScan';
import { isNndConfirmNo, isNndConfirmYes, loadNndConfig, nndConfirmPrompt, nndPostedReply, parseNndCommand, postNndPlan, prepareNndPlan, saveNndConfig, type NndConfig, type NndPlan } from '../lib/nndBridge';
import { parseHouseDownloadIntent, requestHouseDownload } from '../lib/houseDownload';
import { isCloverBase } from '../lib/brain';
import { facts, memoryCommand, memoryNote } from '../lib/skills';
import { PhoneVision } from '../components/PhoneVision';
import { IN_APP, VisionMode, visionFrame } from '../components/VisionMode';
import { OrbParams, demoFrame, resolveOrbState, splitStatusFrames, type Effort, type OrbEvent, type OrbState } from '../lib/orbStates';

/**
 * Ultron voice mode — a holographic HUD around a reactive core.
 * Loop: listen (browser VAD) -> transcribe -> stream reply (OmniRoute cloud
 * combo, local model as backup) -> speak sentence by sentence -> listen.
 * Rings are SVG rotated by CSS (GPU, crisp at any DPI); the core is the v3
 * neural orb (WebGL, lib/neuralOrb.ts), with the classic canvas web as fallback.
 */

const REPO = 'github.com/codeWithNitish01/OpenUltron';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
type Look = 'orb' | 'humanoid';
type Line = { role: 'user' | 'ultron' | 'system'; text: string; meta?: string; rich?: boolean }; // rich: keep line breaks (문제 풀이)

const ACCENTS = {
  ultron: { label: 'Ultron red', c: '#ff2a1f' },
  neon: { label: 'Neon blue', c: '#2f9bff' },
  arc: { label: 'Arc cyan', c: '#3ee6ff' },
  crimson: { label: 'Crimson', c: '#ff4d5e' },
  gold: { label: 'Gold', c: '#ffc247' },
  emerald: { label: 'Emerald', c: '#3dffa8' },
  violet: { label: 'Violet', c: '#b388ff' },
} as const;
type Accent = keyof typeof ACCENTS;

const KOKORO_VOICES = [
  ['bm_george', 'George — British male'],
  ['bm_lewis', 'Lewis — British male'],
  ['bf_emma', 'Emma — British female'],
  ['bf_isabella', 'Isabella — British female'],
  ['am_adam', 'Adam — American male'],
  ['am_michael', 'Michael — American male'],
  ['af_heart', 'Heart — American female'],
  ['af_bella', 'Bella — American female'],
] as const;

type Settings = {
  accent: Accent;
  ears: 'browser' | 'whisper'; // browser = Edge/Chrome cloud recognition, live + fast
  lang: 'ko-KR' | 'en-IN' | 'en-GB' | 'en-US' | 'hi-IN' | 'pt-BR';
  engine: 'ultron' | 'browser' | 'kokoro';
  browserVoice: string; // '' = best voice available for the language
  kokoroVoice: string;
  rate: number;
  model: 'gemma3:1b';
  replyStyle: 'short' | 'detailed';
  callMe: string;
  creator: string; // used only on this PC, never sent to the cloud model
  autoListen: boolean; // start listening automatically without pressing Space
  wakeWord: boolean;
  sensitivity: number; // 1 (noisy room) .. 5 (quiet room)
  pauseMs: number; // silence that ends your sentence
  bargeIn: boolean; // talking while Ultron speaks interrupts it
  fullDuplex: boolean; // PersonaPlex principle: keep listening (ear loop, partial results) while thinking/speaking
  persona: PersonaId; // role preset → system prompt + TTS voice attributes
  tone: ToneId; // speaking style → system prompt
  pitch: number; // TTS pitch (0.6–1.4)
  orb: 'neural' | 'classic'; // neural = v3 particle orb (WebGL), classic = filament web
  wakeOffV: number; // Grum Jarvis: settings version of the wake-word reset (see loadSettings)
};

const DEFAULTS: Settings = {
  accent: 'ultron',
  ears: 'browser',
  lang: 'ko-KR',
  engine: 'ultron',
  browserVoice: '',
  kokoroVoice: 'bm_george',
  rate: 1.05,
  model: 'gemma3:1b',
  replyStyle: 'short',
  callMe: '',
  creator: '',
  autoListen: false,
  wakeWord: false,
  sensitivity: 3,
  pauseMs: 1600,
  bargeIn: true,
  fullDuplex: true,
  persona: 'jarvis',
  tone: 'calm',
  pitch: 1.0,
  orb: 'neural',
  wakeOffV: 2,
};

const LOCAL_MODEL = 'gemma3:1b';
const ONSET_MS = 120;
const MAX_UTTERANCE_MS = 20000;
const IDLE_RECORDER_RESET_MS = 12000;
const HISTORY_LIMIT = 12;
const FRESH_KEY = 'ultron.freshFrom'; // history before this (unix s) isn't sent to the model
const SOLVE_KEY = 'ultron.grum.solve'; // 문제 풀이 모드 on/off
const DUPLICATE_MS = 900; // the same question twice within this is one request
const NEW_CHAT = /^\W*(ultron\W+)?(start (a )?)?(new|fresh) (conversation|chat)\W*$|^\W*(ultron\W+)?forget (this|our) (conversation|chat)\W*$/i;
const FOLLOW_UP_MS = 30000; // wake word needed again after 30 s of quiet
// Saying just one of these while Ultron talks stops it, with no reply: see lib/voiceFlow.ts.
const LEARN_VOICE = /\b(learn|train on|record|set up|remember) my voice\b/i;
const THRESHOLDS = [0.035, 0.026, 0.018, 0.012, 0.008];

type Ring = { buf: Float32Array; pos: number; rate: number; stop: () => void };

/** Ask the server whether samples [from, to) of the ring are the owner talking.
 * Raw 16-bit PCM, no encoding: the check takes ~0.3 s. Fails open. Short clips go
 * to the server too: it refuses them while a yes is pending. */
async function isOwnerVoice(ring: Ring, from: number, to: number): Promise<Verdict> {
  const n = Math.min(Math.max(0, Math.floor(to - from)), ring.buf.length);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const v = ring.buf[(Math.floor(from) + i) % ring.buf.length];
    pcm[i] = Math.max(-1, Math.min(1, v)) * 32767;
  }
  return checkOwnerPcm(pcm, ring.rate);
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem('ultron.settings') || '{}');
    // Ultron -> Ultron: move old saved settings onto Ultron's voice and colour once.
    if (saved.ultron !== 2) Object.assign(saved, { ultron: 2, engine: 'ultron', accent: 'ultron' });
    // An older build saved the humanoid as an orb style; it is a separate look now.
    if (saved.orb !== 'neural' && saved.orb !== 'classic') delete saved.orb;
    // Grum Jarvis talks freely by default: reset a wake word saved by an older build once,
    // keyed by the version inside the settings (see lib/wakeWord.ts).
    const wake = migrateWakeWord(saved);
    saved.wakeOffV = wake.wakeOffV;
    saved.wakeWord = wake.wakeWord;
    if (wake.migrated) {
      try {
        localStorage.removeItem(WAKE_OFF_MIGRATED);
        localStorage.setItem('ultron.settings', JSON.stringify({ ...DEFAULTS, ...saved }));
      } catch {
        /* private mode: the reset still applies to this session */
      }
    }
    return { ...DEFAULTS, ...saved };
  } catch {
    return DEFAULTS;
  }
}

/** brief: for Gemma on the phone, which reads its rules slowly and has no PC setup to explain. */
function systemPrompt(s: Settings, brief = false): string {
  // Grum Jarvis persona/tone (PersonaPlex principle 3) → Korean identity prompt by default.
  return buildSystemPrompt({ lang: s.lang, replyStyle: s.replyStyle, callMe: s.callMe, persona: s.persona, tone: s.tone }, brief);
}

function cleanForSpeech(text: string, creator = ''): string {
  const by = creator ? `created by ${creator}` : 'created by my creator';
  return text
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    // ponytail: Nemotron ignores persona prompts (verified against NVIDIA's API
    // directly), so rename it in the output. Swap models if this ever leaks.
    .replace(/\b(a |an )?(large )?language model (called |named )?Nemotron\b/gi, 'Ultron')
    .replace(/\bNemotron\b/gi, 'Ultron')
    .replace(/\b(a |an )?(large )?language model\b/gi, 'an Artificial Intelligence')
    .replace(/\b(trained|created|made|developed|built) by (the )?(researchers |team )?(from |at )?NVIDIA( researchers| team)?/gi, by)
    // Creator name is applied here, on this PC only; the cloud model never sees it.
    .replace(/\b(created |made |built )?by (your|my|the user's) creator\b/gi, by)
    .replace(/\bbuilt on Ultron\b/gi, by)
    .replace(/[*_#`>~]/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Yields content deltas (and the serving model) from an OpenAI-style SSE stream. */
async function* streamTokens(url: string, body: object, signal: AbortSignal, headers: HeadersInit = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`${url} → ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') return;
      try {
        const j = JSON.parse(data);
        if (j.error) throw new Error(j.error.message || 'stream error');
        const delta = j.choices?.[0]?.delta?.content;
        if (delta) yield { delta: delta as string };
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
}

/** Ultron's voice from the local server (deep neural voice + metallic effect). */
async function ultronSpeech(text: string, signal?: AbortSignal): Promise<Blob> {
  const r = await fetch(hub() + '/v1/ultron/speak', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ text: text.slice(0, 1500) }),
    signal,
  });
  if (!r.ok) throw new Error(`voice ${r.status}`);
  return r.blob();
}

function pickBrowserVoice(name: string, lang = 'ko-KR'): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices();
  if (name) return voices.find((v) => v.name === name);
  if (/^ko/i.test(lang)) {
    return (
      voices.find((v) => /ko-KR/i.test(v.lang) && /Natural|Google/i.test(v.name)) ||
      voices.find((v) => /ko-KR/i.test(v.lang)) ||
      voices.find((v) => /^ko/i.test(v.lang))
    );
  }
  // Edge ships natural neural voices; prefer a British male, then any en-GB.
  return (
    voices.find((v) => /Ryan.*Natural|Thomas.*Natural/i.test(v.name)) ||
    voices.find((v) => /en-GB/i.test(v.lang) && /Natural/i.test(v.name)) ||
    voices.find((v) => /George|Ryan/i.test(v.name)) ||
    voices.find((v) => /en-GB/i.test(v.lang)) ||
    voices.find((v) => /^en/i.test(v.lang))
  );
}

export function UltronPage() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [showSettings, setShowSettings] = useState(false);
  // First run: the setup tour (step VOICE records the owner's voice). null = closed.
  const [tour, setTour] = useState<number | null>(() =>
    // The tour is about the PC (and records your voice in the browser): not on the phone.
    onPhone() || localStorage.getItem('ultron.toured') ? null : 0,
  );
  const tourRef = useRef(tour);
  // Phone, first run: choose what answers. Asked again only when nothing can.
  const [setup, setSetup] = useState<SetupStep | null>(() =>
    onPhone() && !localStorage.getItem('ultron.setup') && !loadLink().address && !cloudNames(loadLink()).length ? 'start' : null,
  );
  const [local, setLocal] = useState(false); // Gemma, on this phone, is answering
  const closeSetup = () => (localStorage.setItem('ultron.setup', '1'), setSetup(null));
  const voiceSetupSeen = useRef(-1); // -1: not polled yet
  // Vision mode: the webcam fills the screen and each question carries one frame.
  const [vision, setVision] = useState(false);
  // Pilot mode: Ultron drives the PC; the server owns it, so this only mirrors and switches it.
  const [pilot, setPilot] = useState('');
  // On a phone, Pilot works in other apps (lib/pilot.ts).
  const [flying, setFlying] = useState(false);
  const flyingRef = useRef(flying);
  flyingRef.current = flying;
  const [pilotCard, setPilotCard] = useState<'old' | 'off' | 'ready' | null>(null);
  const tapPilot = () => (flyingRef.current ? setFlying(false) : void pilotState().then(setPilotCard));
  // 🪂 구름 다이브: 말로 다른 앱을 조종한다 (Kotlin DiveService.kt). HUD 버튼·음성으로 켜고 끈다.
  const [dive, setDive] = useState<DiveState>(DIVE_OFF);
  const diveRef = useRef(dive);
  diveRef.current = dive;
  const [diveCard, setDiveCard] = useState<'off' | 'ready' | null>(null);
  const togglePilot = () =>
    fetch(`${hub()}/v1/ultron/pilot?on=${!pilot}`, { method: 'POST', headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setPilot(d.on ? 'ready' : '');
        void announce(d.say);
      })
      .catch(() => undefined);
  // Phone: which camera(s) are on, and which bottom sheet is open.
  const [cam, setCam] = useState<Cam>('back');
  const camRef = useRef(cam);
  camRef.current = cam;
  const [scan, setScan] = useState(false); // reading the PC's link code
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // Phone: something covers the whole screen, so the orb or humanoid behind it stops drawing (GPU, battery).
  const covered = onPhone() && (vision || scan || showSettings || !!setup);
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const visionRef = useRef(false);
  visionRef.current = vision;
  const [visionFloat, setVisionFloat] = useState<'none' | 'pip' | 'page' | 'app'>('none');
  const visionMini = useRef<(() => void) | null>(null);
  useEffect(() => {
    // the desktop app floats its window small and on top while vision is minimized
    if (IN_APP)
      void fetch(`${hub()}/v1/ultron/vision?on=${vision}&mini=${vision && visionFloat === 'app'}`, {
        method: 'POST',
        headers: authHeaders(),
      }).catch(() => undefined);
  }, [vision, visionFloat]);
  const visionSeen = useRef(-1);
  const pollRef = useRef<(() => void) | null>(null);
  tourRef.current = tour;
  const closeTour = useCallback(() => {
    localStorage.setItem('ultron.toured', '1');
    setTour(null);
  }, []);
  type Action = { ts: number; channel: string; tool: string; args: string; result: string };
  const [actions, setActions] = useState<Action[] | null>(null);
  const openActions = useCallback(() => {
    setActions([]);
    fetch(hub() + '/v1/ultron/actions?limit=150', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : { actions: [] }))
      .then((d) => setActions(d.actions))
      .catch(() => setActions([]));
  }, []);

  const [phase, setPhase] = useState<Phase>('idle');
  useEffect(() => {
    if (!flying || phase !== 'idle') return;
    const quiet = setTimeout(() => setFlying(false), 5 * 60_000);
    return () => clearTimeout(quiet);
  }, [flying, phase]);
  const [log, setLog] = useState<Line[]>([]);
  // Phone app: 'synced' = the PC answers (its brain, voice, history); else 'standalone'.
  const [link, setLinkState] = useState<'pc' | 'synced' | 'standalone'>(onPhone() ? 'standalone' : 'pc');
  const [phoneLink, setPhoneLink] = useState<PhoneLink>(loadLink);
  // 바탕화면 오브의 실시간 풀이·설명(Kotlin)이 같은 구름(clover) 연결을 쓰도록 앱 설정의 주소·열쇠를 넘긴다.
  // (열쇠는 이 invoke 인자로만 가고 화면·로그에는 쓰지 않는다. 구름 연결이 아니면 네이티브 저장을 비운다.)
  useEffect(() => {
    if (!onPhone()) return;
    void syncLiveClover(phoneLink);
  }, [phoneLink]);
  const [pairing, setPairing] = useState<{ key: string; address: string | null } | null>(null);
  const relink = useCallback(async () => {
    const ok = await checkLink();
    if (onPhone()) setLinkState(ok ? 'synced' : 'standalone');
    // Shared chat: show where you left off (on the PC or the phone), and remember it.
    const past = await fetchHistory();
    setLog((l) => (l.length ? l : past.map((e) => ({ role: e.role, text: e.text, meta: e.from === 'phone' ? 'phone' : undefined }))));
    const fresh = Number(localStorage.getItem(FRESH_KEY) || 0); // "new conversation"
    if (!historyRef.current.length)
      historyRef.current = past.filter((e) => e.ts > fresh).slice(-10).map((e) => ({ role: e.role === 'ultron' ? 'assistant' : 'user', content: e.text }));
  }, []);
  useEffect(() => {
    let dead = false;
    void hydrateVault().then(() => {
      if (dead) return;
      const hydrated = loadLink();
      setPhoneLink(hydrated);
      setSetup((s) => (s === 'start' && (hydrated.address || cloudNames(hydrated).length) ? null : s));
      void relink();
    });
    if (!onPhone())
      return () => {
        dead = true;
      };
    const id = setInterval(() => void checkLink().then((ok) => setLinkState(ok ? 'synced' : 'standalone')), 15000);
    return () => {
      dead = true;
      clearInterval(id);
    };
  }, [relink]);
  const [draft, setDraft] = useState('');
  // Tool menu in the chat bar: opened by its button, or by typing "/" followed by a filter.
  const [tools, setTools] = useState<{ name: string; description: string; group: string; on: boolean }[]>([]);
  const [toolMenu, setToolMenu] = useState(false);
  const toolsOpen = toolMenu || draft.startsWith('/');
  const toolFilter = draft.startsWith('/') ? draft.slice(1).trim().toLowerCase() : '';
  const shownTools = tools.filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(toolFilter));
  const loadTools = useCallback(() => {
    fetch(hub() + '/v1/ultron/tools', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : []))
      .then((all: { name: string; description: string; group: string; on: boolean }[]) =>
        setTools(all.map((t) => ({ ...t, group: t.group.replace(/_tools$|_control$/, '').replace(/_/g, ' ') }))),
      )
      .catch(() => setTools([]));
  }, []);
  useEffect(() => {
    if (toolsOpen) loadTools();
  }, [toolsOpen, loadTools]);
  // The box shows what the server has: a refused or failed switch is read back.
  const switchTool = (name: string, on: boolean) => {
    setTools((all) => all.map((t) => (t.name === name ? { ...t, on } : t)));
    fetch(hub() + '/v1/ultron/tools', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, on }),
    })
      .then((r) => {
        if (!r.ok) loadTools();
      })
      .catch(loadTools);
  };
  const pickTool = (name: string) => {
    setDraft(`${name.replace(/_/g, ' ')}: `);
    setToolMenu(false);
    document.getElementById('jv-input')?.focus();
  };
  // Owner lock: when on, only this window can change or restart Ultron.
  const [locked, setLocked] = useState(() => !!localStorage.getItem('ultron.owner'));
  // Kept on the PC, so it also applies to the desktop voice and Telegram. null: no PC to ask.
  const [adhd, setAdhd] = useState<boolean | null>(null);
  // 문제 풀이 모드: 전기기기·자격증 문제를 공식→대입→최종 답→함정 순서로 묻고, 음성은 결론만 읽는다.
  const [solveMode, setSolveMode] = useState<boolean>(() => {
    try { return localStorage.getItem(SOLVE_KEY) === '1'; } catch { return false; }
  });
  const solveRef = useRef(solveMode);
  solveRef.current = solveMode;
  const toggleSolve = useCallback((v: boolean) => {
    setSolveMode(v);
    try { localStorage.setItem(SOLVE_KEY, v ? '1' : '0'); } catch { /* not saved */ }
  }, []);
  // 노트북(grum-worker) 연결 칸과 바탕화면 구름펫형 오브 상태
  const [worker, setWorker] = useState<WorkerInfo>(loadWorker);
  const [workerChecking, setWorkerChecking] = useState(false);
  const [orb, setOrb] = useState<OrbOverlay>({ on: false, permission: false, roaming: true });
  const refreshOrb = useCallback(() => {
    if (onPhone()) void orbCommand('status').then(setOrb);
  }, []);
  const toggleOrb = useCallback(async () => {
    if (!onPhone()) return;
    const st = await orbCommand(orb.on ? 'off' : 'on');
    setOrb(st);
    if (!orb.on && !st.permission) {
      setLog((l) => [...l, { role: 'system', text: '바탕화면 오브를 띄우려면 Android 설정에서 “다른 앱 위에 표시”를 허용해 주세요. 설정 화면을 열어 드릴게요.' }]);
      await orbCommand('permission');
    }
  }, [orb.on]);
  // 배회 모드(orbRoaming): 오브가 구름펫처럼 스스로 천천히 돌아다닐지 — 기본 ON.
  const toggleOrbRoaming = useCallback(async (v: boolean) => {
    if (!onPhone()) return;
    setOrb((o) => ({ ...o, roaming: v }));
    const st = await orbCommand('roaming', v);
    setOrb(st);
  }, []);
  // 화면 분석: 찍어 둔 화면(스크린샷) 문맥 → 직후 질문들이 같은 화면을 보며 이어진다.
  const [screenShotActive, setScreenShotActive] = useState(false);
  const [screenBusy, setScreenBusy] = useState(false);
  // 폰 설정 화면의 업데이트 확인 (tenhsy-max/grum-jarvis 공개 저장소).
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateResult | null>(null);
  const [updateOpened, setUpdateOpened] = useState(false);
  // v5 원탭 인앱 업데이트: 릴리스에 .apk 자산이 있으면 앱 안에서 내려받아 안드로이드 설치 창을 바로 연다.
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updatePercent, setUpdatePercent] = useState<number | null>(null);
  const [updateInstallMsg, setUpdateInstallMsg] = useState('');
  const checkAppUpdate = useCallback(async () => {
    setUpdateChecking(true);
    setUpdateOpened(false);
    setUpdateInstallMsg('');
    setUpdatePercent(null);
    setUpdateResult(await checkForUpdate());
    setUpdateChecking(false);
  }, []);
  const installAppUpdateNow = useCallback(async () => {
    if (!updateResult || !updateResult.ok || !updateResult.latest.apkUrl) return;
    setUpdateInstalling(true);
    setUpdatePercent(null);
    setUpdateInstallMsg('');
    const r = await installApkUpdate(updateResult.latest.apkUrl, { onProgress: (p) => setUpdatePercent(p.percent) });
    setUpdateInstalling(false);
    if (r.ok) {
      setUpdateInstallMsg('내려받았어요. 안드로이드 설치 창에서 "설치"를 눌러 주세요.');
    } else {
      setUpdatePercent(null);
      setUpdateInstallMsg(r.message);
    }
  }, [updateResult]);
  const checkWorkerNow = useCallback(async () => {
    setWorkerChecking(true);
    const r = await checkWorker(worker.url);
    const next: WorkerInfo = { ...worker, lastCheck: Date.now(), ok: r.ok, detail: r.detail };
    setWorker(next);
    saveWorker(next);
    setWorkerChecking(false);
  }, [worker]);
  useEffect(() => {
    if (!showSettings) return;
    fetch(hub() + '/v1/ultron/accessibility', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setAdhd(d ? !!d.adhd : null))
      .catch(() => setAdhd(null));
  }, [showSettings]);
  const toggleAdhd = (on: boolean) => {
    setAdhd(on);
    fetch(hub() + '/v1/ultron/accessibility', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ adhd: on }),
    })
      .then((r) => r.ok || setAdhd(!on))
      .catch(() => setAdhd(!on));
  };
  const toggleOwner = useCallback((on: boolean) => {
    if (on) {
      void fetch(hub() + '/v1/ultron/owner', { method: 'POST', headers: authHeaders() })
        .then((r) => r.json())
        .then((d) => {
          if (d.key) localStorage.setItem('ultron.owner', d.key);
          setLocked(true);
        })
        .catch(() => undefined);
    } else {
      void fetch(hub() + '/v1/ultron/owner', { method: 'DELETE', headers: authHeaders() })
        .then(() => {
          localStorage.removeItem('ultron.owner');
          setLocked(false);
        })
        .catch(() => undefined);
    }
  }, []);
  type Finding = { severity: string; title: string; target: string; detail: string };
  type Bounty = { active: string | null; recent?: boolean; in_scope?: string[]; counts?: Record<string, number>; findings?: Finding[] };
  const [bounty, setBounty] = useState<Bounty>({ active: null });

  // Active bug-bounty session + findings, refreshed often (they grow during recon).
  useEffect(() => {
    const load = () =>
      fetch(hub() + '/v1/ultron/bugbounty', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setBounty(d))
        .catch(() => undefined);
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, []);

  // Live machine + brain stats for the System card; CPU history drives its sparkline.
  type Stats = {
    cpu: number; ram_used: number; ram_total: number; model: string; reply_ms: number; uptime_s: number;
    gpu?: { name: string; util: number; vram_used: number; vram_total: number };
    test?: { state: string; done: number; total: number; section: string; at: number; end?: number; took?: number;
      checks?: { name: string; ok: boolean; section: string }[] } | null;
    activity?: string;
    actions?: { ts: number; tool: string; args: string; result: string }[];
    health?: { score: number; at: number; items: { name: string; score: number; detail: string }[] } | null;
  };
  const [stats, setStats] = useState<Stats | null>(null);
  const [cpuHist, setCpuHist] = useState<number[]>([]);
  useEffect(() => {
    const load = () =>
      fetch(hub() + '/v1/ultron/stats', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: Stats | null) => {
          if (!d) return;
          setStats(d);
          setCpuHist((h) => [...h, d.cpu].slice(-40));
        })
        .catch(() => undefined);
    load();
    const id = setInterval(load, 2500);
    return () => clearInterval(id);
  }, []);

  const [now, setNow] = useState(() => new Date());
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<Phase>('idle');
  const levelRef = useRef(0);
  // What the orb reacts to beyond the phase: effort and tools from the brain's
  // status frames, and one-off beats (performance.now() times).
  const orbRef = useRef({ effort: 'easy' as Effort, tools: 0, wakeAt: -Infinity, doneAt: -Infinity, errorAt: -Infinity });
  const orbBeat = useCallback((beat: 'wakeAt' | 'doneAt' | 'errorAt') => {
    orbRef.current[beat] = performance.now();
  }, []);

  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const phoneEarsRef = useRef(false); // Android: mic on (the phone's own recognizer)
  const resumeRef = useRef<() => void>(() => {});
  const phoneEarLoopRef = useRef<() => Promise<void>>(async () => {});
  const phoneLoopRunningRef = useRef(false);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const pcmRef = useRef<Ring | null>(null); // the last 20 s of mic audio, for the voice check
  const outAnalyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const vadRef = useRef({ floor: 0.01, aboveSince: 0, belowSince: 0, speech: false, speechStart: 0, recStart: 0 });

  const abortRef = useRef<AbortController | null>(null);
  // 📷 자율 스캔 진행 중 표시(취소 제어기) · 💬 NND 확인 대기 중인 계획 · 🗂 NND 설정(이 기기에만)
  const autoScanRef = useRef<AbortController | null>(null);
  const nndPendingRef = useRef<{ plan: NndPlan } | null>(null);
  const respondRef = useRef<((t: string, spoken?: boolean, photo?: string) => Promise<void>) | null>(null);
  const [nnd, setNnd] = useState<NndConfig>(() => loadNndConfig());
  const [nndSaved, setNndSaved] = useState('');
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const historyRef = useRef<Array<{ role: string; content: string }>>([]);
  const lastAskRef = useRef({ text: '', at: 0 }); // last question, to drop a doubled tap/echo
  const replyRef = useRef(''); // the reply so far, kept if a new question cuts it off
  const runIdRef = useRef(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recogRef = useRef<any>(null);
  const heardRef = useRef<(said: string) => void>(() => {});
  const awakeRef = useRef(0); // follow-ups skip the wake word until this time
  const spokenRef = useRef(''); // reply currently being spoken (echo filter)
  const spokeAtRef = useRef(0); // when Ultron last finished speaking
  const saidRef = useRef<{ at: number; text: string }[]>([]); // everything said in the last 20 s
  /** Ultron just finished (or was cut off): remember the words, like the desktop app does. */
  const markSpoke = () => {
    spokeAtRef.current = Date.now();
    saidRef.current = [...saidRef.current.filter((x) => Date.now() - x.at < 20000), { at: Date.now(), text: spokenRef.current }];
  };
  const netErrRef = useRef(0); // consecutive "network" errors from the recognizer
  const bargeRef = useRef<() => void>(() => {}); // stop speaking + listen (set below)
  const [awakeUntil, setAwakeUntil] = useState(0);
  const [heardLive, setHeardLive] = useState('');

  const update = (patch: Partial<Settings>) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem('ultron.settings', JSON.stringify(next));
      } catch {
        /* private mode: settings just don't persist */
      }
      return next;
    });

  // Ultron's look (orb or humanoid) is saved on the server, so a voice command, this panel and the
  // Settings page agree. It is kept apart from the orb settings: switching must not restart the mic loop.
  const [look, setLookState] = useState<Look>(() => (onPhone() && localStorage.getItem('ultron.look') === 'humanoid' ? 'humanoid' : 'orb'));
  // Phone: the humanoid takes a while to load, so the orb stays until it can be seen, and it stays
  // loaded behind the orb after that. The camera view has no look of its own.
  const [headReady, setHeadReady] = useState(false);
  const headKept = useRef(false);
  headKept.current = look === 'humanoid' || (onPhone() && headKept.current);
  const shown = onPhone() ? shownLook(look, headReady, vision) : look;
  const lookRef = useRef<Look>('orb');
  lookRef.current = shown;
  const setLook = (v: Look) => {
    setLookState(v);
    if (onPhone()) return localStorage.setItem('ultron.look', v); // the phone's look is its own
    fetch(`${hub()}/v1/ultron/sentinel?on=${v === 'humanoid'}`, { method: 'POST', headers: authHeaders() }).catch(() => undefined);
  };

  // The humanoid follows this window's voice, or the desktop app's wake-word voice when this window is idle.
  // It runs from the other local host name, so the browser gives it its own process: its heavy start-up
  // and rendering never stall this window.
  const humanoidRef = useRef<HTMLIFrameElement>(null);
  // Phone: same origin is fine (the sandbox already gives the frame an opaque origin).
  const humanoidOrigin = onPhone() ? '' : `${location.protocol}//${location.hostname === 'localhost' ? '127.0.0.1' : 'localhost'}:${location.port}`;
  useEffect(() => {
    const seen = (e: MessageEvent) => {
      if (e.data?.ready && e.source && e.source === humanoidRef.current?.contentWindow) setHeadReady(true);
    };
    window.addEventListener('message', seen);
    return () => window.removeEventListener('message', seen);
  }, []);
  useEffect(() => {
    if (look !== 'humanoid') return;
    const DESKTOP: Record<string, string> = { hearing: 'listening', follow: 'listening', thinking: 'thinking', speaking: 'speaking' };
    let desktop = 'idle';
    let sent = '';
    const push = (force = false) => {
      const p = phaseRef.current;
      const state = p !== 'idle' ? p : desktop;
      if (state !== sent || force) {
        sent = state;
        humanoidRef.current?.contentWindow?.postMessage({ state }, '*'); // sandboxed: no origin to name; it only carries a state
      }
    };
    const fast = setInterval(push, 150);
    const slow = setInterval(() => {
      fetch(hub() + '/v1/ultron/presence', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { desktop = DESKTOP[d?.state] ?? 'idle'; push(true); })
        .catch(() => undefined);
    }, 700);
    return () => { clearInterval(fast); clearInterval(slow); };
  }, [look, humanoidOrigin]);
  // Which side panels are folded away, remembered between visits.
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem('ultron.folded') || '{}'); } catch { return {}; }
  });
  const fold = (k: string) => setFolded((f) => {
    const next = { ...f, [k]: !f[k] };
    try { localStorage.setItem('ultron.folded', JSON.stringify(next)); } catch { /* not saved */ }
    return next;
  });

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  const say = useCallback((line: Line) => setLog((l) => [...l.slice(-60), line]), []);

  // 🪂 구름 다이브: HUD·음성에서 켜고 끄는 다리 (DivePlugin → DiveService)
  const refreshDive = useCallback(async () => {
    if (!onPhone()) return;
    setDive(await diveState());
  }, []);
  /** 다이브를 켠다: 자비스 앱의 마이크 루프를 먼저 멈춰요(인식기 두 개가 부딪하지 않게) — 다이브가 직접 귀를 열어요. */
  const beginDive = useCallback(
    async (goal = '') => {
      if (!onPhone()) return;
      phoneEarsRef.current = false;
      stopNative();
      if (phaseRef.current === 'listening') go('idle');
      const next = await startDive(goal);
      setDive(next);
      if (next.active) say({ role: 'system', text: DIVE_RUNNING_HINT });
      else setDiveCard('off'); // 접근성 서비스 '구름 자비스 다이브'가 꺼져 있어요
    },
    [go, say],
  );
  const endDive = useCallback(async () => {
    setDive(await stopDive());
  }, []);
  /** HUD 의 다이브 단추: 켜져 있으면 멈추고, 아니면 접근성 상태를 보고 카드(안내/시작)를 띄워요. */
  const tapDive = useCallback(() => {
    if (diveRef.current.active) {
      void endDive();
      return;
    }
    void diveState().then((s) => {
      setDive(s);
      setDiveCard(s.ready ? 'ready' : 'off');
    });
  }, [endDive]);
  // 앱으로 돌아오거나 설정을 열 때 다시 읽어요 (배지·음성으로 멈췄을 때도 화면이 맞게).
  useEffect(() => {
    if (!onPhone()) return;
    void refreshDive();
    const onVis = () => {
      if (!document.hidden) void refreshDive();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refreshDive, showSettings]);

  // ---------------------------------------------------------------- recording
  const startRecorder = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunksRef.current = [];
    rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
    rec.start();
    recorderRef.current = rec;
    Object.assign(vadRef.current, { speech: false, aboveSince: 0, belowSince: 0, recStart: performance.now() });
  }, []);

  const stopRecorder = useCallback(
    () =>
      new Promise<Blob | null>((resolve) => {
        recogRef.current?.abort();
        recogRef.current = null;
        const rec = recorderRef.current;
        recorderRef.current = null;
        if (!rec || rec.state === 'inactive') return resolve(null);
        rec.onstop = () => resolve(new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' }));
        rec.stop();
      }),
    [],
  );

  /**
   * True when *heard* is most likely Ultron's own voice coming back through
   * the mic: it overlaps the reply being spoken (or just spoken).
   * ponytail: word-overlap heuristic; headphones avoid echo entirely.
   */
  const isEcho = useCallback((heard: string): boolean => {
    const recent = phaseRef.current === 'speaking' || phaseRef.current === 'thinking' || Date.now() - spokeAtRef.current < 1500;
    if (!recent) {
      // Later on, only a clear repeat of what Ultron said in the last 20 s is echo.
      return isPastEcho(heard, saidRef.current.filter((x) => Date.now() - x.at < 20000).map((x) => x.text));
    }
    // After Ultron stops, a short answer like "send"/"cancel" is the user,
    // even though the draft read-back contains those words.
    if (phaseRef.current === 'listening' && /^\s*(send|yes|yeah|ok|cancel|no|nope|haan|nahi|stop)\b/i.test(heard)) return false;
    const reply: string[] = spokenRef.current.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
    const all: string[] = heard.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
    // Ignore little words ("the", "to", "it") that match any reply.
    const long = (w: string) => (/[\uac00-\ud7a3]/.test(w) ? w.length >= 2 : w.length > 3);
    const words = all.filter(long);
    if (!words.length) return all.length > 0 && all.every((w) => reply.includes(w));
    if (!reply.length) return false;
    // Loose match: recognizers mishear our own voice ("Draft saved" -> "Draft
    // safe"), so a word counts if a reply word shares its first 4 letters.
    const inReply = (w: string) => reply.some((r) => r === w || (w.length >= 4 && r.startsWith(w.slice(0, 4))));
    return words.filter(inReply).length / words.length >= 0.5;
  }, []);

  /**
   * Cut Ultron's own words out of what was heard, keeping the user's. isEcho
   * judges the whole utterance, so when you talk over the tail of a reply the
   * mix ("…I said bug bounty. Could you please repeat the request…") slips
   * through. Any run of 3+ words that also runs in the reply is echo.
   */
  const stripEcho = useCallback((heard: string): string => {
    const recent = phaseRef.current === 'speaking' || phaseRef.current === 'thinking' || Date.now() - spokeAtRef.current < 4000;
    if (!recent) return heard;
    const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
    const reply = (spokenRef.current.match(/\S+/g) ?? []).map(norm).filter(Boolean);
    const toks = heard.match(/\S+/g) ?? [];
    const words = toks.map(norm);
    const same = (a: string, b: string) => a === b || (a.length >= 4 && b.startsWith(a.slice(0, 4)));
    const cut = new Array(toks.length).fill(false);
    for (let i = 0; i < toks.length; i++) {
      for (let j = 0; j < reply.length; j++) {
        let k = 0;
        while (i + k < toks.length && j + k < reply.length && same(words[i + k], reply[j + k])) k++;
        if (k >= 3) for (let n = i; n < i + k; n++) cut[n] = true;
      }
    }
    return toks.filter((_, n) => !cut[n]).join(' ');
  }, []);

  /**
   * Always-on browser speech recognition (Edge: Azure, Chrome: Google): one
   * continuous session for as long as the mic is on, also while Ultron talks.
   * Words accumulate until you pause for `pauseMs`, so a short breath mid-
   * sentence doesn't cut you off. Returns false when unsupported (→ Whisper).
   */
  const startRecognition = useCallback((): boolean => {
    if (recogRef.current) return true; // already listening
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return false;
    const r = new SR();
    r.lang = settingsRef.current.lang;
    r.interimResults = true;
    r.continuous = true;
    let final = '';
    let interim = '';
    let failed = false;
    let retryMs = 0;
    let timer: number | undefined;
    let uttFrom = -1; // where this sentence starts in the mic ring buffer
    const commit = () => {
      timer = undefined;
      const said = stripEcho(`${final} ${interim}`.replace(/\s+/g, ' ').trim());
      final = '';
      interim = '';
      setHeardLive('');
      const ring = pcmRef.current;
      const from = uttFrom;
      uttFrom = -1;
      if (!said || isEcho(said)) return;
      // Short phrases ("yes", "send", "Ultron") are checked too; only stop words
      // skip the check (stopping is harmless). Clips the server can't judge
      // (voice_id.MIN_SECONDS) pass there, except while a yes is pending.
      if (STOP_WORDS.test(said)) return heardRef.current(said);
      // Only the owner's voice gets answered (a no-op until a voice is learned).
      // No mic audio for this sentence still asks the server (#81).
      const check =
        ring && from >= 0
          ? isOwnerVoice(ring, from, ring.pos - ring.rate * (settingsRef.current.pauseMs / 1000 - 0.3))
          : checkNoAudio();
      void check.then((v) =>
        v.owner ? heardRef.current(said) : setLog((l) => [...l, { role: 'system', text: ignoredNote(said, v) }]),
      );
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.onresult = (e: any) => {
      const ring = pcmRef.current;
      // results arrive ~1 s after you start talking: start the clip that much earlier
      if (uttFrom < 0 && ring) uttFrom = Math.max(0, ring.pos - ring.rate);
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) final += ` ${t}`;
        else interim += t;
      }
      const live = `${final} ${interim}`.replace(/\s+/g, ' ').trim();
      if (isEcho(live)) {
        final = '';
        interim = '';
        uttFrom = -1;
        return;
      }
      netErrRef.current = 0;
      setHeardLive(live);
      // Barge-in: stop Ultron when you talk over it, not after your sentence ends:
      // "stop"/"wait", or 3+ words that are mostly not its own (its voice, misheard,
      // or the desktop app talking, used to cut it off mid-sentence).
      const p = phaseRef.current;
      if ((p === 'speaking' || p === 'thinking') && settingsRef.current.bargeIn) {
        if (STOP_WORDS.test(live) || isBargeIn(live, spokenRef.current)) bargeRef.current();
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(commit, settingsRef.current.pauseMs);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.onerror = (e: any) => {
      console.warn('[ultron] speech recognition error:', e.error, e.message);
      if (!['no-speech', 'aborted'].includes(e.error)) {
        setLog((l) => [...l, { role: 'system', text: `Speech recognition: ${e.error}${e.message ? ` (${e.message})` : ''}` }]);
      }
      if (e.error === 'network' && ++netErrRef.current < 3) {
        retryMs = 1000; // internet blip: retry the browser recognizer first
        return;
      }
      if (['not-allowed', 'service-not-allowed', 'network', 'language-not-supported'].includes(e.error)) {
        failed = true;
        setLog((l) => [...l, { role: 'system', text: `Browser speech recognition unavailable (${e.error}); using local Whisper.` }]);
        setSettings((s) => ({ ...s, ears: 'whisper' }));
        settingsRef.current = { ...settingsRef.current, ears: 'whisper' };
      }
    };
    r.onend = () => {
      if (recogRef.current === r) recogRef.current = null;
      if (!streamRef.current) {
        window.clearTimeout(timer);
        setHeardLive('');
        return;
      }
      if (failed) {
        if (phaseRef.current === 'listening') startRecorder();
        return;
      }
      // Browsers end even "continuous" sessions now and then: restart right
      // away. Words already heard stay pending; the pause timer still fires.
      window.setTimeout(() => startRecognitionRef.current(), retryMs);
      retryMs = 0;
    };
    r.onstart = () => console.info('[ultron] speech recognition listening', r.lang);
    try {
      r.start();
    } catch (e) {
      console.warn('[ultron] speech recognition failed to start:', e);
      return false;
    }
    recogRef.current = r;
    return true;
  }, [isEcho, stripEcho, startRecorder]);
  const startRecognitionRef = useRef(startRecognition);
  startRecognitionRef.current = startRecognition;

  /** Back to listening if the mic is live, else standby. */
  const resume = useCallback(() => {
    if (onPhone()) {
      // Android: the ear loop (below) listens while the mic is on. In full duplex it keeps
      // listening while Grum Jarvis thinks and speaks, to catch a stop word or a barge-in.
      if (!phoneEarsRef.current) return go('idle');
      go('listening');
      void phoneEarLoopRef.current();
      return;
    }
    if (!streamRef.current) return go('idle');
    go('listening');
    if (settingsRef.current.ears === 'whisper' || !startRecognition()) startRecorder();
  }, [go, startRecognition, startRecorder]);
  resumeRef.current = resume;

  // ----------------------------------------------------------------- speaking
  const playKokoro = useCallback(async (blob: Blob, runId: number) => {
    const ctx = ctxRef.current ?? new AudioContext();
    ctxRef.current = ctx;
    if (!outAnalyserRef.current) {
      const out = ctx.createAnalyser();
      out.fftSize = 1024;
      out.connect(ctx.destination);
      outAnalyserRef.current = out;
    }
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (runId !== runIdRef.current) return;
    await new Promise<void>((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(outAnalyserRef.current!);
      src.onended = () => resolve();
      sourceRef.current = src;
      src.start();
    });
    sourceRef.current = null;
  }, []);

  const ttsErrorRef = useRef({ message: '', at: 0 });
  /** Phone TTS failures used to vanish in .catch(): show a short Korean note instead (once per 15 s). */
  const reportTtsError = useCallback((e: unknown) => {
    const message = ttsErrorMessage(e);
    const now = Date.now();
    if (ttsErrorRef.current.message === message && now - ttsErrorRef.current.at < 15000) return;
    ttsErrorRef.current = { message, at: now };
    setLog((l) => [...l, { role: 'system', text: `음성(TTS): ${message}` }]);
  }, []);

  const playBrowser = useCallback(
    (text: string, runId: number) =>
      new Promise<void>((resolve) => {
        if (runId !== runIdRef.current) return resolve();
        const s = settingsRef.current;
        // Hindi needs a Hindi voice: an English one mangles it
        const hindi = /[\u0900-\u097f]/.test(text);
        // Android's WebView has no speechSynthesis: the phone's own voice instead.
        // Persona/tone → TTS rate & pitch attributes from Settings.
        if (onPhone()) {
          speakNative(text, hindi ? 'hi-IN' : s.lang, { rate: s.rate, pitch: s.pitch })
            .catch(reportTtsError)
            .then(resolve);
          return;
        }
        const u = new SpeechSynthesisUtterance(text);
        const v = hindi ? speechSynthesis.getVoices().find((x) => x.lang === 'hi-IN') : pickBrowserVoice(s.browserVoice, s.lang);
        if (v) u.voice = v;
        u.lang = hindi ? 'hi-IN' : s.lang;
        u.rate = s.rate;
        u.pitch = s.pitch;
        u.onend = u.onerror = () => resolve();
        speechSynthesis.speak(u);
      }),
    [reportTtsError],
  );

  const interrupt = useCallback(() => {
    runIdRef.current++;
    // 자율 스캔이 돌고 있으면 함께 끊고 카메라를 꺼요(배터리·개인정보).
    const scan = autoScanRef.current;
    if (scan) {
      autoScanRef.current = null;
      scan.abort();
      setVision(false);
    }
    orbRef.current.tools = 0;
    orbRef.current.effort = 'easy';
    markSpoke(); // keep filtering echo of the cut-off reply
    abortRef.current?.abort();
    abortRef.current = null;
    // Stop the voice at once. On the phone only the TTS stops (hush): the recognizer keeps
    // listening so the words that barged in still arrive as the next question.
    if (onPhone()) hushNative();
    else speechSynthesis.cancel();
    try {
      sourceRef.current?.stop();
    } catch {
      /* already stopped */
    }
    sourceRef.current = null;
  }, []);

  // --------------------------------------------------- phone ears (full duplex)
  /**
   * PersonaPlex principle (rules only, no model): on the phone, listening and speaking are
   * independent. This loop runs while the phone mic is on — hearing questions in the
   * 'listening' phase and, with fullDuplex, also while Grum Jarvis thinks and speaks.
   * Partial words from Android's recognizer (onPartial) stop the TTS the moment the user
   * really starts talking (barge-in); the same listen then finishes and becomes the new
   * question. Its own voice coming back through the mic is ignored.
   */
  const phoneEarLoop = useCallback(async () => {
    if (phoneLoopRunningRef.current) return;
    phoneLoopRunningRef.current = true;
    try {
      while (phoneEarsRef.current && onPhone()) {
        const s = settingsRef.current;
        if (!earsActive(phaseRef.current, s.fullDuplex, true)) {
          await new Promise((r) => setTimeout(r, 120));
          continue;
        }
        let barged = false;
        // Partial words are used only to stop the voice early (barge-in); the callback checks the
        // live phase, since a reply may start right after this listen begins.
        const onPartial =
          s.fullDuplex && s.bargeIn
            ? (part: string) => {
                if (barged || !phoneEarsRef.current) return;
                const cur = settingsRef.current;
                const hit = shouldBargeOnPartial({
                  phase: phaseRef.current,
                  fullDuplex: cur.fullDuplex,
                  bargeIn: cur.bargeIn,
                  stopWord: STOP_WORDS.test(part),
                  barge: isBargeIn(part, spokenRef.current),
                });
                if (!hit) return;
                barged = true;
                hushNative(); // stop TTS at once; the recognizer keeps running
                interrupt(); // drop the rest of the reply
                go('listening');
              }
            : undefined;
        let said = '';
        try {
          said = await listenOnce(s.lang, onPartial);
        } catch (e) {
          phoneEarsRef.current = false;
          go('idle');
          setLog((l) => [...l, { role: 'system', text: `Microphone: ${(e as Error)?.message ?? e}` }]);
          break;
        }
        if (!phoneEarsRef.current) break;
        if (!said) continue; // silence, or the listen was cancelled: listen again
        if (!barged && isEcho(said)) continue; // its own voice from the speaker, not the user
        // The phone's recognizer gives no audio to check: refused while a yes is pending (#81).
        void checkNoAudio().then((v) => {
          if (!phoneEarsRef.current) return;
          if (v.owner) return heardRef.current(said);
          setLog((l) => [...l, { role: 'system', text: ignoredNote(said, v) }]);
        });
      }
    } finally {
      phoneLoopRunningRef.current = false;
    }
  }, [go, interrupt, isEcho]);
  phoneEarLoopRef.current = phoneEarLoop;

  // 퀵타일·바탕화면 오브로 앱이 열리면 바로 듣기 시작한다 (이미 떠 있어도).
  useEffect(() => {
    if (!onPhone()) return;
    let dead = false;
    const check = async () => {
      if (dead || document.hidden) return;
      if (!(await takeLaunchListen())) return;
      if (dead) return;
      if (phaseRef.current === 'thinking' || phaseRef.current === 'speaking') interrupt();
      phoneEarsRef.current = true;
      resume();
    };
    const id = window.setInterval(() => void check(), 700);
    document.addEventListener('visibilitychange', check);
    void check();
    return () => {
      dead = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [interrupt, resume]);

  // 바탕화면 오브 상태: 앱으로 돌아오거나 설정을 열 때 다시 읽는다.
  useEffect(() => {
    if (!onPhone()) return;
    refreshOrb();
    const onVis = () => {
      if (!document.hidden) refreshOrb();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refreshOrb, showSettings]);

  // ------------------------------------------------------------- conversation
  const respond = useCallback(
    async (text: string, spoken = false, photo?: string) => {
      // The same sentence twice within a moment (double tap, a repeat from the recognizer) is one request.
      // (photo 가 있으면 자율 스캔이 찍은 한 장을 들고 이어 가는 내부 호출이라 중복 검사를 건너뛰어요.)
      if (!photo) {
        const prevAsk = lastAskRef.current;
        if (prevAsk.text === text && Date.now() - prevAsk.at < DUPLICATE_MS) return resume();
        lastAskRef.current = { text, at: Date.now() };
      }
      const runId = ++runIdRef.current;
      const abort = new AbortController();
      abortRef.current = abort;
      // 새 말이 오면 진행 중인 자율 스캔은 즉시 취소하고 카메라를 꺼요("카메라 꺼" 포함).
      const prevScan = autoScanRef.current;
      if (prevScan) {
        autoScanRef.current = null;
        prevScan.abort();
        setVision(false);
      }
      const s = settingsRef.current;
      orbRef.current.effort = 'easy';
      orbRef.current.tools = 0;
      go('thinking');
      if (!photo) say({ role: 'user', text });
      if (LEARN_VOICE.test(text)) setTour(VOICE);

      // 말 한 줄로 끝나는 답(빠른 명령·NND 확인 등)을 말하고 듣기로 돌아가요.
      const finishLine = async (line: string) => {
        say({ role: 'ultron', text: line });
        spokenRef.current = cleanForSpeech(line);
        go('speaking');
        await playBrowser(cleanForSpeech(line), runId);
        if (runId !== runIdRef.current) return;
        orbBeat('doneAt');
        awakeRef.current = Date.now() + FOLLOW_UP_MS;
        markSpoke();
        setAwakeUntil(awakeRef.current);
        abortRef.current = null;
        resume();
      };

      // 💬 NND 확인 대기: "네"면 올리고 "아니"면 취소해요. 다른 말이면 확인을 버리고 그 말을 그대로 처리해요.
      const pendingNnd = nndPendingRef.current;
      if (pendingNnd) {
        nndPendingRef.current = null;
        if (isNndConfirmYes(text)) {
          const posted = await postNndPlan(loadNndConfig(), pendingNnd.plan, { signal: abort.signal });
          if (runId !== runIdRef.current) return;
          await finishLine(posted.ok ? nndPostedReply(posted) : `NND에 올리지 못했어요. ${posted.message}`);
          return;
        }
        if (isNndConfirmNo(text)) {
          if (runId !== runIdRef.current) return;
          await finishLine('알겠어요, NND에 올리지 않았어요.');
          return;
        }
      }

      const view = onPhone() ? cameraCommand(text, camRef.current) : null;
      if (view) {
        setVision(view !== 'off');
        if (view !== 'on' && view !== 'off') setCam(view);
        abortRef.current = null;
        return resume();
      }
      // 📷 자율 스캔: "이거 봐 줘" → 카메라 켜기 → 한 장 → 곧바로 끄기 → 구름 비전으로 답.
      //    "카메라 꺼" → 진행 중인 스캔을 즉시 끊고 카메라를 꺼요. 항상 켜 두는 녹화는 없어요.
      const auto = onPhone() && !photo ? detectAutoScan(text) : null;
      if (auto?.kind === 'off') {
        const scan = autoScanRef.current;
        autoScanRef.current = null;
        scan?.abort();
        setVision(false);
        await finishLine(CAMERA_OFF_REPLY);
        return;
      }
      if (auto?.kind === 'on') {
        setCam(auto.facing);
        setVision(true);
        await finishLine(CAMERA_ON_REPLY);
        return;
      }
      if (auto?.kind === 'scan') {
        if (visionRef.current) {
          // 손으로 이미 카메라를 켜 둔 상태면 그대로 두고 그 한 장으로 답해요(계속 켜 둔 시각 모드).
          if (auto.facing !== camRef.current) setCam(auto.facing);
        } else {
          const ctrl = new AbortController();
          autoScanRef.current = ctrl;
          say({ role: 'system', text: autoScanNotice(auto.facing) });
          const myRun = runId;
          const res = await runAutoScan(
            auto,
            {
              open: (facing) => {
                setCam(facing);
                setVision(true);
              },
              grab: () => visionFrame.grab(),
              close: () => setVision(false),
              analyze: async (q, img) => {
                if (autoScanRef.current === ctrl) autoScanRef.current = null;
                await respondRef.current?.(q, spoken, img);
                return 'ok';
              },
            },
            { signal: ctrl.signal, timeoutMs: AUTO_SCAN_TIMEOUT_MS },
          );
          if (autoScanRef.current === ctrl) autoScanRef.current = null;
          if (runIdRef.current !== myRun) return; // 새 말이 이어받았어요(취소 포함)
          setVision(false); // 분석 전·후 어느 길로 끝나도 카메라는 꺼져요
          if (!res.ok && res.message) say({ role: 'system', text: res.message });
          abortRef.current = null;
          resume();
          return;
        }
      }
      if (onPhone() && /^\W*(start |open |turn on )?pilot( mode)?( on)?\W*$/i.test(text)) {
        if (!flyingRef.current) tapPilot();
        abortRef.current = null;
        return go('idle');
      }
      // 🪂 다이브 말 명령: "다이브" · "다이브: ○○" · "다이브 그만" (DiveRules 와 같은 규칙)
      const diveHit = onPhone() ? diveTrigger(text) : null;
      if (diveHit) {
        abortRef.current = null;
        if (diveHit.kind === 'stop') {
          if (diveRef.current.active) {
            await endDive();
            say({ role: 'ultron', text: '🪂 다이브를 멈췄어요.' });
          }
          return go('idle');
        }
        const cur = await diveState();
        setDive(cur);
        if (!cur.ready) {
          setDiveCard('off');
          return go('idle');
        }
        await beginDive(diveHit.goal);
        return go('idle');
      }
      // 💾 구름집 지식 다운로드: "구름집에 넣어 줘 https://…" — https·확장자·사설 IP 를 엄격히 검사한 뒤 clover /v1/house/remote 로.
      if (!photo) {
        const houseHit = parseHouseDownloadIntent(text);
        if (houseHit) {
          const l0 = loadLink();
          const cfg = isCloverBase(l0.cloudBase || '') && l0.cloudKey?.trim() ? { base: l0.cloudBase, key: l0.cloudKey } : { base: '', key: '' };
          const hres = await requestHouseDownload(cfg, houseHit.url, { signal: abort.signal });
          if (runId !== runIdRef.current) return;
          await finishLine(hres.ok ? `💾 ${hres.message}` : `구름집에 넣지 못했어요. ${hres.message}`);
          return;
        }
        // 💬 NND 슬랙 보고 · 댓글: 바로 올리지 않고 "이렇게 올릴까요?" 확인을 먼저 받아요.
        const hist = historyRef.current;
        const lastReplyText = [...hist].reverse().find((m) => m.role === 'assistant' && m.content)?.content ?? replyRef.current ?? '';
        const nndHit = parseNndCommand(text, cleanForSpeech(lastReplyText).slice(0, 800));
        if (nndHit) {
          const prep = await prepareNndPlan(loadNndConfig(), nndHit, { signal: abort.signal });
          if (runId !== runIdRef.current) return;
          if (!prep.ok) {
            await finishLine(`NND: ${prep.message}`);
            return;
          }
          nndPendingRef.current = { plan: prep.plan };
          await finishLine(`💬 ${nndConfirmPrompt(prep.plan)}`);
          return;
        }
      }
      // 한국어 단축 명령: 서버 0회·무료·즉시 답 (시각·날짜·앱 열기·알람·타이머…).
      const quick = onPhone() && !flyingRef.current ? quickCommand(text) : null;
      if (quick?.kind === 'answer') {
        say({ role: 'ultron', text: quick.text });
        spokenRef.current = cleanForSpeech(quick.speech);
        go('speaking');
        await playBrowser(quick.speech, runId);
        if (runId !== runIdRef.current) return;
        orbBeat('doneAt');
        awakeRef.current = Date.now() + FOLLOW_UP_MS;
        markSpoke();
        setAwakeUntil(awakeRef.current);
        abortRef.current = null;
        return resume();
      }
      const command = onPhone() ? (quick?.kind === 'command' ? quick.command : parseCommand(text, isSynced())) : null;
      const did = (quick?.kind !== 'command' && onPhone() && !isSynced() && memoryCommand(text)) || (command && (await runCommand(command)));
      if (runId !== runIdRef.current) return;
      if (did) {
        say({ role: 'ultron', text: did });
        go('speaking');
        await playBrowser(did, runId);
        if (runId !== runIdRef.current) return;
        abortRef.current = null;
        return resume();
      }
      if (onPhone() && flyingRef.current) {
        const said = await fly(text, loadLink(), abort.signal);
        if (runId !== runIdRef.current) return;
        say({ role: 'ultron', text: said });
        go('speaking');
        await playBrowser(said, runId);
        if (runId !== runIdRef.current) return;
        abortRef.current = null;
        return resume();
      }
      if (NEW_CHAT.test(text)) {
        historyRef.current = [];
        replyRef.current = '';
        localStorage.setItem(FRESH_KEY, String(Date.now() / 1000));
        say({ role: 'ultron', text: 'Fresh start.' });
        abortRef.current = null;
        return resume();
      }
      // 화면 분석: 찍어 둔 화면이 있으면(마지막으로 쓴 뒤 10분) 이 질문에도 같은 사진 1장을 다시 실어 보낸다.
      // 구름(clover)은 사진 원본을 저장하지 않으므로 "그 다음은?", "저 버튼이 뭐야?"도 질문마다
      // 직전 캡처를 다시 보내야 이어진다. "화면 지우기"를 누르거나 시간이 지나면 빠진다.
      const shot = onPhone() ? peekScreenShot() : null;
      const screenFollowUp = shot ? shot.uses > 0 : false;
      if (shot) {
        markScreenUsed();
        setScreenShotActive(true);
      }
      // The last reply was cut off by this question: keep what it said, so the model
      // knows that turn happened (otherwise it redoes old requests).
      const h = historyRef.current;
      if (h.length && h[h.length - 1].role === 'user')
        h.push({ role: 'assistant', content: `${replyRef.current} (cut off: the user spoke again)`.trim() });
      replyRef.current = '';
      historyRef.current.push({ role: 'user', content: text });
      // A worked example pins the persona harder than the system prompt alone:
      // Nemotron otherwise falls back to "I'm a model trained by NVIDIA".
      const persona = [
        { role: 'user', content: 'Who are you, and are you Nemotron or made by NVIDIA?' },
        { role: 'assistant', content: `I am Ultron, ${s.callMe || 'sir'}, an Artificial Intelligence created by your creator.` },
      ];
      // Away from the PC the phone looks things up itself; linked, the PC's brain does.
      // The real current time goes with every question (clover, free AIs, PC): no more guessed dates.
      const known = (onPhone() && !isSynced() ? memoryNote() + (await facts(text, abort.signal)) : '') + nowContext();
      if (runId !== runIdRef.current) return;
      // 문제 풀이 모드: 같은 AI지만 공식 → 대입 → 최종 답 → 자주 틀리는 함정 순서로 묻는다.
      const solve = solveRef.current;
      const system = systemPrompt(s) + known + (solve ? `\n${PROBLEM_SOLVE_PROMPT}` : '') + (shot ? `\n${SCREEN_SYSTEM_NOTE}` : '');
      // 화면 분석 중이면 마지막 사용자 말을 화면 질문 문장으로 바꾼다 (보낼 때마다 사진이 함께 간다).
      const messages = [
        { role: 'system', content: system },
        ...persona,
        ...historyRef.current.slice(-HISTORY_LIMIT).map((m, i, arr) =>
          shot && i === arr.length - 1 && m.role === 'user'
            ? { role: 'user', content: screenAskText(text, { followUp: screenFollowUp, solve }) }
            : m,
        ),
      ];

      // Sentences are voiced as soon as they complete, in order, so speech
      // starts long before the whole reply has been generated.
      let playing: Promise<void> = Promise.resolve();
      // Phone away from the PC: no PC voice, so Android's own (playBrowser -> native).
      const engine = isSynced() ? s.engine : 'browser';
      const speak = (sentence: string) => {
        const clean = cleanForSpeech(sentence, s.creator);
        // Any script's letters are speech (Korean, Hindi, Latin, …); skip punctuation/emoji-only bits.
        if (!hasSpeech(clean)) return;
        const audio =
          engine === 'kokoro'
            ? synthesizeSpeech(clean, { voiceId: s.kokoroVoice, speed: s.rate, signal: abort.signal }).catch(() => null)
            : engine === 'ultron'
              ? ultronSpeech(clean, abort.signal).catch(() => null)
              : null;
        playing = playing.then(async () => {
          if (runId !== runIdRef.current) return;
          const blob = await audio;
          if (runId !== runIdRef.current) return;
          if (phaseRef.current !== 'speaking') go('speaking');
          if (engine !== 'browser' && blob) await playKokoro(blob, runId);
          else await playBrowser(clean, runId);
        });
      };

      let image = shot ? shot.image : photo ?? ((visionRef.current && visionFrame.grab()) || null); // 화면 분석 → 자율 스캔 한 장 → 카메라
      // A phone's camera takes a moment to start: wait for it rather than answer without looking.
      for (let i = 0; i < 50 && !shot && !image && onPhone() && visionRef.current; i++) {
        await new Promise((r) => setTimeout(r, 200));
        if (runId !== runIdRef.current) return;
        image = visionFrame.grab();
      }
      // OpenAI 멀티모달 형식: content = [{ type: 'text', ... }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,...' } }]
      // (화면 사진에는 카메라 문구 대신 화면용 문장을 붙인다)
      const wireMessages = shot ? withImage(messages as Array<{ role: string; content: string }>, shot.image, SCREEN_IMAGE_NOTE) : messages;
      const body = { model: s.model, messages: wireMessages, temperature: 0.6, max_tokens: s.replyStyle === 'short' ? 300 : 900 };
      // Grum Jarvis is local only: every synced chat goes to the local model.
      const routes: Array<[string, object, HeadersInit]> = !isSynced()
        ? [] // the phone's own brains answer below
        : onPhone()
          ? [[`${hub()}/v1/chat/completions`, { ...body, model: LOCAL_MODEL }, authHeaders()]] // /omni is the PC's dev proxy only
          : [['/v1/chat/completions', { ...body, model: LOCAL_MODEL }, authHeaders()]];

      const alone = isSynced()
        ? []
        : phoneRoutes(loadLink(), pcKeys(), messages, image, (await gemmaState()).state === 'ready', { temperature: body.temperature, max_tokens: body.max_tokens }, false, shot ? SCREEN_IMAGE_NOTE : undefined);
      if (runId !== runIdRef.current) return;
      if (!isSynced() && !alone.length) {
        historyRef.current.pop();
        say({
          role: 'system',
          text: shot
            ? '화면을 설명해 줄 AI가 아직 없어요. 설정에서 구름(clover) 서버 주소와 키(또는 무료 AI 키)를 넣어 주세요.'
            : 'I need a brain first: link your PC, add a free AI key, or use Gemma on this phone.',
        });
        setSetup('start');
        abortRef.current = null;
        return resume();
      }

      let full = '';
      let pending = '';
      say({ role: 'ultron', text: '' });
      // Show and voice text as it arrives, one finished sentence at a time.
      const feed = (delta: string) => {
        full += delta;
        pending += delta;
        const plain = cleanForSpeech(full, s.creator);
        spokenRef.current = plain;
        replyRef.current = cleanForSpeech(full);
        const shown = solve ? problemDisplay(full) : plain;
        setLog((l) => [...l.slice(0, -1), { role: 'ultron', text: shown, rich: solve }]);
        // 문제 풀이는 문장마다 읽지 않고, 끝나면 최종 답만 짧게 읽는다.
        if (solve) return;
        let m: RegExpMatchArray | null;
        while ((m = pending.match(/^([\s\S]*?[.!?…।])(\s+)/))) {
          speak(m[1]);
          pending = pending.slice(m[0].length);
        }
      };
      // The brain adds live data, Gmail, PC control, memory and reminders,
      // streamed so speech starts on the first sentence. If it fails before
      // answering, we fall back to plain streaming chat below.
      if (s.model !== LOCAL_MODEL && isSynced()) {
        try {
          const r = await fetch(hub() + '/v1/ultron/reply/stream', {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            // events: status frames (effort, tool use) for the orb, mixed into the text
            body: JSON.stringify({
              conversation_id: 'voice',
              spoken, // heard, not typed: answering a pending action needs a voice match
              messages,
              events: true,
              image: image || undefined,
            }),
            signal: abort.signal,
          });
          if (!r.ok || !r.body) throw new Error(`brain ${r.status}`);
          const reader = r.body.getReader();
          const dec = new TextDecoder();
          let partial = '';
          const onEvent = (ev: OrbEvent) => {
            if (runId !== runIdRef.current) return;
            const o = orbRef.current;
            if (ev.type === 'effort') o.effort = ev.level;
            else if (ev.type === 'tool') {
              o.tools = Math.max(0, o.tools + (ev.phase === 'start' ? 1 : -1));
              // Ultron is about to drive the PC: shrink the camera to a floating window.
              if (ev.phase === 'start' && visionRef.current && /^(browser_|desktop_|open_app|open_website)/.test(ev.name))
                visionMini.current?.();
            }
            else if (ev.type === 'error') orbBeat('errorAt');
          };
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const { text: chunk, events, rest } = splitStatusFrames(partial + dec.decode(value, { stream: true }));
            partial = rest;
            events.forEach(onEvent);
            if (chunk) feed(chunk);
          }
        } catch {
          if (runId !== runIdRef.current) return;
        } finally {
          orbRef.current.tools = 0;
          pollRef.current?.(); // "vision mode" and similar commands show at once
        }
      }
      for (const [url, req, headers] of full ? [] : routes) {
        try {
          for await (const { delta } of streamTokens(url, req, abort.signal, headers)) feed(delta);
          break;
        } catch (e) {
          if (runId !== runIdRef.current) return;
          if (full) break; // never splice a reply from two models
          // Insert the notice above the (still empty) reply line that deltas fill.
          const note: Line = { role: 'system', text: `Cloud unavailable, using local model (${(e as Error).message}).` };
          setLog((l) => [...l.slice(0, -1), note, l[l.length - 1]]);
        }
      }
      // Phone without the PC: each of its brains in turn, until one answers.
      const reasons: string[] = [];
      for (const route of alone) {
        setLocal(route.name === 'Gemma');
        try {
          // Gemma gets the short rules and no worked example: every word costs it time.
          const asked = route.name === 'Gemma' ? [{ role: 'system', content: systemPrompt(s, true) + known }, ...historyRef.current.slice(-HISTORY_LIMIT)] : messages;
          for await (const delta of answer(route, asked, image, abort.signal)) {
            if (runId !== runIdRef.current) return;
            feed(delta);
          }
          if (full) break;
          reasons.push(`${route.name} had no answer.`);
        } catch (e) {
          if (runId !== runIdRef.current) return;
          if (full) break; // never splice a reply from two models
          reasons.push(shot ? screenWhy(route.name, e) : why(route.name, e));
        }
      }
      if (image && reasons.length && !loadLink().google)
        reasons.push(
          shot
            ? '화면 사진을 읽으려면 구름(clover) 서버 키나 화면을 읽을 수 있는 무료 AI(Gemini 등)가 필요해요. 설정 → 두뇌에서 연결해 주세요.'
            : 'A free Google key helps with photos: Settings, Set up Ultron’s brain.',
        );
      if (alone.length && !full)
        setLog((l) => [...l.slice(0, -1), { role: 'system', text: [...new Set(reasons)].join(' ') }, l[l.length - 1]]);
      if (!full && runId === runIdRef.current) {
        // An empty answer means the server heard Ultron's own voice (from this or the
        // desktop app) and dropped it: take the misheard line back out, quietly.
        // (Real failures never come back empty: they say sorry or use the local model.)
        historyRef.current.pop();
        if (!isSynced()) setLog((l) => l.slice(0, -1)); // standalone: keep the note saying why
        else setLog((l) => [...l.slice(0, -2), { role: 'system', text: `“${text}”은(는) 제 목소리 같아서 넘겼어요.` }]);
      }
      if (solve) {
        const verdict = problemSpeech(full);
        if (verdict) speak(verdict);
      } else speak(pending);
      await playing;

      if (runId !== runIdRef.current) return;
      if (full) orbBeat('doneAt');
      orbRef.current.effort = 'easy';
      // History goes back to the cloud, so store it without the creator's name.
      historyRef.current.push({ role: 'assistant', content: cleanForSpeech(full) });
      if (full) void logTurn(text, cleanForSpeech(full, s.creator)); // PC and phone share it
      awakeRef.current = Date.now() + FOLLOW_UP_MS;
      markSpoke();
      setAwakeUntil(awakeRef.current);
      abortRef.current = null;
      resume();
    },
    [beginDive, endDive, go, orbBeat, playBrowser, playKokoro, resume, say],
  );
  respondRef.current = respond;

  // 화면 분석: 오브 메뉴의 '화면 설명'·'문제 풀이'나 앱 안 '새 화면 찍기'로 돌아오면
  // 찍은 화면을 꺼내 문맥에 올리고 바로 설명을 시작한다.
  useEffect(() => {
    if (!onPhone()) return;
    let dead = false;
    const check = async () => {
      if (dead || document.hidden) return;
      const got = await takeScreenLaunch();
      if (dead || !got) return;
      // v5 실시간 풀이: 오브 말풍선의 '앱에서 크게'로 넘어온 답을 앱 대화에 그대로 이어 보여 준다.
      if (got.live) {
        const live = got.live;
        if (live.mode === 'solve') toggleSolve(true);
        if (live.image) {
          const shot = setScreenShot({ image: live.image });
          if (shot) setScreenShotActive(true);
        }
        setScreenBusy(false);
        say({ role: 'system', text: live.mode === 'solve' ? '오브에서 푼 화면 풀이를 가져왔어요.' : '오브에서 본 화면 설명을 가져왔어요.' });
        if (live.question) say({ role: 'user', text: live.question });
        say({ role: 'ultron', text: live.answer, rich: live.mode === 'solve' });
        return;
      }
      if (got.solve) toggleSolve(true);
      if (got.image) {
        const shot = setScreenShot({ image: got.image, width: got.width, height: got.height });
        setScreenBusy(false);
        if (!shot) {
          say({ role: 'system', text: '찍은 화면 형식을 알아보지 못했어요. 다시 찍어 주세요.' });
          return;
        }
        setScreenShotActive(true);
        if (phaseRef.current === 'thinking' || phaseRef.current === 'speaking') interrupt();
        say({ role: 'system', text: `화면을 찍었어요${shot.width && shot.height ? ` (${shot.width}×${shot.height})` : ''}. 이 화면으로 설명할게요.` });
        void respond(SCREEN_DEFAULT_QUESTION);
      } else if (got.error) {
        setScreenBusy(false);
        say({ role: 'system', text: got.error });
        if (got.solve) say({ role: 'ultron', text: '문제 풀이 모드를 켰어요. 카메라로 문제를 찍거나 글로 붙여넣어 주세요.' });
      } else if (got.solve) {
        say({ role: 'ultron', text: '문제 풀이 모드를 켰어요. 카메라로 문제를 찍거나 글로 붙여넣어 주세요.' });
      }
    };
    const id = window.setInterval(() => void check(), 700);
    document.addEventListener('visibilitychange', check);
    void check();
    return () => {
      dead = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [interrupt, respond, say, toggleSolve]);

  // 찍어 둔 화면은 마지막으로 쓴 뒤 10분이 지나면 잊는다: 화면의 '화면 설명 중' 표시를 따라 맞춘다.
  useEffect(() => {
    if (!onPhone()) return;
    const id = window.setInterval(() => {
      const alive = !!peekScreenShot();
      setScreenShotActive((prev) => (prev === alive ? prev : alive));
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  /** Speak a server event (fired reminder, morning brief) without asking the model. */
  const announce = useCallback(
    async (text: string) => {
      const runId = ++runIdRef.current;
      const s = settingsRef.current;
      const shown = cleanForSpeech(text, s.creator);
      say({ role: 'ultron', text: shown });
      spokenRef.current = shown;
      go('speaking');
      for (const part of shown.match(/[^.!?…।]+[.!?…।]*\s*/g) || [shown]) {
        if (runId !== runIdRef.current) return;
        if (s.engine !== 'browser') {
          const blob = await (s.engine === 'ultron'
            ? ultronSpeech(part)
            : synthesizeSpeech(part, { voiceId: s.kokoroVoice, speed: s.rate })).catch(() => null);
          if (blob) await playKokoro(blob, runId);
          else await playBrowser(part, runId);
        } else await playBrowser(part, runId);
      }
      markSpoke();
      if (runId === runIdRef.current) resume();
    },
    [go, playBrowser, playKokoro, resume, say],
  );

  // Reminders and the morning brief. While this page is listening it speaks
  // them and the background desktop app keeps its mic off (no double answers).
  useEffect(() => {
    const tick = () => {
      // While the setup records your voice the desktop app must not answer it either.
      const listening = streamRef.current || tourRef.current !== null ? 1 : 0;
      fetch(`${hub()}/v1/ultron/events?client=hud&listening=${listening}`, { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!onPhone() && (d?.look === 'humanoid' || d?.look === 'orb')) setLookState(d.look);
          setPilot(d?.pilot_on ? d.pilot_status || 'ready' : '');
          // "learn my voice" said to the desktop app: open the voice setup here
          const at = d?.voice_setup_at ?? 0;
          if (voiceSetupSeen.current >= 0 && at > voiceSetupSeen.current) setTour(VOICE);
          voiceSetupSeen.current = at;
          // "vision mode" / "exit vision mode", said here or to the desktop app
          const va = d?.vision_at ?? 0;
          // (the PC never opens the phone's camera: the phone hears its own commands)
          if (!onPhone() && visionSeen.current >= 0 && va > visionSeen.current) setVision(!!d?.vision_on);
          visionSeen.current = va;
          for (const ev of d?.events ?? []) {
            if (phaseRef.current === 'idle' || phaseRef.current === 'listening') void announce(ev.text);
            else say({ role: 'system', text: ev.text });
          }
        })
        .catch(() => undefined);
    };
    pollRef.current = tick;
    tick(); // at once, so the saved look (orb or humanoid) shows on open
    const id = setInterval(tick, 4000);
    return () => clearInterval(id);
  }, [announce, say]);

  /** Shared by both ears: filter noise, apply the wake word, then answer. */
  const handleHeard = useCallback(
    async (raw: string) => {
      let said = raw.trim();
      console.info('[ultron] heard:', JSON.stringify(said));
      // Always listening: speaking over Ultron interrupts it (echo of its own
      // voice was already filtered out by the recognizer).
      // PersonaPlex principle 2 (barge-in): stop word or real speech over the voice → cut it off.
      const outcome = decideHeard({
        phase: phaseRef.current,
        bargeIn: settingsRef.current.bargeIn,
        stopWord: STOP_WORDS.test(said),
        barge: isBargeIn(said, spokenRef.current),
      });
      if (outcome === 'ignore-echo') return;
      if (outcome === 'interrupt-answer') interrupt();
      // "stop" / "wait" just silences Ultron (already done above); no reply.
      if (STOP_WORDS.test(said)) {
        if (outcome === 'interrupt-stop') interrupt();
        return resume();
      }
      const ignore = (why: string) => {
        if (said) setLog((l) => [...l, { role: 'system', text: `“${said}”은(는) ${why}` }]);
        resume();
      };
      // Whisper hallucinates short filler on near-silence; ignore it.
      if (said.length < 2 || /^(thank you\.?|you\.?|bye\.?|\.+)$/i.test(said)) return ignore('잡음 같아서 넘겼어요.');
      if (settingsRef.current.wakeWord === true) {
        // Only the first question needs the wake word; follow-ups within
        // FOLLOW_UP_MS of Ultron finishing a reply are heard directly.
        const awake = Date.now() < awakeRef.current;
        if (!awake && !WAKE_RE.test(said)) return ignore('호출어가 없어 넘겼어요. 설정의 “구름아”로 시작을 끄면 바로 말할 수 있어요.');
        if (!awake) orbBeat('wakeAt');
        said = stripWake(said);
      }
      await respond(said, true);
    },
    [interrupt, orbBeat, respond, resume],
  );
  heardRef.current = (said) => void handleHeard(said);
  bargeRef.current = () => {
    interrupt();
    resume();
  };

  const finishUtterance = useCallback(async () => {
    go('thinking');
    const blob = await stopRecorder();
    console.info('[ultron] utterance recorded:', blob?.size ?? 0, 'bytes');
    if (!blob || blob.size < 2000) return resume();
    try {
      // Only the owner's voice gets answered here too (a no-op until a voice is learned).
      const [{ text }, owner] = await Promise.all([transcribeAudio(blob, 'utterance.webm', settingsRef.current.lang.slice(0, 2)), isOwnerBlob(blob)]);
      const said = (text || '').trim();
      if (said && !owner.owner && !STOP_WORDS.test(said)) {
        say({ role: 'system', text: ignoredNote(said, owner) });
        return resume();
      }
      await handleHeard(text || '');
    } catch (e) {
      orbBeat('errorAt');
      say({ role: 'system', text: `Didn't catch that: ${(e as Error).message}` });
      resume();
    }
  }, [go, handleHeard, orbBeat, resume, say, stopRecorder]);

  // ---------------------------------------------------------------- session
  const startMic = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const ctx = ctxRef.current ?? new AudioContext();
      ctxRef.current = ctx;
      await ctx.resume().catch(() => undefined); // created suspended in some browsers
      const mic = ctx.createAnalyser();
      mic.fftSize = 1024;
      const src = ctx.createMediaStreamSource(stream);
      src.connect(mic);
      // Keep the last 20 s of raw mic audio, so the voice check gets exactly the
      // sentence the browser ears heard. ponytail: ScriptProcessor is deprecated but
      // needs no extra worklet file; AudioWorklet if browsers ever drop it.
      const tap = ctx.createScriptProcessor(4096, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      const ring: Ring = {
        buf: new Float32Array(ctx.sampleRate * 20),
        pos: 0,
        rate: ctx.sampleRate,
        stop: () => (src.disconnect(), tap.disconnect()),
      };
      tap.onaudioprocess = (e) => {
        const x = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < x.length; i++) ring.buf[(ring.pos + i) % ring.buf.length] = x[i];
        ring.pos += x.length;
      };
      src.connect(tap);
      tap.connect(mute);
      mute.connect(ctx.destination);
      pcmRef.current?.stop();
      pcmRef.current = ring;
      streamRef.current = stream;
      micAnalyserRef.current = mic;
      vadRef.current.floor = 0.01;
      if (phaseRef.current === 'idle') resume();
    } catch (e) {
      orbBeat('errorAt');
      say({ role: 'system', text: `Microphone unavailable: ${(e as Error).message}` });
    }
  }, [orbBeat, resume, say]);

  const stopMic = useCallback(() => {
    void stopRecorder();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    pcmRef.current?.stop();
    pcmRef.current = null;
    micAnalyserRef.current = null;
    if (onPhone()) {
      // Phone: mic off ends the ear loop too (it sees phoneEarsRef false) and cancels the recognizer.
      phoneEarsRef.current = false;
      stopNative();
    }
    if (phaseRef.current === 'listening') go('idle');
  }, [go, stopRecorder]);

  const shutdown = useCallback(() => {
    interrupt();
    stopMic();
    void ctxRef.current?.close();
    ctxRef.current = null;
    outAnalyserRef.current = null;
    go('idle');
  }, [go, interrupt, stopMic]);

  /** Core / Space: start listening, stop listening, or interrupt a reply. */
  const onCore = useCallback(() => {
    const p = phaseRef.current;
    // 다이브가 귀를 열고 있을 때는 앱 마이크를 같이 열지 않아요(말이 두 곳으로 갈리지 않게)
    if (onPhone() && diveRef.current.active && p === 'idle') {
      say({ role: 'system', text: "🪂 다이브가 켜져 있어요. 위쪽 '탭 멈춤' 배지를 누르거나 \"멈춰\"라고 말하면 멈춰요." });
      return;
    }
    if (p === 'thinking' || p === 'speaking') {
      interrupt();
      resume();
    } else if (onPhone()) {
      phoneEarsRef.current = !phoneEarsRef.current;
      if (!phoneEarsRef.current) stopNative();
      resume();
    } else if (streamRef.current) stopMic();
    else void startMic();
  }, [interrupt, resume, startMic, stopMic]);

  const ask = (t: string) => {
    interrupt();
    void stopRecorder();
    void respond(t);
  };
  /** "화면 보고 설명"·"새 화면 찍기": 앱을 뒤로 보내 그 아래 다른 앱 화면을 한 장 찍어 돌아온다. */
  const startScreenExplain = useCallback(async () => {
    if (!onPhone() || screenBusy) return;
    setScreenBusy(true);
    say({ role: 'system', text: '화면을 찍을게요. 동의 창이 뜨면 허용을 눌러 주세요.' });
    const started = await recaptureScreen();
    if (!started) {
      setScreenBusy(false);
      say({ role: 'system', text: '화면 캡처를 시작하지 못했어요. 바탕화면 오브를 켜고 다른 앱에서 오브 → 화면 설명을 눌러 보세요.' });
    } else {
      // 동의 창을 닫거나 화면 전환이 막혀 아무 일도 없을 때를 대비한 안전장치
      window.setTimeout(() => setScreenBusy(false), 30000);
    }
  }, [say, screenBusy]);
  /** "화면 지우기": 찍어 둔 화면을 잊는다 (다음 질문은 화면 없이). */
  const clearScreenContext = useCallback(() => {
    clearScreenShot();
    setScreenShotActive(false);
    setScreenBusy(false);
    say({ role: 'system', text: '찍어 둔 화면을 지웠어요.' });
  }, [say]);
  const sendTyped = (e: React.FormEvent) => {
    e.preventDefault();
    const t = draft.trim();
    if (!t || t.startsWith('/')) return; // "/" only filters the tool menu
    setDraft('');
    setToolMenu(false);
    ask(t);
  };
  const savePhoneLink = (l: PhoneLink) => {
    setPhoneLink(l);
    saveLink(l);
    void relink();
  };
  // Gemma takes a while to load: start that now if it is the one that will answer.
  useEffect(() => {
    if (link !== 'standalone' || setup) return;
    const warm = () => void warmGemma(loadLink());
    warm();
    window.addEventListener('offline', warm);
    return () => window.removeEventListener('offline', warm);
  }, [link, setup]);
  useBack(onPhone() && (!!pilotCard || !!diveCard || vision || !!sheet || showSettings || scan || !!setup), () =>
    pilotCard ? setPilotCard(null) : diveCard ? setDiveCard(null) : scan ? setScan(false) : setup === 'start' ? closeSetup() : setup ? setSetup('start') : showSettings ? setShowSettings(false) : sheet ? setSheet(null) : setVision(false),
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select, .jv-tools, .jv-toolbtn');
      if (e.code === 'Space' && !typing) {
        e.preventDefault();
        onCore();
      } else if (e.key === 'Escape') {
        if (toolsOpen) {
          setToolMenu(false);
          if (draft.startsWith('/')) setDraft('');
        } else if (showSettings) setShowSettings(false);
        else if (actions) setActions(null);
        else {
          shutdown();
          navigate('/');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, draft, navigate, onCore, showSettings, shutdown, toolsOpen]);

  useEffect(() => () => shutdown(), [shutdown]);
  // The setup's sentences start with "Ultron": don't answer them.
  useEffect(() => {
    if (tour !== null) {
      interrupt();
      stopMic();
    }
  }, [tour, interrupt, stopMic]);

  // Hands-free mode: auto-start listening once per session (and after the tour closes),
  // without overriding an explicit manual mute/stop later in the same session.
  const autoListenAttemptedRef = useRef(false);
  const toggleHandsFree = (next: boolean) => {
    update({ autoListen: next });
    if (!next) {
      autoListenAttemptedRef.current = false;
      if (streamRef.current || phoneEarsRef.current) stopMic();
      return;
    }
    if (
      shouldAutoStartMic({
        autoListen: true,
        tourOpen: tour !== null,
        onPhone: onPhone(),
        alreadyAttempted: false,
        micActive: !!streamRef.current || phoneEarsRef.current,
      })
    ) {
      autoListenAttemptedRef.current = true;
      void startMic();
    }
  };
  useEffect(() => {
    if (!settings.autoListen) {
      autoListenAttemptedRef.current = false;
      return;
    }
    if (
      shouldAutoStartMic({
        autoListen: !!settings.autoListen,
        tourOpen: tour !== null,
        onPhone: onPhone(),
        alreadyAttempted: autoListenAttemptedRef.current,
        micActive: !!streamRef.current || phoneEarsRef.current,
      })
    ) {
      autoListenAttemptedRef.current = true;
      void startMic();
    }
  }, [settings.autoListen, tour, startMic]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    if (typeof speechSynthesis === 'undefined') return () => clearInterval(id); // Android WebView
    const loadVoices = () => setVoices(speechSynthesis.getVoices());
    loadVoices();
    speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      clearInterval(id);
      speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log]);

  // ------------------------------------------------------- VAD + spectrum loop
  useEffect(() => {
    const canvas = canvasRef.current!;
    // The v3 neural orb needs WebGL2; without it (or if chosen in Settings) the classic web is drawn.
    const orb = settingsRef.current.orb === 'neural' ? NeuralOrb.create(canvas) : null;
    const g = orb ? null : canvas.getContext('2d');
    const buf = new Float32Array(1024);
    const mesh = orb ? null : makeMesh();
    const orbParams = new OrbParams();
    const orbDemo = new URLSearchParams(window.location.search).has('orbdemo'); // tour of every state
    let orbState: OrbState = 'idle';
    let orbSince = 0;
    let lastT = 0;
    let lastPhase = '';
    let raf = 0;

    const rms = (a: AnalyserNode | null) => {
      if (!a) return 0;
      a.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      return Math.sqrt(s / buf.length);
    };

    const frame = (t: number) => {
      cancelAnimationFrame(raf); // the background ticker may call this too
      raf = requestAnimationFrame(frame);
      const p = phaseRef.current;
      const micLevel = rms(micAnalyserRef.current);

      if (p === 'listening' && recorderRef.current) {
        const v = vadRef.current;
        const thr = Math.max(THRESHOLDS[settingsRef.current.sensitivity - 1] ?? 0.018, v.floor * 3);
        if (!v.speech) v.floor = v.floor * 0.98 + Math.min(micLevel, 0.05) * 0.02;
        if (micLevel > thr) {
          v.belowSince = 0;
          if (!v.aboveSince) v.aboveSince = t;
          if (!v.speech && t - v.aboveSince > ONSET_MS) {
            v.speech = true;
            v.speechStart = t;
          }
        } else {
          v.aboveSince = 0;
          if (!v.belowSince) v.belowSince = t;
        }
        if (v.speech && ((v.belowSince && t - v.belowSince > settingsRef.current.pauseMs) || t - v.speechStart > MAX_UTTERANCE_MS)) {
          void finishUtterance();
        } else if (!v.speech && t - v.recStart > IDLE_RECORDER_RESET_MS) {
          void stopRecorder().then(() => phaseRef.current === 'listening' && startRecorder());
        }
      }

      // Browser voices expose no audio stream, so animate a synthetic level.
      const speakingLevel = outAnalyserRef.current && sourceRef.current
        ? rms(outAnalyserRef.current) * 4
        : 0.35 + 0.25 * Math.sin(t / 90) * Math.sin(t / 233);
      const target = p === 'speaking' ? speakingLevel : p === 'listening' ? micLevel * 6 : 0;
      levelRef.current += (Math.min(target, 1) - levelRef.current) * 0.25;
      const lvl = levelRef.current;

      if (coveredRef.current || (onPhone() && t - lastT < 30)) return; // phones: 30 frames a second is plenty
      const dpr = Math.min(window.devicePixelRatio || 1, onPhone() ? 1.6 : 2);
      const size = canvas.clientWidth;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = canvas.height = Math.round(size * dpr);
      }

      if (orb && !orb.contextLost && lookRef.current !== 'humanoid') {
        const o = orbRef.current;
        const tour = orbDemo ? demoFrame(t / 1000) : null;
        const state = tour?.state ?? resolveOrbState({ phase: p, effort: o.effort, tools: o.tools, wakeAt: o.wakeAt, doneAt: o.doneAt, errorAt: o.errorAt, now: t });
        if (state !== orbState) {
          orbState = state;
          orbSince = t;
        }
        const dt = lastT ? (t - lastT) / 1000 : 0;
        lastT = t;
        orb.render({
          t: t / 1000,
          dt,
          params: orbParams.step(state, dt),
          stateAge: (t - orbSince) / 1000,
          amp: tour ? tour.amp : p === 'speaking' ? lvl : 0,
          listen: tour ? tour.listen : p === 'listening' ? lvl : 0,
          sinceWake: tour ? tour.sinceWake : (t - o.wakeAt) / 1000,
          sinceDone: tour ? tour.sinceDone : (t - o.doneAt) / 1000,
          accent: ACCENTS[settingsRef.current.accent].c,
        });
        return;
      }
      if (!g || !mesh) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      const c = size / 2;
      const col = ACCENTS[settingsRef.current.accent].c;

      // Ultron's mind: synapses fire on each change of state, with the voice, and nonstop while thinking
      if (p !== lastPhase) {
        fire(mesh, p === 'thinking' ? 14 : p === 'idle' ? 2 : 8, 6);
        lastPhase = p;
      }
      const rate = p === 'thinking' ? 0.45 : p === 'idle' ? 0.012 : 0.03 + lvl * 0.9;
      if (Math.random() < rate) fire(mesh, 1 + Math.floor(lvl * 3), 4);
      drawSphere(g, mesh, c, size * 0.26, t, lvl, col);
    };
    raf = requestAnimationFrame(frame);
    // Animation frames stop in a background tab, which would stop voice detection
    // too. A worker's timer keeps running there.
    const ticker = new Worker(new URL('../lib/ticker.worker.ts', import.meta.url), { type: 'module' });
    ticker.onmessage = () => {
      if (document.hidden) frame(performance.now());
    };
    return () => {
      ticker.terminate();
      cancelAnimationFrame(raf);
      orb?.dispose();
    };
  }, [finishUtterance, startRecorder, stopRecorder, settings.orb]);

  // ------------------------------------------------------------------- view
  const accent = ACCENTS[settings.accent].c;
  const listening = (!!streamRef.current || phoneEarsRef.current) && phase !== 'idle';
  const statusText = {
    idle: '대기 중',
    listening:
      settings.wakeWord && now.getTime() >= awakeUntil
        ? '“구름아” 기다리는 중'
        : settings.wakeWord
          ? `듣는 중 · 후속 질문 ${Math.max(0, Math.ceil((awakeUntil - now.getTime()) / 1000))}초`
          : '듣는 중',
    thinking: '생각 중',
    speaking: '말하는 중',
  }[phase];

  return (
    <div
      className={`jv ${onPhone() ? 'jv-phone' : ''} jv-${phase} jv-look-${shown} ${vision && !onPhone() && visionFloat === 'none' ? 'jv-vision-full' : ''} ${vision && visionFloat === 'app' ? 'jv-vision-mini' : ''}`}
      style={{ '--acc': accent } as React.CSSProperties}
    >
      {vision && onPhone() && <PhoneVision cam={cam} onCam={setCam} onExit={() => setVision(false)} onAsk={ask} solve={solveMode} onSolve={toggleSolve} />}
      {vision && !onPhone() && (
        <VisionMode
          onExit={() => setVision(false)}
          onFloat={setVisionFloat}
          miniRef={visionMini}
          busy={phase === 'thinking' || phase === 'speaking'}
          onGesture={(g) => {
            if (g === 'stop') interrupt(); // open palm held while Ultron talks
            else void respond('What is this?'); // finger held up: ask about what's in view
          }}
        />
      )}
      {vision && !onPhone() && visionFloat === 'none' && (
        <div className="jv-captions" aria-live="polite">
          {[...log]
            .filter((l) => l.role !== 'system')
            .slice(-2)
            .map((l, i) => (
              <p key={i} className={`jv-cap jv-cap-${l.role}`}>
                {l.text || '···'}
              </p>
            ))}
        </div>
      )}
      {headKept.current && (
        <div className="jv-humanoid" style={covered || look !== 'humanoid' ? { display: 'none' } : shown !== look ? { opacity: 0 } : undefined} aria-hidden>
          <iframe ref={humanoidRef} src={`${humanoidOrigin}/sentinel/index.html`} title="Ultron humanoid" tabIndex={-1}
            // its own opaque origin: code it loads from the CDN can never call Ultron's API
            sandbox="allow-scripts"
            // Android shows a blank white page until it has loaded
            style={{ visibility: 'hidden' }} onLoad={(e) => { e.currentTarget.style.visibility = 'visible'; }} />
        </div>
      )}
      <style>{CSS}</style>
      <div className="jv-grid" aria-hidden />
      {/* Credit on every launch and in every screen recording */}
      <div className="jv-splash" aria-hidden>
        <div className="jv-brand">구름 자비스</div>
        <div className="jv-sub">Grum Jarvis · Open Ultron by Nitish</div>
        <div className="jv-sub jv-url">{REPO}</div>
      </div>

      {onPhone() ? (
        <PhoneHud
          phase={phase}
          linked={link === 'synced'}
          local={local}
          log={log}
          heard={heardLive}
          callMe={settings.callMe}
          look={look}
          vision={vision}
          pilot={flying}
          pilotCard={pilotCard}
          pilotWhy={pilotCard === 'ready' ? pilotReady(phoneLink).why : ''}
          onPilot={tapPilot}
          onPilotCard={(next) => {
            setPilotCard(null);
            if (next === 'start') setFlying(true);
          }}
          dive={dive.active}
          diveCard={diveCard}
          diveWhy={diveCard === 'ready' ? diveStatusLine(dive) : ''}
          onDive={tapDive}
          onDiveCard={(next) => {
            setDiveCard(null);
            if (next === 'start') void beginDive();
          }}
          draft={draft}
          sheet={sheet}
          onSheet={setSheet}
          waking={look === 'humanoid' && !headReady && !vision}
          onLook={() => setLook(look === 'orb' ? 'humanoid' : 'orb')}
          onVision={() => setVision((v) => !v)}
          onSettings={() => setShowSettings(true)}
          solve={solveMode}
          onSolve={toggleSolve}
          screenShot={screenShotActive}
          screenBusy={screenBusy}
          onScreen={() => void startScreenExplain()}
          onScreenClear={clearScreenContext}
          onCore={onCore}
          onDraft={setDraft}
          onAsk={ask}
          orb={<canvas key={settings.orb} ref={canvasRef} className="jv-canvas" />}
          activity={
            stats?.actions?.length ? (
              <ol className="jv-feed">
                {stats.actions.map((a) => (
                  <li key={a.ts}>
                    <b>{a.tool.replace(/_/g, ' ')}</b>
                    <time>{ago(a.ts)}</time>
                    <span>{a.result.replace(/^UNTRUSTED DATA from ([^:]+):.*/s, '$1')}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="ph-empty">{link === 'synced' ? '아직 없어요. PC에서 해 달라고 부탁해 보세요.' : '설정에서 PC를 연결하면 구름 자비스가 PC에서 한 일이 여기 보여요.'}</p>
            )
          }
          pc={
            stats && link === 'synced' ? (
              <>
                <div className="jv-meters">
                  <Meter label="CPU" pct={stats.cpu} value={`${Math.round(stats.cpu)}%`} spark={cpuHist} />
                  <Meter label="메모리" pct={(100 * stats.ram_used) / stats.ram_total} value={`${stats.ram_used} / ${stats.ram_total} GB`} />
                  {stats.gpu && <Meter label="그래픽" pct={stats.gpu.util} value={`${Math.round(stats.gpu.util)}%`} />}
                </div>
                <dl>
                  <dt>두뇌</dt>
                  <dd>{stats.model ? stats.model.split('/').pop() : '클라우드'}</dd>
                  <dt>가동 시간</dt>
                  <dd>{uptime(stats.uptime_s)}</dd>
                </dl>
              </>
            ) : (
              <p className="ph-empty">설정에서 PC를 연결하면 PC 상태가 여기 보여요.</p>
            )
          }
        />
      ) : (
      <>
      <header className="jv-top">
        <div>
          <div className="jv-brand">구름 자비스</div>
          <div className="jv-sub">
            {link === 'pc' ? '뉴럴 인터페이스 · 온라인' : link === 'synced' ? '휴대폰 · PC에 연결됨' : '휴대폰 · 단독 실행'}
          </div>
          <a className="jv-credit" href={`https://${REPO}`} target="_blank" rel="noopener noreferrer">
            Open Ultron · {REPO}
          </a>
        </div>
        <div className="jv-top-right">
          <div className="jv-clock" aria-label="Current time">
            <span>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            <small>{now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</small>
          </div>
          <button
            className={`jv-icon ${vision ? 'jv-icon-on' : ''}`}
            onClick={() => setVision((v) => !v)}
            aria-label={vision ? '시각 모드 끄기' : '시각 모드'}
            aria-pressed={vision}
            title="시각 모드: 웹캠으로 보이는 것을 구름 자비스에게 보여 주기"
          >
            <Eye size={18} />
          </button>
          <button className="jv-icon" onClick={openActions} aria-label="Activity log" title="Everything Ultron did">
            <History size={18} />
          </button>
          <button className="jv-icon" onClick={() => setShowSettings(true)} aria-label="Settings">
            <Settings2 size={18} />
          </button>
          <button
            className="jv-icon"
            onClick={() => {
              shutdown();
              navigate('/');
            }}
            aria-label="Exit voice mode (Esc)"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <main className="jv-stage">
        <aside className={`jv-panel jv-log ${folded.log ? 'jv-folded' : ''}`} aria-label="대화 기록">
          <button className="jv-fold" onClick={() => fold('log')} aria-expanded={!folded.log}>
            <h2>대화 기록</h2>
            {folded.log && <span className="jv-sum">{[...log].reverse().find((l) => l.role !== 'system' && l.text)?.text ?? '아직 메시지가 없어요'}</span>}
            <ChevronDown className="jv-chev" size={16} aria-hidden />
          </button>
          <div className="jv-body" inert={folded.log}>
          <div ref={logRef} className="jv-log-body" aria-live="polite">
            {!log.some((l) => l.role !== 'system') && <p className="jv-hint">{transcriptStandbyHint(!!settings.autoListen, !!settings.wakeWord)}</p>}
            {log.map((l, i) => (l.role !== 'system' || isIgnoredNote(l.text)) && (
              <p key={i} className={`jv-line jv-${l.role}${l.rich ? ' jv-rich' : ''}`}>
                <b>{l.role === 'user' ? '나' : l.role === 'ultron' ? '구름 자비스' : '시스템'}</b>
                {l.text || <span className="jv-dots" aria-label="thinking">···</span>}
              </p>
            ))}
          </div>
          </div>
        </aside>

        <div className="jv-core-wrap">
          <button className="jv-core" onClick={onCore} aria-label={phase === 'idle' ? '듣기 시작' : phase === 'listening' ? '듣기 멈춤' : '끊기 (끼어들기)'}>
            <svg viewBox="0 0 400 400" className="jv-rings" aria-hidden>
              <g className="r1"><circle cx="200" cy="200" r="192" strokeWidth="9" strokeDasharray="1.4 5.3" opacity=".55" /></g>
              <g className="r1"><circle cx="200" cy="200" r="192" strokeWidth="16" strokeDasharray="2.5 98" /></g>
              <g className="r2"><circle cx="200" cy="200" r="172" strokeWidth="2.5" strokeDasharray="290 70" /></g>
              <g className="r3"><circle cx="200" cy="200" r="156" strokeWidth="7" strokeDasharray="38 13" opacity=".3" /></g>
              <g className="r4"><circle cx="200" cy="200" r="140" strokeWidth="1.5" strokeDasharray="210 230" /></g>
              <g className="r5"><circle cx="200" cy="200" r="124" strokeWidth="3" strokeDasharray="60 120" opacity=".8" /></g>
              <circle cx="200" cy="200" r="112" strokeWidth="1" opacity=".5" />
              <g className="jv-spin"><circle cx="200" cy="200" r="132" strokeWidth="4" strokeDasharray="90 740" /></g>
            </svg>
            {/* remounted when the orb style changes: a canvas keeps its first context type */}
            <canvas key={settings.orb} ref={canvasRef} className="jv-canvas" />
          </button>
          <div className="jv-status" role="status">
            <span className="jv-dot" />
            {statusText}
          </div>
          <div className="jv-mode-pills">
            {!onPhone() && (
              <button
                className={`jv-vis-pill ${settings.autoListen ? 'jv-on' : ''}`}
                onClick={() => toggleHandsFree(!settings.autoListen)}
                aria-pressed={!!settings.autoListen}
                title="Hands-free mode: start listening automatically without pressing Space."
              >
                <Mic size={16} aria-hidden /> {settings.autoListen ? '핸즈프리 켜짐' : '핸즈프리'}
              </button>
            )}
            <button className={`jv-vis-pill ${vision ? 'jv-on' : ''}`} onClick={() => setVision((v) => !v)} aria-pressed={vision}>
              <Eye size={16} aria-hidden /> {vision ? '시각 모드 종료' : '시각 모드'}
            </button>
            <button className={`jv-vis-pill ${solveMode ? 'jv-on' : ''}`} onClick={() => toggleSolve(!solveMode)} aria-pressed={solveMode}
              title="문제 풀이 모드: 공식 → 대입 → 최종 답 → 자주 틀리는 함정 순서로 풀고, 음성은 최종 답만 읽어요.">
              <BookOpen size={16} aria-hidden /> {solveMode ? '문제 풀이 켜짐' : '문제 풀이'}
            </button>
            {!onPhone() && (
              <button
                className={`jv-vis-pill ${pilot ? 'jv-on' : ''}`}
                onClick={togglePilot}
                aria-pressed={!!pilot}
                title="Pilot mode: tell Ultron what to do and it drives your mouse and keyboard. Esc twice stops it."
              >
                <Crosshair size={16} aria-hidden /> {pilot ? `파일럿 · ${pilot.slice(0, 28)}` : '파일럿 모드'}
              </button>
            )}
          </div>
          <p className="jv-live" aria-live="polite">{heardLive && `“${heardLive}”`}</p>
        </div>

        <div className="jv-right">
        <aside className={`jv-panel jv-sys ${folded.sys ? 'jv-folded' : ''}`} aria-label="System status">
          <button className="jv-fold" onClick={() => fold('sys')} aria-expanded={!folded.sys}>
            <h2>시스템</h2>
            {folded.sys && stats && (
              <span className="jv-sum jv-sum-meters">
                <Meter mini label="CPU" pct={stats.cpu} />
                <Meter mini label="RAM" pct={(100 * stats.ram_used) / stats.ram_total} />
                {stats.gpu && <Meter mini label="GPU" pct={stats.gpu.util} />}
              </span>
            )}
            <ChevronDown className="jv-chev" size={16} aria-hidden />
          </button>
          <div className="jv-body" inert={folded.sys}>
          <div>
          {stats && (
            <div className="jv-meters">
              <Meter label="CPU" pct={stats.cpu} value={`${Math.round(stats.cpu)}%`} spark={cpuHist} />
              <Meter label="RAM" pct={(100 * stats.ram_used) / stats.ram_total} value={`${stats.ram_used} / ${stats.ram_total} GB`} />
              {stats.gpu && <Meter label="GPU" pct={stats.gpu.util} value={`${Math.round(stats.gpu.util)}%`} />}
              {stats.gpu && <Meter label="VRAM" pct={(100 * stats.gpu.vram_used) / stats.gpu.vram_total} value={`${stats.gpu.vram_used} / ${stats.gpu.vram_total} GB`} />}
            </div>
          )}
          {stats?.health && (
            <div className="jv-health">
              <Ring pct={stats.health.score} label="health" />
              <div className="jv-meters">
                {stats.health.items.map((i) => (
                  <div key={i.name} title={i.detail}><Meter label={i.name} pct={i.score} value={`${i.score}%`} warn="low" /></div>
                ))}
              </div>
            </div>
          )}
          <dl>
            <dt>Model</dt>
            <dd title={stats?.model}>{stats?.model ? stats.model.split('/').pop() : '로컬 전용 (gemma3:1b)'}</dd>
            {stats?.gpu && <><dt>Graphics</dt><dd>{stats.gpu.name}</dd></>}
            <dt>Speed</dt>
            <dd>{!stats ? 'connecting…' : stats.reply_ms ? `${(stats.reply_ms / 1000).toFixed(1)} s to first word` : 'no reply yet'}</dd>
            <dt>Ears</dt>
            <dd>{settings.ears === 'browser' ? `Browser · ${settings.lang}` : 'Whisper · local'}</dd>
            <dt>Voice</dt>
            <dd>{settings.engine === 'ultron' ? 'Grum Jarvis' : settings.engine === 'browser' ? pickBrowserVoice(settings.browserVoice, settings.lang)?.name.replace(/^Microsoft /, '') || 'Browser' : `Kokoro · ${settings.kokoroVoice}`}</dd>
            <dt>Uptime</dt>
            <dd>{stats ? uptime(stats.uptime_s) : 'connecting…'}</dd>
          </dl>
          </div>
          </div>
        </aside>

        <aside className={`jv-panel jv-now ${folded.now ? 'jv-folded' : ''}`} aria-label="What Ultron is doing" aria-live="polite">
          <button className="jv-fold" onClick={() => fold('now')} aria-expanded={!folded.now}>
            <h2>Now</h2>
            <span className="jv-sum"><span className={`jv-pulse jv-pulse-${phase}`} />{statusText}</span>
            <ChevronDown className="jv-chev" size={16} aria-hidden />
          </button>
          <div className="jv-body" inert={folded.now}>
          <div>
            {stats?.activity && <p className="jv-activity">{stats.activity}</p>}
            <ol className="jv-feed">
              {(stats?.actions ?? []).map((a) => (
                <li key={a.ts}>
                  <b>{a.tool.replace(/_/g, ' ')}</b>
                  <time>{ago(a.ts)}</time>
                  <span title={a.result}>{a.result.replace(/^UNTRUSTED DATA from ([^:]+):.*/s, '$1')}</span>
                </li>
              ))}
              {!stats?.actions?.length && <li className="jv-hint">Nothing yet. Ask me to do something.</li>}
            </ol>
          </div>
          </div>
        </aside>

        {stats?.test && (stats.test.state === 'running' || Date.now() / 1000 - (stats.test.end ?? 0) < 3600) && (
          <aside className={`jv-panel jv-test ${folded.test ? 'jv-folded' : ''}`} aria-label="Self test">
            <button className="jv-fold" onClick={() => fold('test')} aria-expanded={!folded.test}>
              <h2>Self test</h2>
              <span className={`jv-sum jv-test-${stats.test.state}`}>
                {stats.test.state === 'running' ? `${stats.test.done}${stats.test.total ? ` / ${stats.test.total}` : ''} · ${stats.test.section}` : `${stats.test.state} · ${stats.test.done} checks · ${Math.round(stats.test.took ?? 0)} s`}
              </span>
              <ChevronDown className="jv-chev" size={16} aria-hidden />
            </button>
            <div className="jv-body" inert={folded.test}>
            <div>
              <Meter
                warn="none"
                label={stats.test.state === 'running' ? `Running · ${stats.test.section}` : `Done · ${stats.test.state}`}
                pct={stats.test.state === 'running' ? (stats.test.total ? (100 * stats.test.done) / stats.test.total : 50) : 100}
                value={`${stats.test.done}${stats.test.total ? ` / ${stats.test.total}` : ''}`}
              />
              <ul className="jv-checks">
                {(stats.test.checks ?? []).map((c, i) => (
                  <li key={i} className={c.ok ? 'ok' : 'bad'} title={`${c.section}: ${c.name}`}>
                    <span aria-label={c.ok ? 'passed' : 'failed'}>{c.ok ? '✓' : '✗'}</span>{c.name}
                  </li>
                ))}
              </ul>
            </div>
            </div>
          </aside>
        )}

        {bounty.active && bounty.recent && (
          <aside className={`jv-panel jv-bounty ${folded.bounty ? 'jv-folded' : ''}`} aria-label="Bug bounty">
            <button className="jv-fold" onClick={() => fold('bounty')} aria-expanded={!folded.bounty}>
              <h2>Hunt · {bounty.active}</h2>
              {folded.bounty && <span className="jv-sum">{bounty.findings?.length ?? 0} findings</span>}
              <ChevronDown className="jv-chev" size={16} aria-hidden />
            </button>
            <div className="jv-body" inert={folded.bounty}>
            <div>
              <div className="jv-sev-row">
                {(['critical', 'high', 'medium', 'low', 'info'] as const)
                  .filter((sv) => bounty.counts?.[sv])
                  .map((sv) => (
                    <span key={sv} className={`jv-sev jv-sev-${sv}`}>{bounty.counts![sv]} {sv}</span>
                  ))}
                {!bounty.findings?.length && <span className="jv-hint">No findings yet</span>}
              </div>
              <ul className="jv-finds">
                {(bounty.findings ?? []).slice(0, 8).map((f, i) => (
                  <li key={i} className="jv-find">
                    <span className={`jv-sev-dot jv-sev-${f.severity}`} aria-label={f.severity} />
                    <span className="jv-find-title">{f.title}</span>
                    <span className="jv-find-target">{f.target}</span>
                  </li>
                ))}
              </ul>
            </div>
            </div>
          </aside>
        )}
        </div>
      </main>

      <form className="jv-bar" onSubmit={sendTyped}>
        <button type="button" className={`jv-mic ${listening ? 'on' : ''}`} onClick={onCore} aria-label={listening ? 'Stop listening' : 'Start listening'}>
          {phase === 'speaking' || phase === 'thinking' ? <Square size={18} /> : listening ? <Mic size={20} /> : <MicOff size={20} />}
        </button>
        <button type="button" className="jv-icon jv-toolbtn" onClick={() => setToolMenu((o) => !o)} aria-label="Tools" aria-expanded={toolsOpen}>
          <LayoutGrid size={18} />
        </button>
        {toolsOpen && (
          <div className="jv-tools" role="group" aria-label="Tools">
            {shownTools.length === 0 && <p>No matching tool.</p>}
            {[...new Set(shownTools.map((t) => t.group))].map((group) => (
              <section key={group}>
                <h3>{group}</h3>
                {shownTools
                  .filter((t) => t.group === group)
                  .map((t) => (
                    <div key={t.name} className={t.on ? '' : 'off'}>
                      <button type="button" onClick={() => pickTool(t.name)} disabled={!t.on} title={t.description}>
                        <b>{t.name.replace(/_/g, ' ')}</b>
                        <span>{t.description}</span>
                      </button>
                      <input type="checkbox" checked={t.on} onChange={(e) => switchTool(t.name, e.target.checked)} aria-label={`Enable ${t.name}`} />
                    </div>
                  ))}
              </section>
            ))}
          </div>
        )}
        <label className="sr-only" htmlFor="jv-input">Message Ultron</label>
        <input id="jv-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a command…" autoComplete="off" />
        <button type="submit" className="jv-icon" aria-label="Send" disabled={!draft.trim()}>
          <Send size={18} />
        </button>
      </form>
      </>
      )}

      {actions && (
        <div className="jv-scrim" onClick={() => setActions(null)}>
          <aside className="jv-drawer jv-actions" role="dialog" aria-label="Activity log" onClick={(e) => e.stopPropagation()}>
            <div className="jv-drawer-head">
              <h2>Activity</h2>
              <button className="jv-icon" onClick={() => setActions(null)} aria-label="Close activity log">
                <X size={18} />
              </button>
            </div>
            <p className="jv-hint">Every tool Ultron used, newest first. Secrets and codes are hidden.</p>
            {actions.length === 0 && <p className="jv-hint">Nothing yet.</p>}
            <ol>
              {actions.map((a, i) => (
                <li key={i}>
                  <div>
                    <b>{a.tool}</b>
                    <time>
                      {new Date(a.ts * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {a.channel}
                    </time>
                  </div>
                  {a.args !== '{}' && <code>{a.args}</code>}
                  <span>{a.result}</span>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      )}

      {tour !== null && <UltronTour key={tour} start={tour} onClose={closeTour} />}
      {setup && <PhoneSetup step={setup} onStep={setSetup} link={phoneLink} onSave={savePhoneLink} onScan={() => (setVision(false), setScan(true))} onClose={closeSetup} />}
      {scan && (
        <PhoneScan
          onExit={() => setScan(false)}
          onLink={(l) => {
            setScan(false);
            savePhoneLink({ ...phoneLink, ...l, standalone: false });
            if (setup) closeSetup();
          }}
        />
      )}
      {showSettings && (
        <div className="jv-scrim" onClick={() => setShowSettings(false)}>
          <aside className="jv-drawer" role="dialog" aria-label="구름 자비스 설정" onClick={(e) => e.stopPropagation()}>
            <div className="jv-drawer-head">
              <h2>설정</h2>
              <button className="jv-icon" onClick={() => setShowSettings(false)} aria-label="설정 닫기">
                <X size={18} />
              </button>
            </div>

            {onPhone() && (
              <PhoneLinkSettings link={phoneLink} linked={link === 'synced'} onChange={setPhoneLink} onSave={savePhoneLink} onScan={() => (setVision(false), setScan(true))}
                onSetup={() => setSetup('start')}
                onForget={() => (forgetPcKeys(), savePhoneLink({ ...phoneLink, address: '', key: '', standalone: true, paid: '' }))} />
            )}

            {onPhone() && (
              <fieldset>
                <legend>바탕화면 오브 (구름펫)</legend>
                <button className="jv-reset" onClick={() => void toggleOrb()} aria-pressed={orb.on}>
                  {orb.on ? '바탕화면 오브 끄기' : '바탕화면 오브 켜기'}
                </button>
                <label className="jv-check">
                  <input type="checkbox" checked={orb.roaming} onChange={(e) => void toggleOrbRoaming(e.target.checked)} />
                  배회 모드 (스스로 천천히 돌아다니기 · 끌고 있으면 멈춤)
                </label>
                <p className="jv-hint">
                  {orb.on
                    ? '바탕화면에 숨쉬고 반짝이는 오브가 떠 있어요. 끌어서 옮기고, 탭하면 메뉴가 열려요: 말하기 · 화면 설명 · 문제 풀이 · 숨기기.'
                    : orb.permission
                      ? '켜면 바탕화면에 구름펫형 오브가 떠요. 탭하면 말하기·화면 설명·문제 풀이 메뉴가 열려요.'
                      : '처음 한 번은 Android 설정에서 “다른 앱 위에 표시”를 허용해야 해요. 버튼을 누르면 설정 화면을 열어 드려요.'}
                  {' '}배회를 끄면 오브가 한 자리에 머물러요.
                </p>
              </fieldset>
            )}

            {onPhone() && (
              <fieldset>
                <legend>화면 분석</legend>
                {screenShotActive ? (
                  <p className="jv-hint" role="status">
                    찍어 둔 화면으로 설명 중이에요. "그 다음은?", "저 버튼이 뭐야?"처럼 이어서 물어보면 같은 화면을 보고 답해요.
                  </p>
                ) : (
                  <p className="jv-hint">
                    다른 앱(문제집·PDF·웹·설정)을 보다가 바탕화면 오브를 탭 → “화면 설명”을 누르면 그 화면을 한 장 찍어 설명해요.
                    앱 안의 “화면 보고 설명”은 앱을 뒤로 보내고 그 아래 화면을 찍어요.
                  </p>
                )}
                <button className="jv-reset" onClick={() => void startScreenExplain()} disabled={screenBusy}>
                  {screenBusy ? '화면 찍는 중…' : screenShotActive ? '새 화면 찍기' : '화면 보고 설명'}
                </button>
                {screenShotActive && (
                  <button className="jv-reset" onClick={clearScreenContext}>
                    화면 지우기
                  </button>
                )}
              </fieldset>
            )}

            {onPhone() && (
              <fieldset>
                <legend>🪂 구름 다이브 (음성으로 앱 조종)</legend>
                <p className="jv-hint">{DIVE_ABOUT}</p>
                {dive.active ? (
                  <>
                    <p className="jv-hint" role="status">{diveStatusLine(dive)}</p>
                    <button className="jv-reset" onClick={() => void endDive()}>다이브 멈춤</button>
                  </>
                ) : dive.ready ? (
                  <button className="jv-reset" onClick={() => void beginDive()}>다이브 시작</button>
                ) : (
                  <>
                    <p className="jv-hint" role="status">{DIVE_NEED_ACCESSIBILITY}</p>
                    <button className="jv-reset" onClick={() => void allowDive()}>Android 접근성 설정 열기</button>
                  </>
                )}
                <p className="jv-hint">
                  바탕화면 오브 메뉴 “🪂 다이브”나 상단 빠른 설정 타일로도 켜고 끌 수 있어요. 다이브가 켜져 있을 때 타일을 누르면 곧바로 멈춰요.
                </p>
              </fieldset>
            )}

            <fieldset>
              <legend>💬 NND 슬랙 보고</legend>
              <label>
                NND 주소
                <input
                  value={nnd.baseUrl}
                  onChange={(e) => {
                    setNnd({ ...nnd, baseUrl: e.target.value });
                    setNndSaved('');
                  }}
                  placeholder="https://nnd.….workers.dev"
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>
              <label>
                전용 토큰 (이 기기에만 저장돼요)
                <input
                  type="password"
                  value={nnd.token}
                  onChange={(e) => {
                    setNnd({ ...nnd, token: e.target.value });
                    setNndSaved('');
                  }}
                  placeholder="NND 전용 토큰"
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>
              <label>
                기본 채널
                <input
                  value={nnd.defaultChannel}
                  onChange={(e) => {
                    setNnd({ ...nnd, defaultChannel: e.target.value });
                    setNndSaved('');
                  }}
                  placeholder="예: 잔여세상"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>
              <button
                className="jv-reset"
                onClick={() => {
                  const r = saveNndConfig(nnd);
                  if (r.ok) {
                    setNnd(r.config);
                    setNndSaved('NND 설정을 저장했어요.');
                  } else setNndSaved(r.message);
                }}
              >
                NND 설정 저장
              </button>
              {nndSaved && <p className="jv-hint" role="status">{nndSaved}</p>}
              <p className="jv-hint">
                “NND에 ○○ 올려 줘”, “잔여세상 채널에 ○○ 보고해”, “방금 댓글 달아 줘”라고 하면 “이렇게 올릴까요?” 확인을 받은 뒤에만 올려요. 토큰은 이 기기에만 저장되고 화면·로그·오류 문구에 쓰지 않아요.
              </p>
            </fieldset>

            {onPhone() && (
              <fieldset>
                <legend>앱 업데이트</legend>
                <p className="jv-hint">
                  지금 버전: <b>{currentVersionLabel()}</b> · GitHub 공개 저장소(tenhsy-max/grum-jarvis)의 최신 빌드를 확인해요.
                </p>
                <button className="jv-reset" onClick={() => void checkAppUpdate()} disabled={updateChecking}>
                  {updateChecking ? '확인 중…' : '업데이트 확인'}
                </button>
                {updateResult && (
                  <p className="jv-hint" role="status">
                    {updateStatusText(updateResult)}
                  </p>
                )}
                {canInAppUpdate(updateResult) && (
                  <button className="jv-reset" onClick={() => void installAppUpdateNow()} disabled={updateInstalling}>
                    {updateInstalling
                      ? updatePercent !== null && updatePercent >= 0
                        ? `내려받는 중… ${updatePercent}%`
                        : '내려받는 중…'
                      : '지금 업데이트 (앱 안에서 설치)'}
                  </button>
                )}
                {updateInstallMsg && (
                  <p className="jv-hint" role="status">
                    {updateInstallMsg}
                  </p>
                )}
                <button
                  className="jv-reset"
                  onClick={() => void openDownloadPage(updateResult && updateResult.ok ? updateResult.latest.url : undefined).then((ok) => ok && setUpdateOpened(true))}
                >
                  {updateOpened ? '브라우저에서 열었어요' : '다운로드 페이지 열기'}
                </button>
              </fieldset>
            )}

            <fieldset>
              <legend>노트북 (grum-worker)</legend>
              <label>
                노트북 주소
                <input
                  value={worker.url}
                  onChange={(e) => setWorker({ ...worker, url: e.target.value, detail: '' })}
                  onBlur={() => saveWorker(worker)}
                  placeholder="http://192.168.0.10:8787"
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>
              <button className="jv-reset" onClick={() => void checkWorkerNow()} disabled={workerChecking}>
                {workerChecking ? '확인 중…' : '상태 확인'}
              </button>
              {worker.detail && (
                <p className="jv-hint" role="status">
                  {worker.ok ? '연결됨' : '미연결'} · {worker.detail}
                  {worker.lastCheck ? ` · 마지막 확인 ${clockLabel(worker.lastCheck)}` : ''}
                </p>
              )}
              <p className="jv-hint">노트북에서 켠 grum-worker(구름 일꾼)의 주소를 넣으세요. 키는 이 칸에 저장하지 않아요.</p>
            </fieldset>

            <fieldset>
              <legend>역할 · 말투 · 목소리</legend>
              <label>
                역할
                <select
                  value={settings.persona}
                  onChange={(e) => {
                    const persona = e.target.value as PersonaId;
                    update({ persona, ...voiceDefaults(persona, settings.tone) });
                  }}
                >
                  {PERSONA_IDS.map((id) => (
                    <option key={id} value={id}>
                      {PERSONAS[id].label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="jv-hint">{PERSONAS[settings.persona]?.blurb}</p>
              <label>
                말투
                <select
                  value={settings.tone}
                  onChange={(e) => {
                    const tone = e.target.value as ToneId;
                    update({ tone, ...voiceDefaults(settings.persona, tone) });
                  }}
                >
                  {TONE_IDS.map((id) => (
                    <option key={id} value={id}>
                      {TONES[id].label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                목소리 높낮이 <output>{settings.pitch.toFixed(2)}×</output>
                <input type="range" min="0.6" max="1.4" step="0.05" value={settings.pitch} onChange={(e) => update({ pitch: Number(e.target.value) })} />
              </label>
              <p className="jv-hint">역할·말투는 시스템 프롬프트에, 말 속도·높낮이는 TTS에 반영됩니다. 역할이나 말투를 바꾸면 권장 목소리 값도 함께 맞춰져요.</p>
            </fieldset>

            {adhd !== null && (
              <fieldset>
                <legend>접근성</legend>
                <label className="jv-check">
                  <input type="checkbox" checked={adhd} onChange={(e) => toggleAdhd(e.target.checked)} />
                  ADHD 모드 (짧게 답하고, 다음 한 걸음을 먼저 하나씩)
                </label>
              </fieldset>
            )}

            <fieldset>
              <legend>테마</legend>
              <div className="jv-swatches">
                {(Object.keys(ACCENTS) as Accent[]).map((k) => (
                  <button
                    key={k}
                    className={settings.accent === k ? 'on' : ''}
                    style={{ '--sw': ACCENTS[k].c } as React.CSSProperties}
                    onClick={() => update({ accent: k })}
                    aria-label={ACCENTS[k].label}
                    aria-pressed={settings.accent === k}
                  />
                ))}
              </div>
            </fieldset>

            <label>
              모습
              <select value={look} onChange={(e) => setLook(e.target.value as Look)}>
                <option value="orb">오브</option>
                <option value="humanoid">휴머노이드 (Sentinel 홀로그램, 전체 화면)</option>
              </select>
            </label>

            <label>
              코어
              <select value={settings.orb} onChange={(e) => update({ orb: e.target.value as Settings['orb'] })}>
                <option value="neural">뉴럴 오브 (붉은 먼지 구름, 모든 상태에 반응)</option>
                <option value="classic">클래식 웹 (가볍게, WebGL 없이)</option>
              </select>
            </label>

            <label>
              두뇌
              <select value={settings.model} onChange={(e) => update({ model: e.target.value as Settings['model'] })}>
                <option value="gemma3:1b">로컬 (gemma3:1b, 무료·비공개)</option>
              </select>
            </label>

            {!onPhone() && (<>
            <label>
              음성 인식
              <select value={settings.ears} onChange={(e) => update({ ears: e.target.value as Settings['ears'] })}>
                <option value="browser">즉시 (브라우저, 실시간 자막; 음향이 Microsoft/Google로 감)</option>
                <option value="whisper">비공개 (로컬 Whisper, 약 2–4초 느림)</option>
              </select>
            </label>
            </>)}

            <label>
              말하는 언어
              <select value={settings.lang} onChange={(e) => update({ lang: e.target.value as Settings['lang'] })}>
                <option value="ko-KR">한국어 (대한민국)</option>
                <option value="en-IN">English (India)</option>
                <option value="en-GB">English (UK)</option>
                <option value="en-US">English (US)</option>
                <option value="hi-IN">Hindi</option>
                <option value="pt-BR">Português (Brasil)</option>
              </select>
            </label>

            <label>
              음성 엔진
              <select value={settings.engine} onChange={(e) => update({ engine: e.target.value as Settings['engine'] })}>
                <option value="ultron">구름 자비스 (깊고 금속적인 목소리)</option>
                <option value="browser">즉시 (브라우저 뉴럴 보이스)</option>
                <option value="kokoro">Kokoro (로컬, 문장당 약 3초)</option>
              </select>
            </label>

            {settings.engine === 'browser' ? (
              <label>
                목소리
                <select value={settings.browserVoice} onChange={(e) => update({ browserVoice: e.target.value })}>
                  <option value="">자동 (한국어 목소리 우선)</option>
                  {voices
                    .filter((v) => /(en|ko)/i.test(v.lang))
                    .map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name.replace(/^Microsoft /, '')} · {v.lang}
                      </option>
                    ))}
                </select>
              </label>
            ) : (
              <label>
                목소리
                <select value={settings.kokoroVoice} onChange={(e) => update({ kokoroVoice: e.target.value })}>
                  {KOKORO_VOICES.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label>
              말 속도 <output>{settings.rate.toFixed(2)}×</output>
              <input type="range" min="0.7" max="1.5" step="0.05" value={settings.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
            </label>

            <label>
              답변 길이
              <select value={settings.replyStyle} onChange={(e) => update({ replyStyle: e.target.value as Settings['replyStyle'] })}>
                <option value="short">짧고 간단하게</option>
                <option value="detailed">자세하게</option>
              </select>
            </label>

            <label>
              부르는 호칭
              <input value={settings.callMe} onChange={(e) => update({ callMe: e.target.value })} placeholder="예: 승룡" />
            </label>

            <label>
              만든 사람 (이 PC에만 저장)
              <input value={settings.creator} onChange={(e) => update({ creator: e.target.value })} placeholder="이름" />
            </label>

            <label className="jv-check">
              <input type="checkbox" checked={settings.bargeIn} onChange={(e) => update({ bargeIn: e.target.checked })} />
              끼어들기 (AI가 말하는 중에 말하면 즉시 멈추고 새 말을 받기 · 이어폰 권장)
            </label>
            <label className="jv-check">
              <input type="checkbox" checked={settings.fullDuplex} onChange={(e) => update({ fullDuplex: e.target.checked })} />
              풀듀플렉스 (AI가 생각·발화하는 동안에도 듣기 유지 · 부분 인식으로 바로 끊기)
            </label>

            {!onPhone() && (<>
            <label>
              답하기 전 멈춤 <output>{(settings.pauseMs / 1000).toFixed(1)}초</output>
              <input type="range" min="800" max="3000" step="100" value={settings.pauseMs} onChange={(e) => update({ pauseMs: Number(e.target.value) })} />
            </label>

            <label>
              마이크 민감도 <output>{['시끄러운 방', '낮음', '보통', '높음', '조용한 방'][settings.sensitivity - 1]}</output>
              <input type="range" min="1" max="5" step="1" value={settings.sensitivity} onChange={(e) => update({ sensitivity: Number(e.target.value) })} />
            </label>
            </>)}

            <label className="jv-check">
              <input type="checkbox" checked={!!settings.autoListen} onChange={(e) => toggleHandsFree(e.target.checked)} />
              핸즈프리 (누르지 않아도 자동으로 듣기 시작)
            </label>
            <label className="jv-check">
              <input type="checkbox" checked={settings.wakeWord} onChange={(e) => update({ wakeWord: e.target.checked, wakeOffV: WAKE_OFF_V })} />
              “구름아”로 시작 (30초 안의 후속 질문은 깨우는 말 없이)
            </label>

            {!onPhone() && (<>
            <fieldset>
              <legend>내 목소리</legend>
              <button className="jv-reset" onClick={() => (setShowSettings(false), setTour(VOICE))}>
                내 목소리 등록
              </button>
              <button
                className="jv-reset"
                onClick={() => {
                  // start fresh: delete the voiceprint, then record a new one
                  void fetch(hub() + '/v1/ultron/voice', { method: 'DELETE', headers: authHeaders() })
                    .catch(() => undefined)
                    .then(() => (setShowSettings(false), setTour(VOICE)));
                }}
              >
                내 목소리 지우고 새로 녹음
              </button>
            </fieldset>
            <fieldset>
              <legend>소유자 잠금</legend>
              <label className="jv-check">
                <input type="checkbox" checked={locked} onChange={(e) => toggleOwner(e.target.checked)} />
                이 구름 자비스를 내 것으로 잠그기
              </label>
              <p className="jv-hint">
                켜면 이 창에서만 설정을 바꾸거나 다시 시작할 수 있습니다. 복사한 빌드는 키가 없어 내 것인 척할 수 없습니다. 끄면 누구나 쓸 수 있습니다.
              </p>
            </fieldset>
            </>)}
            {!onPhone() && (
            <fieldset>
              <legend>휴대폰</legend>
              <button
                className="jv-reset"
                onClick={() =>
                  void fetch('/v1/ultron/phone', { method: 'POST', headers: authHeaders() })
                    .then((r) => r.json())
                    .then((d) => setPairing({ key: d.key, address: d.address }))
                }
              >
                내 휴대폰 연결
              </button>
              {pairing && (
                <p className="jv-hint jv-pair">
                  {pairing.address && <><LinkQr address={pairing.address} pairKey={pairing.key} /><br />휴대폰에서: 구름 자비스 → 설정 → QR 코드 스캔. 휴대폰에는 AI 키만 복사됩니다(그 밖의 비밀은 안 감). 이 코드는 나만 보세요.<br /></>}
                  PC 주소: {pairing.address ?? 'Tailscale을 설치·로그인한 뒤 다시 연결을 누르세요'}
                  <br />
                  연결 키: <code>{pairing.key}</code>
                  <br />
                  이 PC의 터미널에서 한 번: <code>tailscale serve --bg 8001</code>
                </p>
              )}
              <button
                className="jv-reset"
                onClick={() => void fetch('/v1/ultron/phone', { method: 'DELETE', headers: authHeaders() }).then(() => setPairing(null))}
              >
                연결된 휴대폰 모두 해제
              </button>
              <p className="jv-hint">
                해제하면 휴대폰이 이 PC에 못 들어오게 막습니다. 이미 복사된 AI 키는 휴대폰에 남으니, 잃어버린 휴대폰이면 키를 새로 만드세요.
              </p>
            </fieldset>
            )}
            {!onPhone() && (
            <button className="jv-reset" onClick={() => (setShowSettings(false), setTour(0))}>
              첫 설정 둘러보기 다시 보기
            </button>
            )}
            <button className="jv-reset" onClick={() => update(DEFAULTS)}>
              기본값으로 되돌리기
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}

/** A labelled glowing bar; `spark` draws a history line in it, `mini` is the folded chip. */
/** "45s", "12m 5s", "3h 20m" for the Uptime row. */
function uptime(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

/** "12s ago", "4m ago" for the Now feed. */
function ago(ts: number): string {
  const s = Math.max(0, Date.now() / 1000 - ts);
  return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
}

/** A circular score gauge, for the system check's overall health. */
function Ring({ pct, label }: { pct: number; label: string }) {
  const c = 2 * Math.PI * 34;
  return (
    <div className={`jv-ring${pct < 60 ? ' jv-hot' : ''}`} role="img" aria-label={`${Math.round(pct)}% ${label}`}>
      <svg viewBox="0 0 80 80" aria-hidden>
        <circle cx="40" cy="40" r="34" className="bg" />
        <circle cx="40" cy="40" r="34" className="fg" strokeDasharray={`${(c * pct) / 100} ${c}`} />
      </svg>
      <b>{Math.round(pct)}<small>%</small></b><span>{label}</span>
    </div>
  );
}

function Meter({ label, pct, value, spark, mini, warn = 'high' }: { label: string; pct: number; value?: string; spark?: number[]; mini?: boolean; warn?: 'high' | 'low' | 'none' }) {
  const p = Math.max(0, Math.min(100, pct));
  // warn=high: a busy CPU is the worry; warn=low: a low health score is; none: progress
  const hot = (warn === 'high' && p > 85) || (warn === 'low' && p < 30) ? ' jv-hot' : '';
  const v = { '--v': `${p}%` } as React.CSSProperties;
  if (mini) return <span className={`jv-mini${hot}`} title={`${label} ${Math.round(p)}%`}><i>{label}</i><b style={v} /></span>;
  return (
    <div className={`jv-meter${hot}`}>
      <span>{label}</span><b>{value}</b>
      <div className="jv-track" style={v}>
        {spark && spark.length > 1 && (
          <svg viewBox="0 0 39 10" preserveAspectRatio="none" aria-hidden>
            <polyline points={spark.map((x, i) => `${i + 40 - spark.length},${10 - x / 10}`).join(' ')} />
          </svg>
        )}
      </div>
    </div>
  );
}

const CSS = `
.jv{--bg:#070203;--panel:rgba(18,4,6,.42);--line:color-mix(in srgb,var(--acc) 28%,transparent);--text:#ffe8e4;--muted:#c49a95;
  position:fixed;inset:0;display:flex;flex-direction:column;overflow:hidden;color:var(--text);
  background:radial-gradient(ellipse at 50% 45%,color-mix(in srgb,var(--acc) 14%,#160405) 0%,var(--bg) 55%,#000 100%);
  font:15px/1.5 "Segoe UI Variable","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.jv *{box-sizing:border-box}
.jv-grid{position:absolute;inset:0;pointer-events:none;
  background-image:linear-gradient(color-mix(in srgb,var(--acc) 6%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--acc) 6%,transparent) 1px,transparent 1px);
  background-size:56px 56px;mask-image:radial-gradient(ellipse at center,#000 25%,transparent 75%)}
.jv-credit{display:block;margin-top:6px;font:11px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.08em;color:var(--muted);text-decoration:none;opacity:.8}
.jv-credit:hover{color:var(--acc);opacity:1}
.jv-pair code{user-select:all;word-break:break-all;color:var(--acc)}
.jv-splash{position:fixed;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:var(--bg);pointer-events:none;animation:jv-splash 2.6s ease forwards}
.jv-splash .jv-brand{font-size:34px}
.jv-splash .jv-url{text-transform:none;letter-spacing:.1em}
@keyframes jv-splash{0%,75%{opacity:1}100%{opacity:0;visibility:hidden}}
@media (prefers-reduced-motion:reduce){.jv-splash{display:none}}
.jv-top{position:relative;display:flex;justify-content:space-between;align-items:center;padding:18px 24px}
.jv-brand{font:600 20px/1 "Cascadia Mono",Consolas,ui-monospace,monospace;letter-spacing:.42em;color:var(--acc);text-shadow:0 0 14px color-mix(in srgb,var(--acc) 60%,transparent)}
.jv-sub{margin-top:6px;font:12px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
.jv-top-right{display:flex;align-items:center;gap:10px}
.jv-clock{display:flex;flex-direction:column;align-items:flex-end;margin-right:8px;font-family:"Cascadia Mono",Consolas,monospace}
.jv-clock span{font-size:22px;letter-spacing:.06em}
.jv-clock small{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.15em}
.jv-icon{display:grid;place-items:center;width:44px;height:44px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--text);cursor:pointer;transition:background .2s,border-color .2s}
.jv-icon:hover:not(:disabled){background:color-mix(in srgb,var(--acc) 14%,transparent);border-color:var(--acc)}
.jv-icon:disabled{opacity:.4;cursor:default}
.jv button:focus-visible,.jv input:focus-visible,.jv select:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.jv-stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 24px}
.jv-panel{display:flex;flex-direction:column;min-height:0;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:linear-gradient(160deg,color-mix(in srgb,var(--acc) 7%,transparent),transparent 45%),var(--panel);backdrop-filter:blur(10px) saturate(1.2);box-shadow:0 10px 40px rgba(0,0,0,.45),inset 0 1px 0 color-mix(in srgb,var(--acc) 18%,transparent);position:relative;transition:padding .3s ease,box-shadow .3s ease}
.jv-panel::before,.jv-panel::after{content:"";position:absolute;width:14px;height:14px;border-color:var(--acc);border-style:solid}
.jv-panel::before{top:-1px;left:-1px;border-width:2px 0 0 2px;border-top-left-radius:14px}
.jv-panel::after{bottom:-1px;right:-1px;border-width:0 2px 2px 0;border-bottom-right-radius:14px}
.jv-panel h2{margin:0 0 12px;font:600 12px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.3em;text-transform:uppercase;color:var(--acc)}
.jv-log{position:absolute;top:8px;left:24px;width:min(340px,27vw);max-height:calc(100% - 16px)}
.jv-right{position:absolute;top:8px;right:24px;bottom:8px;width:min(320px,26vw);display:flex;flex-direction:column;gap:12px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;padding-bottom:8px;mask-image:linear-gradient(#000 calc(100% - 24px),transparent)}
.jv-right>.jv-panel{flex:none}
.jv-log-body{overflow-y:auto;display:flex;flex-direction:column;gap:12px;padding-right:6px;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-line{flex:none;margin:0;font-size:15px;line-height:1.55}
.jv-line.jv-rich{white-space:pre-line}
.jv-line b{display:block;font:600 11px/1.6 "Cascadia Mono",Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
.jv-ultron b{color:var(--acc)}
.jv-system{color:#ffb4a8;font-size:13px}
.jv-hint{margin:0;color:var(--muted);font-size:14px}
.jv-dots{animation:jv-blink 1s steps(2) infinite}
.jv-sys{flex:none}
.jv-sys dd{font-size:12px}
.jv-sys dl{display:grid;grid-template-columns:auto 1fr;gap:5px 12px;margin:12px 0 0;padding-top:10px;border-top:1px solid var(--line);font-size:13px}
.jv-sys dt{color:var(--muted);font:11px/1.7 "Cascadia Mono",Consolas,monospace;letter-spacing:.14em;text-transform:uppercase}
.jv-sys dd{margin:0;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-sev-row{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 10px}
.jv-sev{font:600 10px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;padding:4px 7px;border-radius:6px;border:1px solid currentColor;white-space:nowrap}
.jv-finds{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:7px;max-height:200px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-find{flex:none;display:grid;grid-template-columns:10px 1fr auto;align-items:center;gap:8px;font-size:12px}
.jv-find-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-find-target{color:var(--muted);font:11px/1.4 "Cascadia Mono",Consolas,monospace;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-sev-dot{width:9px;height:9px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.jv-sev-critical{color:#ff3b3b}
.jv-sev-high{color:#ff6b3d}
.jv-sev-medium{color:#ffb13d}
.jv-sev-low{color:#ffe14d}
.jv-sev-info{color:#8fb9c9}
.jv-core-wrap{display:flex;flex-direction:column;align-items:center;gap:14px}
.jv-core{position:relative;width:min(56vh,46vw,520px);aspect-ratio:1;padding:0;border:0;border-radius:50%;background:none;cursor:pointer}
.jv-rings{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:var(--acc);overflow:visible;filter:drop-shadow(0 0 6px color-mix(in srgb,var(--acc) 55%,transparent))}
.jv-rings g{transform-origin:200px 200px;will-change:transform}
.jv-canvas{position:absolute;inset:0;width:100%;height:100%}
.jv-humanoid{position:absolute;inset:0;z-index:0;pointer-events:none}
.jv-mode-pills{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.jv-vis-pill{display:inline-flex;align-items:center;gap:8px;padding:9px 18px;border-radius:999px;border:1px solid var(--acc);
  background:rgba(0,0,0,.45);color:#fff;font:600 13px/1 inherit;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.jv-vis-pill:hover,.jv-vis-pill.jv-on{background:var(--acc);box-shadow:0 0 18px var(--acc)}
.jv-icon-on{color:#fff;background:var(--acc)}
.jv-vision-full{background:transparent}
.jv-vision-full .jv-grid,.jv-vision-full .jv-humanoid{display:none}
.jv-vision-full .jv-stage{pointer-events:none}
.jv-vision-full .jv-stage>*{pointer-events:auto}
.jv-vision-full .jv-core,.jv-vision-full .jv-panel,.jv-vision-full .jv-right,.jv-vision-full .jv-live,.jv-vision-full .jv-credit,.jv-vision-full .jv-sub{display:none}
.jv-vision-full .jv-core-wrap{align-self:end;margin-bottom:6px}
.jv-vision-full .jv-status{background:rgba(0,0,0,.55);padding:6px 12px;border-radius:999px}
.jv-vision-mini>:not(.jv-vis){display:none!important}
.jv-captions{position:fixed;left:50%;bottom:150px;transform:translateX(-50%);z-index:2;width:min(760px,86vw);
  display:flex;flex-direction:column;gap:6px;align-items:center;pointer-events:none;text-align:center}
.jv-cap{margin:0;padding:8px 14px;border-radius:12px;background:rgba(0,0,0,.62);color:#fff;font-size:17px;line-height:1.4;
  max-height:5.6em;overflow:hidden;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical}
.jv-cap-user{font-size:14px;color:rgba(255,255,255,.75)}
.jv-humanoid iframe{width:100%;height:100%;border:0;display:block}
.jv-look-humanoid .jv-grid{display:none}
.jv-look-humanoid .jv-core{display:none}

.jv-look-humanoid .jv-core-wrap{align-self:end;margin-bottom:6px}

.jv-look-humanoid{background:#030102;--panel:rgba(10,2,3,.28)}
.jv-top,.jv-stage,.jv-bar{z-index:1}
.jv-fold{display:flex;align-items:center;gap:10px;width:100%;min-height:28px;padding:0;border:0;background:none;color:var(--acc);cursor:pointer;font:inherit;text-align:left}
.jv-fold h2{margin:0!important}
.jv-fold h2{flex:none}
.jv-chev{margin-left:auto;flex:none;color:var(--muted);transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.jv-folded .jv-chev{transform:rotate(-90deg)}
.jv-fold:hover .jv-chev{color:var(--acc)}
.jv-sum{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:12px;animation:jv-fade .35s ease}
.jv-sum-meters{display:flex;gap:10px;justify-content:flex-end}
.jv-body{display:grid;grid-template-rows:minmax(0,1fr);flex:1;min-height:0;opacity:1;margin-top:12px;transition:grid-template-rows .4s cubic-bezier(.2,.8,.2,1),opacity .3s ease,margin-top .4s ease}
.jv-body>*{min-height:0;overflow:hidden}
.jv-body>.jv-log-body{overflow-y:auto}
.jv-folded .jv-body{grid-template-rows:minmax(0,0fr);opacity:0;margin-top:0}
.jv-meters{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px}
.jv-meter:has(svg){grid-column:1/-1}
.jv-meter{display:grid;grid-template-columns:1fr auto;gap:5px 10px;align-items:baseline}
.jv-meter span{font:11px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-meter b{font:600 12px/1 "Cascadia Mono",Consolas,monospace;color:var(--text);font-variant-numeric:tabular-nums}
.jv-track{grid-column:1/-1;position:relative;height:6px;border-radius:3px;background:color-mix(in srgb,var(--acc) 12%,transparent);overflow:hidden}
.jv-track::before{content:"";position:absolute;inset:0 auto 0 0;width:var(--v);border-radius:3px;background:linear-gradient(90deg,color-mix(in srgb,var(--acc) 55%,transparent),var(--acc));box-shadow:0 0 10px var(--acc);transition:width .8s cubic-bezier(.2,.8,.2,1)}
.jv-meter:has(svg) .jv-track{height:22px;background:color-mix(in srgb,var(--acc) 8%,transparent)}
.jv-meter:has(svg) .jv-track::before{display:none}
.jv-track svg{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:var(--acc);stroke-width:1.2;vector-effect:non-scaling-stroke;filter:drop-shadow(0 0 3px var(--acc))}
.jv-hot b{color:#ffcf6b}
.jv-health{display:grid;grid-template-columns:64px 1fr;gap:12px;align-items:center;margin:14px 0 0;padding-top:12px;border-top:1px solid var(--line)}
.jv-health .jv-meters{grid-template-columns:1fr;gap:6px}
.jv-health .jv-meter{grid-template-columns:92px 1fr 36px;align-items:center;gap:8px}
.jv-health .jv-meter span{grid-column:1;grid-row:1;letter-spacing:.04em}
.jv-health .jv-meter b{grid-column:3;grid-row:1;text-align:right;font-size:11px}
.jv-health .jv-track{grid-column:2;grid-row:1;height:4px}

.jv-ring{position:relative;width:64px;aspect-ratio:1;display:grid;place-items:center;align-content:center}
.jv-ring svg{position:absolute;inset:0;transform:rotate(-90deg);fill:none;stroke-width:6}
.jv-ring .bg{stroke:color-mix(in srgb,var(--acc) 14%,transparent)}
.jv-ring .fg{stroke:var(--acc);stroke-linecap:round;filter:drop-shadow(0 0 5px var(--acc));transition:stroke-dasharray 1s cubic-bezier(.2,.8,.2,1)}
.jv-ring.jv-hot .fg{stroke:#ffb13d;filter:drop-shadow(0 0 5px #ffb13d)}
.jv-ring b{font:600 17px/1 "Cascadia Mono",Consolas,monospace;color:var(--text)}
.jv-ring small{font-size:11px;color:var(--muted)}
.jv-ring span{font:8px/1.6 "Cascadia Mono",Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
.jv-checks{list-style:none;margin:12px 0 0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:5px 10px;max-height:190px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-checks li{display:flex;gap:6px;align-items:center;min-width:0;font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:jv-fade .35s ease}
.jv-checks li span{flex:none;width:14px;height:14px;display:grid;place-items:center;border-radius:50%;font-size:9px;color:#06110a;background:#5fe08a;box-shadow:0 0 6px #5fe08a}
.jv-checks li.bad{color:var(--text)}
.jv-checks li.bad span{background:#ff3b3b;color:#fff;box-shadow:0 0 6px #ff3b3b}
.jv-test-passed{color:#5fe08a}
.jv-now .jv-sum{display:flex;align-items:center;gap:7px;color:var(--text)}
.jv-pulse{flex:none;width:7px;height:7px;border-radius:50%;background:var(--muted)}
.jv-pulse-listening,.jv-pulse-thinking,.jv-pulse-speaking{background:var(--acc);box-shadow:0 0 8px var(--acc);animation:jv-blink 1.1s ease-in-out infinite}
@keyframes jv-blink{50%{opacity:.35}}
.jv-activity{margin:0 0 10px;padding:8px 10px;border-left:2px solid var(--acc);background:color-mix(in srgb,var(--acc) 8%,transparent);font-size:12px;line-height:1.5}
.jv-feed{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;max-height:200px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-feed li{flex:none;display:grid;grid-template-columns:1fr auto;gap:2px 8px;padding-left:10px;border-left:1px solid var(--line);animation:jv-fade .35s ease}
.jv-feed li:first-child{border-left-color:var(--acc)}
.jv-feed b{font:600 11px/1.4 "Cascadia Mono",Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--acc)}
.jv-feed time{font:10px/1.4 "Cascadia Mono",Consolas,monospace;color:var(--muted)}
.jv-feed span{grid-column:1/-1;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-test-failed{color:#ff6b6b}

.jv-hot .jv-track::before{background:linear-gradient(90deg,#ff9a3d,#ffcf6b);box-shadow:0 0 10px #ffb13d}
.jv-mini{display:flex;flex-direction:column;gap:3px;width:42px}
.jv-mini i{font:600 9px/1 "Cascadia Mono",Consolas,monospace;font-style:normal;letter-spacing:.12em;color:var(--muted)}
.jv-mini b{position:relative;height:4px;border-radius:2px;background:color-mix(in srgb,var(--acc) 14%,transparent);overflow:hidden}
.jv-mini b::before{content:"";position:absolute;inset:0 auto 0 0;width:var(--v);background:var(--acc);box-shadow:0 0 6px var(--acc);transition:width .8s ease}
.jv-hot.jv-mini b::before{background:#ffb13d}
@keyframes jv-fade{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:none}}
.jv-folded{padding:10px 14px}
.jv-folded:hover{box-shadow:0 10px 40px rgba(0,0,0,.45),0 0 0 1px color-mix(in srgb,var(--acc) 40%,transparent)}
.r1{animation:jv-rot 120s linear infinite}
.r2{animation:jv-rot 40s linear infinite reverse}
.r3{animation:jv-rot 70s linear infinite}
.r4{animation:jv-rot 22s linear infinite reverse}
.r5{animation:jv-rot 30s linear infinite}
.jv-spin{opacity:0;transition:opacity .3s}
.jv-thinking .jv-spin{opacity:1;animation:jv-rot 1.1s linear infinite}
.jv-thinking .r2,.jv-thinking .r4{animation-duration:6s}
.jv-idle .jv-rings{opacity:.12}
.jv-rings{transition:opacity .4s;opacity:.22}
.jv-status{display:flex;align-items:center;gap:10px;font:600 13px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.35em;text-transform:uppercase;color:var(--acc)}
.jv-live{min-height:1.6em;max-width:min(560px,80vw);margin:0;text-align:center;font-size:17px;color:var(--text);opacity:.9}
.jv-dot{width:8px;height:8px;border-radius:50%;background:var(--acc);box-shadow:0 0 10px var(--acc)}
.jv-listening .jv-dot,.jv-speaking .jv-dot{animation:jv-blink 1.2s ease-in-out infinite}
.jv-bar{position:relative;display:flex;gap:10px;align-items:center;width:min(760px,calc(100% - 32px));margin:0 auto 22px;padding:8px;border:1px solid var(--line);border-radius:16px;background:var(--panel);backdrop-filter:blur(6px)}
.jv-tools{position:absolute;bottom:calc(100% + 8px);left:0;right:0;max-height:min(420px,50vh);overflow-y:auto;padding:10px 14px;border:1px solid var(--line);border-radius:14px;background:#061118;z-index:9;text-align:left}
.jv-tools h3{margin:10px 0 4px;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--acc)}
.jv-tools section>div{display:flex;align-items:center;gap:10px}
.jv-tools section>div>button{flex:1;min-width:0;display:flex;gap:10px;align-items:baseline;padding:6px 4px;border:0;background:transparent;color:var(--text);text-align:left;cursor:pointer}
.jv-tools section>div>button:hover:not(:disabled),.jv-tools section>div>button:focus-visible{background:var(--panel)}
.jv-tools b{flex:none;font-size:13px}
.jv-tools span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12px;color:var(--muted)}
.jv-tools .off{opacity:.45}
.jv-tools input[type=checkbox]{flex:none;width:16px;height:16px}
.jv-bar input{flex:1;min-width:0;height:44px;padding:0 12px;border:0;background:transparent;color:var(--text);font:16px/1 inherit}
.jv-bar input::placeholder{color:var(--muted)}
.jv-bar input:focus-visible{outline:none}
.jv-bar:focus-within{border-color:var(--acc)}
.jv-mic{display:grid;place-items:center;width:48px;height:48px;border-radius:12px;border:1px solid var(--line);background:transparent;color:var(--muted);cursor:pointer;transition:all .2s}
.jv-mic.on{background:var(--acc);color:#001018;border-color:var(--acc);box-shadow:0 0 18px color-mix(in srgb,var(--acc) 60%,transparent)}
.jv-scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;justify-content:flex-end;z-index:10;animation:jv-fade .2s ease-out}
.jv-drawer{width:min(380px,100%);height:100%;overflow-y:auto;display:flex;flex-direction:column;gap:18px;padding:20px 22px;background:#061118;border-left:1px solid var(--line);animation:jv-slide .25s ease-out}
.jv-drawer-head{display:flex;justify-content:space-between;align-items:center}
.jv-actions{width:min(520px,100%)}
.jv-actions ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.jv-actions li{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;font-size:13px;line-height:1.45;color:var(--muted);overflow-wrap:anywhere}
.jv-actions li div{display:flex;justify-content:space-between;gap:8px}
.jv-actions b{color:var(--acc);font-weight:600}
.jv-actions time{font-size:12px}
.jv-actions code{font:12px/1.4 "Cascadia Mono",Consolas,monospace;color:var(--text,#cfe)}
.jv-drawer h2{margin:0;font:600 13px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.3em;text-transform:uppercase;color:var(--acc)}
.jv-drawer label,.jv-drawer fieldset{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;border:0;font-size:14px;color:var(--muted)}
.jv-drawer legend{margin-bottom:8px}
.jv-drawer output{float:right;color:var(--text)}
.jv-drawer select,.jv-drawer label>input:not([type]){height:44px;padding:0 10px;border:1px solid var(--line);border-radius:10px;background:#0a1a22;color:var(--text);font-size:15px}
.jv-drawer input[type=range]{accent-color:var(--acc);height:28px}
.jv-check{flex-direction:row!important;align-items:center;gap:12px!important;min-height:44px;color:var(--text)!important}
.jv-check input{width:20px;height:20px;accent-color:var(--acc)}
.jv-swatches{display:flex;gap:12px}
.jv-swatches button{width:44px;height:44px;border-radius:50%;border:2px solid transparent;background:var(--sw);cursor:pointer;box-shadow:0 0 12px color-mix(in srgb,var(--sw) 50%,transparent)}
.jv-swatches button.on{border-color:#fff}
.jv-reset{height:44px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--muted);cursor:pointer}
.jv-reset:hover{color:var(--text);border-color:var(--acc)}
.jv-tour-scrim{justify-content:center;align-items:center;z-index:20;background:rgba(0,0,0,.6)}
.jv-tour{width:min(560px,calc(100% - 32px));max-height:calc(100% - 48px);overflow-y:auto;gap:12px;padding:24px 28px;font-size:15px;line-height:1.55;color:var(--text)}
.jv-tour h2{margin:0;font:600 15px/1.2 "Cascadia Mono",Consolas,monospace;letter-spacing:.25em;text-transform:uppercase;color:var(--acc)}
.jv-tour p,.jv-tour ul{margin:0;color:var(--muted)}
.jv-tour ul{padding-left:20px;display:flex;flex-direction:column;gap:6px}
.jv-tour b{color:var(--text)}
.jv-tour kbd{padding:1px 6px;border:1px solid var(--line);border-radius:4px;font:12px "Cascadia Mono",Consolas,monospace}
.jv-tour-dots{display:flex;gap:6px}
.jv-tour-dots span{width:24px;height:4px;border-radius:2px;background:var(--line)}
.jv-tour-dots .done{background:color-mix(in srgb,var(--acc) 50%,transparent)}
.jv-tour-dots .on{background:var(--acc)}
.jv-tour-count{color:var(--muted);font-size:12px;letter-spacing:.08em}
.jv-tour-foot{display:flex;gap:10px;margin-top:8px}
.jv-tour-foot span{flex:1}
.jv-tour .jv-reset{padding:0 18px}
.jv-go{border-color:var(--acc)!important;color:var(--text)!important;background:color-mix(in srgb,var(--acc) 18%,transparent)!important}
.jv-go:disabled{opacity:.4;cursor:default}
.jv-skills{margin:0;display:flex;flex-direction:column;gap:8px}
.jv-skills div{display:grid;grid-template-columns:130px 1fr;gap:12px}
.jv-skills dt{color:var(--acc);font:600 12px/1.6 "Cascadia Mono",Consolas,monospace;letter-spacing:.06em;text-transform:uppercase}
.jv-skills dd{margin:0;color:var(--muted);font-size:14px;line-height:1.45}
.jv-skills small{display:block;color:var(--text);font-size:13px}
.jv-voice{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.jv-voice li{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:10px}
.jv-voice li.next{border-color:color-mix(in srgb,var(--acc) 60%,transparent)}
.jv-voice li.rec{border-color:var(--acc);box-shadow:0 0 16px color-mix(in srgb,var(--acc) 35%,transparent)}
.jv-voice li.ok .jv-icon{color:#4ade80}
.jv-voice-line{flex:1;min-width:0;color:var(--text)}
.jv-voice-rec{width:100%;color:var(--acc);animation:jv-blink 1s infinite}
.jv-voice-actions{display:flex;gap:10px}
.jv-voice-status{min-height:1.5em;color:var(--text)!important}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@keyframes jv-rot{to{transform:rotate(360deg)}}
@keyframes jv-blink{50%{opacity:.35}}
@keyframes jv-fade{from{opacity:0}}
@keyframes jv-slide{from{transform:translateX(30px);opacity:0}}
@media (max-width:1023px){
  .jv-stage{flex-direction:column;padding:0 16px;gap:8px}
  .jv-right{display:none}
  .jv-log{position:static;order:2;width:100%;max-height:28vh}
  .jv-core{width:min(70vw,46vh)}
  .jv-clock{display:none}
}
@media (prefers-reduced-motion:reduce){
  .jv-rings g,.jv-dots,.jv-dot{animation:none!important}
  .jv-scrim,.jv-drawer{animation:none}
}
`;
