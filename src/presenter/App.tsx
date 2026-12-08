import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowUpRight, CheckCircle2, Expand, LoaderCircle, LockKeyhole, MonitorPlay, Trophy, Wifi, WifiOff } from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { resolvePresentationScreenState } from './presentationState';
import PdfViewer from './components/PdfViewer';
import AnnotationLayer from './components/AnnotationLayer';
import { useBeamerViewer } from './lib/useBeamerViewer';
import CeremonyScreen from './components/CeremonyScreen';
import { parseCeremony } from './lib/ceremony';
import { parseSponsors, parseStandings, sponsorPage } from './lib/sponsors';
import StandingsScreen from './components/StandingsScreen';
import ZuipbekerScreen from './components/ZuipbekerScreen';
import { parseZuipbeker, formatEuro } from '../lib/zuipbeker';
import { rankTeams } from './lib/tiebreak';
import { keepAwake } from './lib/keepAwake';
import type { Prize } from './lib/ceremony';
import { frameKey } from './lib/drawing';
import { preloadAsset } from './lib/assetCache';

type EventStatus = 'setup' | 'live' | 'finished';
interface QuizEvent {
  id: string;
  name: string;
  status: EventStatus;
  current_round_id: string | null;
  current_asset_id: string | null;
  current_slide_index?: number;
  presentation_mode?: 'slides' | 'black' | 'standings' | 'waiting' | 'message';
  presentation_message?: string;
  presenter_code: string;
  quiz_date: string | null;
  attendance_confirmed?: boolean;
}
interface QuizRound { id: string; event_id: string; name: string; description: string; max_points: number; round_order: number }
interface QuizAsset { id: string; event_id: string; round_id: string | null; original_name: string; storage_path: string; mime_type: string; created_at: string; signed_url?: string; load_error?: string }
interface QuizTeam { id: string; name: string; team_number: number; is_present: boolean }
interface QuizScore { id: string; team_id: string; round_id: string; points: number }
interface PresenterBundle { event: QuizEvent; rounds: QuizRound[]; assets: QuizAsset[]; teams: QuizTeam[]; scores: QuizScore[] }

const ACTIVE_PRESENTER_EVENT_KEY = 'klj-quiz-presenter-event-v1';
const SIGNED_URL_REFRESH_MS = 3.5 * 60 * 60 * 1000;
const signedUrlCache = new Map<string, { url: string; createdAt: number }>();
const normalizeCode = (code: string) => code.toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9]/g, '').slice(0, 12);
const isPdf = (fileName: string) => /\.pdf$/i.test(fileName);
/** Cache key tied to the file itself, so a replaced PDF never shows the old cached pages. */
const pdfCacheKey = (asset: { id: string; storage_path?: string; created_at?: string }) => `${asset.id}|${asset.storage_path ?? ''}|${asset.created_at ?? ''}`;
const formatPoints = (rawValue: number) => { const value = Number(rawValue); if (!Number.isFinite(value)) return '0'; return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '').replace('.', ','); };

function FileWarningIcon() { return <div className="file-warning-icon"><WifiOff size={28} /></div>; }

