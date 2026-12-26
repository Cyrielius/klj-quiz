import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowUpRight, Expand, LoaderCircle, LockKeyhole, Wifi, WifiOff } from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { resolvePresentationScreenState } from './presentationState';
import AnnotationLayer from './components/AnnotationLayer';
import { useBeamerViewer } from './lib/useBeamerViewer';
import { encodeSponsors, parseSponsors, preStartSponsorConfig, sponsorPage } from './lib/sponsors';
import { rankTeams, tiebreakWinner, isTiebreakRound, tiebreakAnswer } from './lib/tiebreak';
import PresentationStage from './PresentationStage';
import { keepAwake } from './lib/keepAwake';
import type { Prize } from './lib/ceremony';
import { getPdfPageCount } from './lib/pdf';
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
  screen_override?: string | null;
  screen_bg_color?: string | null;
  screen_text_color?: string | null;
  screen_auto_contrast?: boolean | null;
  presenter_code: string;
  quiz_date: string | null;
  attendance_confirmed?: boolean;
  current_timeline_step?: number;
  quiz_timeline?: { kind?: string; assetId?: string; page?: number; endPage?: number; intervalSeconds?: number; ceremonyPrizes?: Prize[] }[];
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
  const loadedBundleRef = useRef(false);
  const bootstrapRetryRef = useRef<number | undefined>(undefined);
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
    loadedBundleRef.current = true;
    setConnected(true);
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
      loadedBundleRef.current = true;
      setConnected(true);
      setLastUpdated(new Date());
      setError('');
      window.clearTimeout(bootstrapRetryRef.current);
      bootstrapRetryRef.current = undefined;
    } catch {
      // Keep the last good frame on the projector. A transient server outage must
      // not put a technical fetch error over the audience screen.
      if (localStorage.getItem(ACTIVE_PRESENTER_EVENT_KEY) === id) {
        setConnected(false);
        if (!loadedBundleRef.current) {
          setError('De quiz kan momenteel niet worden geladen. Controleer de internetverbinding; er wordt automatisch opnieuw geprobeerd.');
          if (bootstrapRetryRef.current === undefined) {
            bootstrapRetryRef.current = window.setTimeout(() => {
              bootstrapRetryRef.current = undefined;
              if (localStorage.getItem(ACTIVE_PRESENTER_EVENT_KEY) === id) refreshRef.current(id);
            }, 5000);
          }
        } else {
          setError('');
        }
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
  useEffect(() => () => window.clearTimeout(bootstrapRetryRef.current), []);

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
  // The sponsor PDF from the draaiboek. Before the quiz starts it is shown automatically
  // (instead of the waiting screen), as long as no manual screen was chosen.
  const sponsorStep = useMemo(
    () => bundle?.event.quiz_timeline?.find((step) => step.kind === 'sponsors' && step.assetId),
    [bundle?.event.quiz_timeline],
  );
  const sponsorAsset = useMemo(
    () => sponsorStep?.assetId
      ? bundle?.assets.find((asset) => asset.id === sponsorStep.assetId && isPdf(asset.original_name)) ?? null
      : null,
    [bundle?.assets, sponsorStep?.assetId],
  );
  const [sponsorPageCount, setSponsorPageCount] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!sponsorAsset?.signed_url) { setSponsorPageCount(undefined); return; }
    let cancelled = false;
    getPdfPageCount(pdfCacheKey(sponsorAsset), sponsorAsset.signed_url)
      .then((count) => { if (!cancelled) setSponsorPageCount(count); })
      .catch(() => { /* the host fallback still shows the configured range */ });
    return () => { cancelled = true; };
  }, [sponsorAsset?.id, sponsorAsset?.signed_url, sponsorAsset?.storage_path, sponsorAsset?.created_at]);

  // Only PDFs are supported: we draw the page ourselves (pdf.js), so the host's page number is always followed exactly.
  // Sponsors rotate by themselves; the rotation lives here so the host does not have to write to the database all evening.
  const autoSponsor = bundle && sponsorAsset?.signed_url ? preStartSponsorConfig(bundle.event, sponsorPageCount) : null;
  const sponsorCfg = parseSponsors(autoSponsor ? encodeSponsors(autoSponsor.config) : bundle?.event.presentation_message);
  const [sponsorTick, setSponsorTick] = useState(0);
  useEffect(() => {
    if (!sponsorCfg) { setSponsorTick(0); return; }
    const id = window.setInterval(() => setSponsorTick((t) => t + 1), sponsorCfg.seconds * 1000);
    return () => window.clearInterval(id);
  }, [sponsorCfg?.seconds, sponsorCfg?.start, sponsorCfg?.end]);

  const livePageRaw = Math.max(1, Math.floor(Number(bundle?.event.current_slide_index) || 1));
  const livePage = sponsorCfg ? sponsorPage(sponsorCfg, sponsorTick) : livePageRaw;
  const { strokes: drawStrokes, testing: beamerTesting, sendSponsorPage } = useBeamerViewer(bundle?.event.id, (bundle?.event.presentation_mode ?? 'slides') === 'slides' && !sponsorCfg && selectedAsset ? frameKey(selectedAsset.id, bundle?.event.current_slide_index) : '');
  useEffect(() => {
    if (sponsorCfg) sendSponsorPage(livePage);
  }, [sponsorCfg?.seconds, sponsorCfg?.start, sponsorCfg?.end, livePage, sendSponsorPage]);
  const liveIndex = currentRound ? orderedRounds.findIndex((round) => round.id === currentRound.id) + 1 : 0;
  const standings = useMemo(() => {
    if (!bundle) return [];
    const participatingTeams = bundle.event.attendance_confirmed === true
      ? bundle.teams.filter((team) => team.is_present === true)
      : bundle.teams;
    // Points first; a tiebreak question (if any) decides equal points. It never counts as points itself.
    return rankTeams(participatingTeams.map((t) => ({ ...t, id: t.id, name: t.name })), bundle.scores, bundle.rounds)
      .map((r) => ({ ...r, team: r.team as typeof participatingTeams[number], points: r.total }));
  }, [bundle]);
  const tiebreakTeam = useMemo(() => tiebreakWinner(standings), [standings]);
  // The correct answer for the tiebreak question, so the ceremony can reveal it together with the winner.
  const tiebreakCorrect = useMemo(() => tiebreakAnswer(orderedRounds.find((round) => isTiebreakRound(round))), [orderedRounds]);

  // Preload every presentation PDF once. The Blob cache keeps the beamer alive if Wi-Fi drops.
  const [preload, setPreload] = useState({ done: 0, total: 0, failed: 0 });
  const pdfSignature = (bundle?.assets ?? []).filter((a) => isPdf(a.original_name) && a.signed_url).map((a) => pdfCacheKey(a)).join(',');
  useEffect(() => {
    if (!bundle || !pdfSignature) { setPreload({ done: 0, total: 0, failed: 0 }); return; }
    const files = bundle.assets.filter((a) => isPdf(a.original_name) && a.signed_url);
    let cancelled = false;
    setPreload({ done: 0, total: files.length, failed: 0 });
    void (async () => {
      let done = 0;
      let failed = 0;
      for (const file of files) {
        const cached = await preloadAsset(pdfCacheKey(file), file.signed_url as string);
        done += 1;
        if (!cached) failed += 1;
        if (!cancelled) setPreload({ done, total: files.length, failed });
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
    window.clearTimeout(bootstrapRetryRef.current);
    bootstrapRetryRef.current = undefined;
    loadedBundleRef.current = false;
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
      <div className="brand"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><div><strong>KLJ QUIZ</strong></div></div>
      <h1>Beamer</h1>
      <form onSubmit={handleJoin} className="join-form">
        <label htmlFor="presenter-code">Code</label>
        <input id="presenter-code" autoFocus autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} placeholder="Code" maxLength={12} required />
        <button disabled={joining || disconnecting || code.length < 8}>{disconnecting ? <><LoaderCircle className="spin" size={18} /> Loskoppelen…</> : joining ? <><LoaderCircle className="spin" size={18} /> Verbinden…</> : <>Verbinden <ArrowUpRight size={18} /></>}</button>
      </form>
      {error && <div className="error-message">{error}</div>}
      {!isSupabaseConfigured && <div className="setup-hint"><WifiOff size={16} /> Demo</div>}
    </section>
  </main>;

  const presentationMode = bundle.event.presentation_mode ?? 'slides';
  const { showFinale, isBlackout } = resolvePresentationScreenState(bundle.event.status, presentationMode, bundle.event.presentation_message);
  return <main className={`projector ${isBlackout ? 'projector-blackout' : ''} ${fullscreen ? 'projector-fullscreen' : ''} ${fullscreen && idle ? 'projector-idle' : ''}`} onDoubleClick={() => void toggleFullScreen()}>
    <div className="projector-stage">
      <PresentationStage
        event={bundle.event}
        rounds={bundle.rounds}
        selectedAsset={selectedAsset}
        standings={standings}
        pdfCacheKey={selectedAsset ? pdfCacheKey(selectedAsset) : ''}
        sponsorAsset={sponsorAsset}
        sponsorPageCount={sponsorPageCount}
        sponsorPageOverride={livePage}
        waitingTitle={bundle.event.status === 'live' && currentRound ? currentRound.name : 'Klaar'}
        preload={preload}
        pdfOverlay={<AnnotationLayer strokes={drawStrokes} />}
      />
    </div>
    <header className="projector-topbar">
      <div className="projector-event"><span className="live-indicator" /><div><strong>{bundle.event.name}</strong><small>{showFinale ? 'Quiz afgerond' : currentRound ? `Ronde ${liveIndex} van ${orderedRounds.length} · ${currentRound.name}` : 'Presentatiescherm'}</small></div></div>
      <div className="projector-actions"><span className={`connection-state ${connected ? 'is-connected' : ''}`} title={lastUpdated ? `Laatste data-update: ${lastUpdated.toLocaleTimeString('nl-BE')}` : 'Nog geen data-update'}>{connected ? <Wifi size={15} /> : <WifiOff size={15} />} </span><button onClick={() => void toggleFullScreen()} title={fullscreen ? 'Volledig scherm sluiten' : 'Volledig scherm'}><Expand size={16} /> <span>{fullscreen ? 'Venster herstellen' : 'Volledig scherm'}</span></button></div>
    </header>
    <footer className="projector-footer"><div className="round-track">{orderedRounds.map((round, index) => <span key={round.id} className={`round-track-item ${round.id === currentRound?.id ? 'current' : round.round_order < (currentRound?.round_order ?? 0) ? 'past' : ''}`} title={round.name}>{index + 1}</span>)}</div><span className="footer-round-label">{currentRound ? `RONDE ${liveIndex} / ${orderedRounds.length}` : showFinale ? 'BEDANKT!' : 'KLAAR VOOR DE QUIZ'}</span><span className="footer-secure"><LockKeyhole size={13} /> BEAMERMODUS</span></footer>
    {error && <div className="projector-toast" role="status">{error}<button onClick={() => setError('')}>×</button></div>}
    {beamerTesting && <div className="beamer-test" role="status"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><h1>✓ Beamer verbonden</h1><p>De quizmaster ziet dat dit scherm werkt.</p><div className="test-bars"><i /><i /><i /><i /><i /><i /></div></div>}
    {!awake && <div className="awake-hint">Klik ergens op dit scherm om het scherm wakker te houden</div>}
  </main>;
}