export default function App() {
  const queryCode = normalizeCode(new URLSearchParams(window.location.search).get('code') ?? '');
  const [code, setCode] = useState(queryCode);
  const [bundle, setBundle] = useState<PresenterBundle | null>(null);
  const [eventId, setEventId] = useState('');
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const refreshInProgressRef = useRef(false);
  const refreshQueuedRef = useRef<string | null>(null);
  const refreshRef = useRef<(id: string) => void>(() => undefined);
  const disconnectRef = useRef<() => Promise<void>>(async () => undefined);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadBundle = useCallback(async (id: string): Promise<PresenterBundle> => {
    if (!supabase) throw new Error('Supabase is nog niet ingesteld op deze Vercel-site.');
    const [eventRes, teamsRes, roundsRes, scoresRes, assetsRes] = await Promise.all([
      supabase.from('quiz_events').select('*').eq('id', id).single(),
      supabase.from('quiz_teams').select('id,name,team_number,is_present').eq('event_id', id).order('team_number'),
      supabase.from('quiz_rounds').select('*').eq('event_id', id).order('round_order'),
      supabase.from('quiz_scores').select('id,team_id,round_id,points').eq('event_id', id),
      supabase.from('quiz_assets').select('*').eq('event_id', id).order('created_at', { ascending: false }),
    ]);
    for (const result of [eventRes, teamsRes, roundsRes, scoresRes, assetsRes]) {
      if (result.error) throw result.error;
    }
    const assets: QuizAsset[] = await Promise.all(((assetsRes.data ?? []) as QuizAsset[]).map(async (asset) => {
      const cached = signedUrlCache.get(asset.storage_path);
      if (cached && Date.now() - cached.createdAt < SIGNED_URL_REFRESH_MS) return { ...asset, signed_url: cached.url };
      const { data, error: signedError } = await supabase!.storage.from('quiz-presentations').createSignedUrl(asset.storage_path, 60 * 60 * 4);
      if (signedError) return { ...asset, load_error: signedError.message };
      if (data?.signedUrl) signedUrlCache.set(asset.storage_path, { url: data.signedUrl, createdAt: Date.now() });
      return { ...asset, signed_url: data?.signedUrl, load_error: undefined };
    }));
    return {
      event: eventRes.data as QuizEvent,
      teams: (teamsRes.data ?? []) as QuizTeam[],
      rounds: (roundsRes.data ?? []) as QuizRound[],
      scores: (scoresRes.data ?? []) as QuizScore[],
      assets,
    };
  }, []);

  const openByCode = useCallback(async (inputCode: string) => {
    if (!supabase) throw new Error('Voeg eerst VITE_SUPABASE_URL en VITE_SUPABASE_ANON_KEY toe in Vercel.');
    const cleanCode = normalizeCode(inputCode);
    if (cleanCode.length < 8) throw new Error('Een beamer-code telt minstens 8 tekens.');
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session) {
      const { error: authError } = await supabase!.auth.signInAnonymously();
      if (authError) throw new Error(`Anonieme beamer-toegang is niet beschikbaar. Controleer Supabase Authentication. (${authError.message})`);
    }
    const { data, error: joinError } = await supabase.rpc('join_quiz_presentation_by_code', { p_presenter_code: cleanCode });
    if (joinError) throw joinError;
    if (!data) throw new Error('Geen quiz gevonden met deze beamer-code, of er waren te veel pogingen. Controleer de code en probeer na 10 minuten opnieuw.');
    const id = String(data);
    const loaded = await loadBundle(id);
    localStorage.setItem(ACTIVE_PRESENTER_EVENT_KEY, id);
    setEventId(id);
    setBundle(loaded);
    setError('');
    setLastUpdated(new Date());
    return id;
  }, [loadBundle]);

  const refresh = useCallback(async (id: string) => {
    // Prevent overlapping queries when several Realtime rows change at once.
    // If one comes in during a fetch, run one more fetch afterwards.
    if (refreshInProgressRef.current) {
      refreshQueuedRef.current = id;
      return;
    }
    refreshInProgressRef.current = true;
    try {
      const fresh = await loadBundle(id);
      // Ignore a late response from a quiz that was already logged out of.
      if (localStorage.getItem(ACTIVE_PRESENTER_EVENT_KEY) !== id) return;
      setBundle(fresh);
      setLastUpdated(new Date());
      setError('');
    } catch (e) {
      // A late error from a disconnected quiz must not overwrite the join screen.
      if (localStorage.getItem(ACTIVE_PRESENTER_EVENT_KEY) === id) {
        setError(e instanceof Error ? e.message : 'Quizgegevens konden niet worden geladen. Automatisch opnieuw proberen…');
      }
    } finally {
      if (localStorage.getItem(ACTIVE_PRESENTER_EVENT_KEY) === id) setLoading(false);
      refreshInProgressRef.current = false;
      const queuedId = refreshQueuedRef.current;
      refreshQueuedRef.current = null;
      if (queuedId && localStorage.getItem(ACTIVE_PRESENTER_EVENT_KEY) === queuedId) {
        window.setTimeout(() => refreshRef.current(queuedId), 250);
      }
    }
  }, [loadBundle]);
  useEffect(() => { refreshRef.current = (id) => { void refresh(id); }; }, [refresh]);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      if (!isSupabaseConfigured || !supabase) {
        setError('Deze site moet dezelfde Supabase-URL en publieke anon/publishable key gebruiken als de hostwebsite.');
        setLoading(false);
        return;
      }
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session) {
          const { error: authError } = await supabase!.auth.signInAnonymously();
          if (authError) throw new Error(`Anonieme toegang is niet actief in Supabase. (${authError.message})`);
        }
        if (!mounted) return;
        const codeFromUrl = normalizeCode(new URLSearchParams(window.location.search).get('code') ?? '');
        const savedId = localStorage.getItem(ACTIVE_PRESENTER_EVENT_KEY) ?? '';
        if (codeFromUrl) {
          localStorage.removeItem(ACTIVE_PRESENTER_EVENT_KEY);
          setJoining(true);
          const id = await openByCode(codeFromUrl);
          if (!mounted) return;
          setEventId(id);
          setCode(codeFromUrl);
          window.history.replaceState({}, '', window.location.pathname);
          setJoining(false);
          setLoading(false);
        } else if (savedId) {
          setEventId(savedId);
          await refresh(savedId);
        } else {
          setLoading(false);
        }
      } catch (e) {
        if (!mounted) return;
        setError(e instanceof Error ? e.message : 'Verbinden is mislukt.');
        setBundle(null);
        setEventId('');
        localStorage.removeItem(ACTIVE_PRESENTER_EVENT_KEY);
        // Avoid retrying a bad code automatically on every page reload.
        if (new URLSearchParams(window.location.search).has('code')) window.history.replaceState({}, '', window.location.pathname);
        setLoading(false);
        setJoining(false);
      }
    }
    void bootstrap();
    return () => { mounted = false; };
  }, [openByCode, refresh]);

  useEffect(() => {
    if (!supabase || !eventId || !bundle) return;
    let debounceTimer: number | undefined;
    let statusRetryTimer: number | undefined;
    const refreshData = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => { void refresh(eventId); }, 180);
    };
    const channel = supabase.channel(`quiz-projector-${eventId}`, { config: { private: true } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_events', filter: `id=eq.${eventId}` }, refreshData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_teams', filter: `event_id=eq.${eventId}` }, refreshData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_rounds', filter: `event_id=eq.${eventId}` }, refreshData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_scores', filter: `event_id=eq.${eventId}` }, refreshData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_assets', filter: `event_id=eq.${eventId}` }, refreshData)
      .subscribe((status) => {
        const isSubscribed = status === 'SUBSCRIBED';
        setConnected(isSubscribed);
        if (!isSubscribed && status !== 'CLOSED') {
          // Supabase reconnects the socket; the polling fallback below keeps data fresh meanwhile.
          if (statusRetryTimer) window.clearTimeout(statusRetryTimer);
          statusRetryTimer = window.setTimeout(() => { void refresh(eventId); }, 1500);
        }
      });

    // Polling fallback: Realtime is the fast path; polling makes the screen recover
    // from sleeping laptops, dropped Wi-Fi, temporarily blocked WebSockets, and token refresh.
    const pollTimer = window.setInterval(() => { void refresh(eventId); }, 10_000);
    const handleOnline = () => { void refresh(eventId); };
    const handleVisibility = () => { if (document.visibilityState === 'visible') void refresh(eventId); };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      if (statusRetryTimer) window.clearTimeout(statusRetryTimer);
      window.clearInterval(pollTimer);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      void supabase!.removeChannel(channel);
    };
  }, [eventId, Boolean(bundle), refresh]);

  async function handleJoin(e: FormEvent) {
    e.preventDefault();
    setJoining(true);
    setLoading(true);
    setError('');
    try {
      const id = await openByCode(code);
      setEventId(id);
      // Keep the URL without a code after joining; the browser remembers the session.
      window.history.replaceState({}, '', window.location.pathname);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Beamer-code kon niet worden geopend.');
      setBundle(null);
    } finally { setJoining(false); setLoading(false); }
  }

  const orderedRounds = useMemo(() => [...(bundle?.rounds ?? [])].sort((a, b) => a.round_order - b.round_order), [bundle?.rounds]);
  const currentRound = orderedRounds.find((round) => round.id === bundle?.event.current_round_id) ?? null;
  const selectedAsset = useMemo(() => {
    if (!bundle) return null;
    const presentationAssets = bundle.assets.filter((asset) => /\.(pdf|pptx?)$/i.test(asset.original_name));
    const explicit = bundle.event.current_asset_id
      ? presentationAssets.find((asset) => asset.id === bundle.event.current_asset_id)
      : undefined;
    // Only the host's explicit current_asset_id is a publish command. Never
    // infer the projector's content from the first uploaded file or active round.
    return explicit ?? null;
  }, [bundle]);
  // Only PDFs are supported: we draw the page ourselves (pdf.js), so the host's page number is always followed exactly.
  const viewerUrl = selectedAsset && isPdf(selectedAsset.original_name) ? (selectedAsset.signed_url ?? '') : '';
  // Sponsors rotate by themselves; the rotation lives here so the host does not have to write to the database all evening.
  const sponsorCfg = parseSponsors(bundle?.event.presentation_message);
  const [sponsorTick, setSponsorTick] = useState(0);
  useEffect(() => {
    if (!sponsorCfg) { setSponsorTick(0); return; }
    const id = window.setInterval(() => setSponsorTick((t) => t + 1), sponsorCfg.seconds * 1000);
    return () => window.clearInterval(id);
  }, [sponsorCfg?.seconds, sponsorCfg?.start, sponsorCfg?.end]);

  const livePageRaw = Math.max(1, Math.floor(Number(bundle?.event.current_slide_index) || 1));
  const livePage = sponsorCfg ? sponsorPage(sponsorCfg, sponsorTick) : livePageRaw;
  const { strokes: drawStrokes, testing: beamerTesting } = useBeamerViewer(bundle?.event.id, (bundle?.event.presentation_mode ?? 'slides') === 'slides' && !parseSponsors(bundle?.event.presentation_message) && selectedAsset ? frameKey(selectedAsset.id, bundle?.event.current_slide_index) : '');
  const liveIndex = currentRound ? orderedRounds.findIndex((round) => round.id === currentRound.id) + 1 : 0;
  const standings = useMemo(() => {
    if (!bundle) return [];
    const participatingTeams = bundle.event.attendance_confirmed === true
      ? bundle.teams.filter((team) => team.is_present === true)
      : bundle.teams;
    // Points first; a tiebreak question (if any) decides equal points. It never counts as points itself.
    return rankTeams(participatingTeams.map((t) => ({ ...t, id: t.id, name: t.name })), bundle.scores, bundle.rounds)
      .map((r) => ({ team: r.team as typeof participatingTeams[number], points: r.total }));
  }, [bundle]);

  // Preload every presentation PDF once. The Blob cache keeps the beamer alive if Wi-Fi drops.
  const [preload, setPreload] = useState({ done: 0, total: 0 });
  const pdfSignature = (bundle?.assets ?? []).filter((a) => isPdf(a.original_name) && a.signed_url).map((a) => pdfCacheKey(a)).join(',');
  useEffect(() => {
    if (!bundle || !pdfSignature) { setPreload({ done: 0, total: 0 }); return; }
    const files = bundle.assets.filter((a) => isPdf(a.original_name) && a.signed_url);
    let cancelled = false;
    setPreload({ done: 0, total: files.length });
    void (async () => {
      let done = 0;
      for (const file of files) {
        await preloadAsset(pdfCacheKey(file), file.signed_url as string);
        done += 1;
        if (!cancelled) setPreload({ done, total: files.length });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle?.event.id, pdfSignature]);

  // Keep the screen on: one click anywhere on the beamer page is enough (browsers do not allow it without one).
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    if (awake) return;
    const activate = () => { void keepAwake().then(() => setAwake(true)); };
    window.addEventListener('pointerdown', activate, { once: true });
    window.addEventListener('keydown', activate, { once: true });
    return () => { window.removeEventListener('pointerdown', activate); window.removeEventListener('keydown', activate); };
  }, [awake]);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFullscreen);
    syncFullscreen();
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  // In full screen only the quiz is visible: no bars, no text around it, and the mouse pointer hides itself.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!fullscreen) { setIdle(false); return; }
    let timer: number | undefined;
    const wake = () => { setIdle(false); window.clearTimeout(timer); timer = window.setTimeout(() => setIdle(true), 2500); };
    wake();
    window.addEventListener('mousemove', wake);
    return () => { window.clearTimeout(timer); window.removeEventListener('mousemove', wake); };
  }, [fullscreen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'))) return;
      if (e.key === 'f' || e.key === 'F') void toggleFullScreen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggleFullScreen() {
    const root = document.documentElement;
    try {
      if (!document.fullscreenElement) {
        await root.requestFullscreen();
        setFullscreen(true);
      } else {
        await document.exitFullscreen();
        setFullscreen(false);
      }
    } catch {
      setError('Volledig scherm kon niet automatisch worden geopend. Gebruik F11 of de browserknop.');
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    localStorage.removeItem(ACTIVE_PRESENTER_EVENT_KEY);
    setBundle(null);
    setEventId('');
    setCode('');
    setError('');
    setConnected(false);
    setLoading(false);
    refreshQueuedRef.current = null;
    window.history.replaceState({}, '', window.location.pathname);
    // Sign out locally only. A fresh anonymous session is created only when the next valid code is submitted.
    if (supabase) {
      try {
        const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
        if (signOutError) throw signOutError;
      } catch (e) {
        setError(`De beamer is losgekoppeld, maar de lokale aanmelding kon niet volledig worden gewist. Herlaad deze pagina. ${e instanceof Error ? e.message : ''}`);
      }
    }
    setDisconnecting(false);
  }

  disconnectRef.current = disconnect;

  // Hidden recovery: hold Escape for 2 seconds to leave the projector without showing a logout button.
  useEffect(() => {
    if (!bundle) return;
    let timer: number | undefined;
    let fired = false;
    const clearHold = () => { if (timer !== undefined) window.clearTimeout(timer); timer = undefined; };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || timer !== undefined) return;
      fired = false;
      timer = window.setTimeout(() => { fired = true; void disconnectRef.current(); }, 2000);
    };
    const keyUp = (event: KeyboardEvent) => { if (event.key === 'Escape' && !fired) clearHold(); };
    const onBlur = () => clearHold();
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', onBlur);
    return () => { clearHold(); window.removeEventListener('keydown', keyDown); window.removeEventListener('keyup', keyUp); window.removeEventListener('blur', onBlur); };
  }, [Boolean(bundle)]);

  if (loading && !bundle) return <div className="projector-loading"><div className="loader-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><LoaderCircle size={26} className="spin" /><p>Verbinden met de quiz…</p></div>;

  if (!bundle) return <main className="join-screen">
    <div className="join-orb join-orb-one" /><div className="join-orb join-orb-two" />
    <section className="join-card">
      <div className="brand"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><div><strong>KLJ QUIZ</strong><small>LIVE PRESENTATIE</small></div></div>
      <div className="join-kicker"><LockKeyhole size={14} /> ALLEEN PRESENTATIE · GEEN BEDIENING</div>
      <h1>Het grote scherm.<br /><span>De juiste quiz.</span></h1>
      <p className="join-intro">Verbind dit scherm met de quiz van de organisator. De presentatie volgt daarna live, zonder toegang tot de bediening of puntentelling.</p>
      <form onSubmit={handleJoin} className="join-form">
        <label htmlFor="presenter-code">Beamer-code</label>
        <input id="presenter-code" autoFocus autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} placeholder="BV. 9D3K7M2QX5" maxLength={12} required />
        <button disabled={joining || disconnecting || code.length < 8}>{disconnecting ? <><LoaderCircle className="spin" size={18} /> Loskoppelen…</> : joining ? <><LoaderCircle className="spin" size={18} /> Verbinden…</> : <>Verbind met presentatie <ArrowUpRight size={18} /></>}</button>
      </form>
      {error && <div className="error-message">{error}</div>}
      {!isSupabaseConfigured && <div className="setup-hint"><WifiOff size={16} /> Configureer dezelfde twee Supabase-variabelen in Vercel als op de hostsite.</div>}
      <div className="join-foot"><CheckCircle2 size={15} /> De beamer krijgt alleen leesrechten.</div>
    </section>
    <div className="join-corner-note">KLJ QUIZ SUITE <span>·</span> PROJECTOR</div>
  </main>;

  const presentationMode = bundle.event.presentation_mode ?? 'slides';
  // Keep the projector's display-state rules pure and testable. The finished
  // screen is the default final scoreboard, not an unbreakable UI overlay.
  const { showFinale, isBlackout, isLiveStandings, isMessageScreen, shouldShowSlides } =
    resolvePresentationScreenState(bundle.event.status, presentationMode, bundle.event.presentation_message);
  const audienceMessage = bundle.event.presentation_message || (presentationMode === 'waiting' ? 'PAUZE' : 'NU INDIENEN AUB');
  const missingAssetReference = shouldShowSlides && Boolean(bundle.event.current_asset_id) && !selectedAsset;
  const assetNeedsHelp = shouldShowSlides && (missingAssetReference || (Boolean(selectedAsset) && !selectedAsset?.signed_url));
  const standingsMode = parseStandings(bundle.event.presentation_message);
  const zuipbeker = parseZuipbeker(bundle.event.presentation_message);
  const ceremony = bundle.event.status !== 'finished' && presentationMode === 'standings' ? parseCeremony(bundle.event.presentation_message) : null;
  const ceremonyPrizes = ((bundle.event as unknown as { quiz_timeline?: { ceremonyPrizes?: Prize[] }[]; current_timeline_step?: number }).quiz_timeline ?? [])[Number((bundle.event as unknown as { current_timeline_step?: number }).current_timeline_step ?? -1)]?.ceremonyPrizes;
  const hasDisplay = Boolean(viewerUrl) && shouldShowSlides && !assetNeedsHelp;
  return <main className={`projector ${isBlackout ? 'projector-blackout' : ''} ${fullscreen ? 'projector-fullscreen' : ''} ${fullscreen && idle ? 'projector-idle' : ''}`} onDoubleClick={() => void toggleFullScreen()}>
    <div className="projector-stage">
      {isBlackout ? <section className="blackout-screen" aria-label="Zwart scherm" /> : zuipbeker && presentationMode === 'standings' ? <ZuipbekerScreen title={zuipbeker.title} rows={zuipbeker.rows} format={formatEuro} /> : ceremony ? <CeremonyScreen standings={standings.map((r) => ({ id: r.team.id, name: r.team.name, points: r.points }))} cfg={ceremony.cfg} k={ceremony.k} eventName={bundle.event.name} format={formatPoints} prizes={ceremonyPrizes} /> : isLiveStandings ? <StandingsScreen rows={standings.map((r) => ({ id: r.team.id, name: r.team.name, points: r.points }))} mode={standingsMode} title="De tussenstand" subtitle={bundle.event.name} format={formatPoints} /> : showFinale ? <StandingsScreen rows={standings.map((r) => ({ id: r.team.id, name: r.team.name, points: r.points }))} mode="full" final title="Eindstand" subtitle={bundle.event.name} format={formatPoints} /> : isMessageScreen ? <section className="audience-message-screen"><div className="audience-message-kicker">KLJ QUIZ · QUIZMASTER</div><h1>{audienceMessage}</h1><p>{presentationMode === 'message' ? 'Gelieve jullie antwoordblad in te dienen.' : 'De quiz wordt hervat wanneer de quizmaster verdergaat.'}</p></section> : hasDisplay ? <PdfViewer cacheKey={pdfCacheKey(selectedAsset!)} url={viewerUrl} page={livePage} background="#000" className="slide-frame"><AnnotationLayer strokes={drawStrokes} /></PdfViewer> : assetNeedsHelp ? <section className="presentation-load-error"><FileWarningIcon /><h1>Presentatie niet geladen</h1><p>{missingAssetReference ? 'De host verwijst naar een presentatie die niet meer in de bestandenlijst staat. Kies op de host opnieuw een bestaand bestand en toon het opnieuw.' : selectedAsset?.load_error ? `De beamer kan het bestand niet openen: ${selectedAsset.load_error}` : 'Het bestand is geselecteerd, maar er kon geen tijdelijke leeslink worden gemaakt.'}</p><p>Controleer of het bestand nog in de privébucket quiz-presentations staat en voer de Supabase-setup uit als de kolommen of toegangsregels gewijzigd zijn.</p></section> : <section className="waiting-screen">
        <div className="waiting-grid" /><div className="waiting-brand"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><span>KLJ QUIZ</span></div>
        <div className="waiting-center"><div className="waiting-rings"><MonitorPlay size={43} strokeWidth={1.4} /></div><div className="waiting-kicker">HET SCHERM IS VERBONDEN</div><h1>{bundle.event.status === 'live' && currentRound ? currentRound.name : 'We zijn er bijna.'}</h1><p>{bundle.event.status === 'live' && currentRound ? currentRound.description || 'De quizmaster heeft deze ronde gestart.' : 'De quizmaster kan de eerste presentatie of ronde op elk moment live zetten.'}</p><div className="waiting-progress"><span className="progress-dot active" /><span className="progress-line" /><span className="progress-dot" /><span className="progress-line" /><span className="progress-dot" /></div>{preload.total > 0 && preload.done < preload.total && <div className="waiting-preload"><LoaderCircle size={14} className="spin" /> Presentatie voorbereiden… {preload.done}/{preload.total}</div>}</div>
        <div className="waiting-bottom"><span>ALLEEN LIVE PRESENTATIE</span><span>WACHT OP DE QUIZMASTER</span></div>
      </section>}
    </div>
    <header className="projector-topbar">
      <div className="projector-event"><span className="live-indicator" /><div><strong>{bundle.event.name}</strong><small>{showFinale ? 'Quiz afgerond' : currentRound ? `Ronde ${liveIndex} van ${orderedRounds.length} · ${currentRound.name}` : 'Presentatiescherm'}</small></div></div>
      <div className="projector-actions"><span className={`connection-state ${connected ? 'is-connected' : ''}`} title={lastUpdated ? `Laatste data-update: ${lastUpdated.toLocaleTimeString('nl-BE')}` : 'Nog geen data-update'}>{connected ? <Wifi size={15} /> : <WifiOff size={15} />} {connected ? 'LIVE VERBONDEN' : 'AUTOMATISCH HERSTEL…'}</span><button onClick={() => void toggleFullScreen()} title={fullscreen ? 'Volledig scherm sluiten' : 'Volledig scherm'}><Expand size={16} /> <span>{fullscreen ? 'Venster herstellen' : 'Volledig scherm'}</span></button></div>
    </header>
    <footer className="projector-footer"><div className="round-track">{orderedRounds.map((round, index) => <span key={round.id} className={`round-track-item ${round.id === currentRound?.id ? 'current' : round.round_order < (currentRound?.round_order ?? 0) ? 'past' : ''}`} title={round.name}>{index + 1}</span>)}</div><span className="footer-round-label">{currentRound ? `RONDE ${liveIndex} / ${orderedRounds.length}` : showFinale ? 'BEDANKT!' : 'KLAAR VOOR DE QUIZ'}</span><span className="footer-secure"><LockKeyhole size={13} /> BEAMERMODUS</span></footer>
    {error && <div className="projector-toast" role="status">{error}<button onClick={() => setError('')}>×</button></div>}
    {beamerTesting && <div className="beamer-test" role="status"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><h1>✓ Beamer verbonden</h1><p>De quizmaster ziet dat dit scherm werkt.</p><div className="test-bars"><i /><i /><i /><i /><i /><i /></div></div>}
    {!awake && <div className="awake-hint">Klik ergens op dit scherm om het scherm wakker te houden</div>}
  </main>;
}
