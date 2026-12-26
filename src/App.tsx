import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ClipboardList, LayoutDashboard, ListChecks, Menu, Presentation, RadioTower, Settings, Trophy, Upload, Users, X, LogOut, RefreshCw } from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { isValidPointsInput, isValidPointsValue, parsePointsInput } from './lib/pointsInput';
import { buildFrames, checkTimeline, withNote, cursorAfterRemoval, findFrameIndex, newStepId, nextFrame, previousFrame, remapTimeline, stepPageRange, isZuipbekerStep, isPauseStep, isSubmissionStep } from './lib/timeline';
import type { Frame } from './lib/timeline';
import { encodeDirectOverlay, parseDirectOverlay } from './lib/direct';
import { getPdfPageCount, forgetPdf } from './lib/pdf';
import type { ParsedRoundSpec } from './lib/importExport';
import { frameKey } from './lib/drawing';
import { encodeSponsors, encodeStandings, parseSponsors, preStartSponsorConfig } from './lib/sponsors';
import type { StandingsMode } from './lib/sponsors';
import { isTiebreakRound, tiebreakDescription } from './lib/tiebreak';
import { errorText } from './lib/errors';
import { keepAwake, onAwakeChange } from './lib/keepAwake';
import { ceremonyConfigForRevealAll, ceremonyConfigOf, ceremonyEvents, encodeCeremony, encodeTiebreakAnnouncement, encodeTiebreakCard } from './lib/ceremony';
import { useBeamerLive } from './lib/useBeamerLive';
import {
  ACTIVE_EVENT_KEY, STORAGE_KEY, audioMimeType, blankBundle, cleanFileName, fmtPoints, isAudioAsset, isPdfAsset, keyScore,
  loadBundle, makeDemoBundle, makeSessionCode, normalizeQuizEvent, readDemoBundle, roundName, scoreFor, signedUrlCache, standings,
} from './lib/helpers';
import type { Asset, Bundle, EventStatus, MemberRole, PresentationMode, QuizEvent, Round, Score, Tab, Team, TimelineStep } from './types';
import { AnonymousAuthScreen, LoadingScreen } from './components/common';
import { useConfirm } from './components/ConfirmDialog';
import { HostCreatePanel, LOGIN_ROLE_LABEL, RoleLoginScreen, RolePickerScreen } from './components/LoginScreens';
import type { LoginRole } from './components/LoginScreens';
import { NightScoresView } from './views/NightScoresView';
import { NightAttendanceView } from './views/NightAttendanceView';
import { ZuipbekerView } from './views/ZuipbekerView';
import { encodeZuipbeker, parseZuipbeker, zuipbekerRankBy, zuipbekerRanking } from './lib/zuipbeker';
import { enqueue as enqueueOffline, flushOutbox, isNetworkError, outboxCount, outboxErrorCount } from './lib/outbox';
import type { ZuipbekerRow } from './lib/zuipbeker';
import type { ZuipbekerData } from './types';
import { SetupView } from './views/SetupView';
import { TeamsView } from './views/TeamsView';
import { RoundsView } from './views/RoundsView';
import { FilesView } from './views/FilesView';
import { PlanView } from './views/PlanView';
import { LiveView } from './views/LiveView';
import { ScoringView } from './views/ScoringView';
import { SettingsView } from './views/SettingsView';
import { SponsorsView } from './views/SponsorsView';
import { PrizesView } from './views/PrizesView';
import { TiebreakView } from './views/TiebreakView';
import type { StepChange } from './views/TiebreakView';

const ROLE_KEY = 'klj-quiz-role-v2';
const isHostRole = (value: MemberRole | null) => value === 'owner' || value === 'collaborator';

const LOGIN_ROLES: LoginRole[] = ['host', 'operator', 'scores', 'attendance', 'presenter'];
const ROLE_OF_LOGIN: Record<LoginRole, MemberRole> = {
  host: 'owner',
  operator: 'operator',
  scores: 'scores',
  attendance: 'attendance',
  presenter: 'presenter',
};
const roleMatchesLogin = (wanted: LoginRole, actual: MemberRole) =>
  wanted === 'host' ? actual === 'owner' || actual === 'collaborator' : actual === ROLE_OF_LOGIN[wanted];
// A higher role may open a lower role's screen in the same browser (e.g. the host
// testing the attendance or scores screen). The database keeps the higher rights,
// so nothing breaks; entering the host code again switches back.
const roleCoversLogin = (actual: MemberRole, wanted: LoginRole) =>
  actual === 'owner' || actual === 'collaborator'
    ? true
    : actual === 'operator'
      ? wanted === 'operator' || wanted === 'scores' || wanted === 'attendance'
      : actual === ROLE_OF_LOGIN[wanted];
const loginRoleOf = (actual: MemberRole): LoginRole =>
  actual === 'owner' || actual === 'collaborator' ? 'host' : actual;

function readLoginParams(): { role: LoginRole | null; code: string } {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawRole = (params.get('rol') ?? '').toLowerCase();
    const role = (LOGIN_ROLES as string[]).includes(rawRole) ? rawRole as LoginRole : null;
    return { role, code: (params.get('code') ?? '').toUpperCase().replace(/\s+/g, '').slice(0, 12) };
  } catch {
    return { role: null, code: '' };
  }
}

export default function App() {
  const confirm = useConfirm();
  const [bundle, setBundle] = useState<Bundle>(() => isSupabaseConfigured ? blankBundle() : readDemoBundle());
  const [authSession, setAuthSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured);
  const [dataLoading, setDataLoading] = useState(isSupabaseConfigured);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [sessionCodeInput, setSessionCodeInput] = useState(() => readLoginParams().code);
  const [pendingRole, setPendingRole] = useState<LoginRole | null>(() => readLoginParams().role);
  const [hostCreateOpen, setHostCreateOpen] = useState(false);
  const [joiningSession, setJoiningSession] = useState(false);
  const [presenterLoginCode, setPresenterLoginCode] = useState('');
  const [authError, setAuthError] = useState('');
  const [role, setRole] = useState<MemberRole | null>(() => {
    try {
      const raw = localStorage.getItem(ROLE_KEY);
      return raw && ['owner','collaborator','operator','scores','attendance','presenter'].includes(raw) ? raw as MemberRole : null;
    } catch { return null; }
  });
  const roleRef = useRef<MemberRole | null>(role);
  roleRef.current = role;
  const [outboxPending, setOutboxPending] = useState(0);
  const [outboxFailures, setOutboxFailures] = useState(0);
  const lastOutboxErrorRef = useRef('');
  const [eventName, setEventName] = useState('KLJ Quiz');
  const [tab, setTab] = useState<Tab>('dashboard');
  const [teamMode, setTeamMode] = useState<'roster' | 'attendance'>('roster');
  const [mobileNav, setMobileNav] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' | 'info' } | null>(null);
  const [selectedRoundId, setSelectedRoundId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamContact, setTeamContact] = useState('');
  const [bulkTeamsOpen, setBulkTeamsOpen] = useState(false);
  const [bulkTeamsText, setBulkTeamsText] = useState('');
  const [roundNameInput, setRoundNameInput] = useState('');
  const [roundDescriptionInput, setRoundDescriptionInput] = useState('');
  const [roundMaxInput, setRoundMaxInput] = useState('10');
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, string>>({});
  const [savingScores, setSavingScores] = useState(false);
  const scoreSaveInProgressRef = useRef<Set<string>>(new Set());
  const [teamEditId, setTeamEditId] = useState<string | null>(null);
  const [teamEditName, setTeamEditName] = useState('');
  const [roundEditDrafts, setRoundEditDrafts] = useState<Record<string, Partial<Round>>>({});
  const [uploading, setUploading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const [pendingNav, setPendingNav] = useState(0);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const bundleRef = useRef<Bundle>(bundle);
  bundleRef.current = bundle;
  const pageCountsRef = useRef<Record<string, number>>({});
  pageCountsRef.current = pageCounts;
  const participantCountRef = useRef(0);
  const pageCountPending = useRef<Set<string>>(new Set());
  const navQueueRef = useRef<Promise<void>>(Promise.resolve());

  const autoJoinRef = useRef('');
  const logoutInProgressRef = useRef(false);
  const reloadInProgressRef = useRef(false);
  /** Counts local writes (saved scores, ...). A reload that started before a local write is stale and must not overwrite it. */
  const localMutationRef = useRef(0);
  const queuedReloadRef = useRef<{ preferredEventId?: string; silent: boolean } | null>(null);
  const reloadWaitersRef = useRef<Array<(loaded: boolean) => void>>([]);

  useEffect(() => () => {
    const player = audioPlayerRef.current;
    if (player) {
      player.pause();
      player.removeAttribute('src');
      player.load();
      audioPlayerRef.current = null;
    }
  }, []);

  const noticeFn = useCallback((text: string, kind: 'success' | 'error' | 'info' = 'success') => {
    setNotice({ text, kind });
    window.setTimeout(() => setNotice((current) => current?.text === text ? null : current), 4500);
  }, []);

  const refreshOutboxStatus = useCallback(() => {
    setOutboxPending(outboxCount());
    setOutboxFailures(outboxErrorCount());
  }, []);

  const presenterHref = useCallback((code: string) => {
    const base = import.meta.env.BASE_URL ?? '/';
    return `${window.location.origin}${base}presenter.html?code=${encodeURIComponent(code)}`;
  }, []);
  const openPresenterSite = useCallback(() => {
    const code = bundle.event?.presenter_code;
    if (!code) { noticeFn('Deze quiz heeft nog geen beamercode.', 'error'); return; }
    window.open(presenterHref(code), '_blank', 'noopener,noreferrer');
  }, [bundle.event?.presenter_code, presenterHref, noticeFn]);
  const copyPresenterLink = useCallback(() => {
    const code = bundle.event?.presenter_code;
    if (!code) { noticeFn('Deze quiz heeft nog geen beamercode.', 'error'); return; }
    const url = presenterHref(code);
    void navigator.clipboard.writeText(url).then(() => noticeFn('Beamerlink gekopieerd.')).catch(() => noticeFn(`Beamerlink: ${url}`, 'info'));
  }, [bundle.event?.presenter_code, presenterHref, noticeFn]);

  useEffect(() => {
    if (!supabase) { setAuthLoading(false); setDataLoading(false); return; }
    let mounted = true;
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setAuthSession(session);
      if (!logoutInProgressRef.current) setAuthLoading(false);
    });
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!mounted) return;
      if (error) throw error;
      if (data.session) {
        setAuthSession(data.session);
        setAuthLoading(false);
        return;
      }
      // Use an anonymous Supabase identity instead of email/password login.
      const { data: anonymous, error: anonymousError } = await supabase!.auth.signInAnonymously();
      if (!mounted) return;
      if (anonymousError) setAuthError(`Anonieme toegang mislukt. Schakel Anonymous Sign-Ins in bij Supabase Authentication. (${anonymousError.message})`);
      setAuthSession(anonymous.session);
      setAuthLoading(false);
    }).catch((error: unknown) => {
      if (!mounted) return;
      setAuthError(`Verbinding met Supabase mislukt: ${errorText(error, 'onbekende fout')}`);
      setAuthLoading(false);
      setDataLoading(false);
    });
    return () => { mounted = false; listener.subscription.unsubscribe(); };
  }, []);

  const reloadUserData = useCallback(async (preferredEventId?: string, silent = false): Promise<boolean> => {
    if (!supabase || !authSession) return false;
    if (reloadInProgressRef.current) {
      // Coalesce Realtime/polling refreshes. A user-triggered join/create also waits
      // for the queued refresh so it cannot report success before its quiz is loaded.
      queuedReloadRef.current = { preferredEventId, silent };
      return await new Promise<boolean>((resolve) => reloadWaitersRef.current.push(resolve));
    }
    reloadInProgressRef.current = true;
    if (!silent) setDataLoading(true);
    const mutationAtStart = localMutationRef.current;
    let retryBecauseStale = false;
    let loadedSuccessfully = false;
    try {
      let event: QuizEvent | null = null;
      const storedEventId = !preferredEventId ? localStorage.getItem(ACTIVE_EVENT_KEY) : null;
      const targetEventId = preferredEventId ?? storedEventId;
      if (targetEventId) {
        const { data, error } = await supabase.from('quiz_events').select('*').eq('id', targetEventId).maybeSingle();
        if (error) throw error;
        if (data) {
          if (isHostRole(roleRef.current)) {
            // The host code is stored in a private table and can only be fetched by organisers.
            const { data: hostCode, error: codeError } = await supabase.rpc('get_quiz_session_code', { p_event_id: targetEventId });
            if (codeError) throw codeError;
            event = { ...(data as QuizEvent), session_code: String(hostCode ?? '') };
          } else {
            event = data as QuizEvent;
          }
        } else {
          event = null;
        }
      }
      // Do not silently open the first quiz visible to this session. With no active
      // selection, let the organiser explicitly create a quiz or enter its session code.
      if (!event) {
        localStorage.removeItem(ACTIVE_EVENT_KEY);
        setBundle(blankBundle());
        loadedSuccessfully = !targetEventId;
      } else {
        localStorage.setItem(ACTIVE_EVENT_KEY, event.id);
        const loaded = await loadBundle(event);
        // Ignore late responses for a quiz that was exited while it was loading.
        if (localStorage.getItem(ACTIVE_EVENT_KEY) !== event.id) return false;
        if (localMutationRef.current !== mutationAtStart && silent) { retryBecauseStale = true; } else { bundleRef.current = loaded; setBundle(loaded); }
        loadedSuccessfully = true;
      }
    } catch (e) {
      if (!silent) noticeFn(`Laden uit Supabase mislukte: ${errorText(e, 'onbekende fout')}`, 'error');
    } finally {
      if (!silent) setDataLoading(false);
      reloadInProgressRef.current = false;
      if (retryBecauseStale && !queuedReloadRef.current) queuedReloadRef.current = { preferredEventId: undefined, silent: true };
      const queued = queuedReloadRef.current;
      queuedReloadRef.current = null;
      if (queued) {
        const waiters = reloadWaitersRef.current.splice(0);
        window.setTimeout(() => {
          void reloadUserData(queued.preferredEventId, queued.silent).then((loaded) => {
            waiters.forEach((resolve) => resolve(loaded));
          });
        }, 0);
      } else {
        const waiters = reloadWaitersRef.current.splice(0);
        waiters.forEach((resolve) => resolve(loadedSuccessfully));
      }
    }
    return loadedSuccessfully;
  }, [authSession, noticeFn, role]);

  useEffect(() => {
    if (!supabase || !authSession) { if (supabase && !authSession) { setBundle(blankBundle()); setDataLoading(false); } return; }
    void reloadUserData();
  }, [authSession, reloadUserData]);

  // Send writes that were made while offline, then refresh with the server truth.
  const flushQueued = useCallback(async () => {
    if (!supabase || !authSession) return;
    const result = await flushOutbox(supabase);
    setOutboxPending(result.pending);
    setOutboxFailures(outboxErrorCount());
    const currentError = result.errors[0] ?? '';
    if (currentError && currentError !== lastOutboxErrorRef.current) {
      noticeFn(`Een offline wijziging wacht op controle: ${currentError}`, 'error');
    }
    lastOutboxErrorRef.current = currentError;
    if (result.pending === 0) void reloadUserData(undefined, true);
  }, [authSession, noticeFn, reloadUserData]);

  useEffect(() => {
    refreshOutboxStatus();
    void flushQueued();
    const handleOnline = () => { void flushQueued(); };
    const handleVisible = () => { if (document.visibilityState === 'visible') void flushQueued(); };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisible);
    const timer = window.setInterval(() => { if (outboxCount() > 0) void flushQueued(); }, 15_000);
    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisible);
      window.clearInterval(timer);
    };
  }, [flushQueued, refreshOutboxStatus]);

  useEffect(() => {
    if (!supabase || !authSession || !bundle.event?.id) {
      setRealtimeConnected(false);
      return;
    }
    const id = bundle.event.id;
    setRealtimeConnected(false);
    let debounceTimer: number | undefined;
    const refresh = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => { void reloadUserData(undefined, true); }, 180);
    };
    const channel = supabase.channel(`quiz-live-${id}`, { config: { private: true } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_teams', filter: `event_id=eq.${id}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_rounds', filter: `event_id=eq.${id}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_scores', filter: `event_id=eq.${id}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_assets', filter: `event_id=eq.${id}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quiz_events', filter: `id=eq.${id}` }, refresh)
      .subscribe((status) => setRealtimeConnected(status === 'SUBSCRIBED'));

    // Quiet fallback check every 20s, plus immediate refresh when the browser returns online/visible.
    const pollTimer = window.setInterval(() => { void reloadUserData(undefined, true); }, 20_000);
    const handleOnline = () => { void reloadUserData(undefined, true); };
    const handleVisibility = () => { if (document.visibilityState === 'visible') void reloadUserData(undefined, true); };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      window.clearInterval(pollTimer);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      void supabase!.removeChannel(channel);
    };
  }, [authSession, bundle.event?.id, reloadUserData]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(bundle)); } catch { /* no local storage */ }
  }, [bundle]);

  useEffect(() => {
    if (!bundle.rounds.length) { setSelectedRoundId(''); return; }
    if (!bundle.rounds.some((r) => r.id === selectedRoundId)) setSelectedRoundId(bundle.event?.current_round_id ?? bundle.rounds[0].id);
  }, [bundle.rounds, bundle.event?.current_round_id, selectedRoundId]);

  const currentRound = bundle.rounds.find((r) => r.id === bundle.event?.current_round_id) ?? null;
  const sortedStanding = useMemo(() => standings(bundle), [bundle]);
  const scoringTeams = bundle.event?.attendance_confirmed === true
    ? bundle.teams.filter((team) => team.is_present === true)
    : bundle.teams;
  const scoringTeamIds = new Set(scoringTeams.map((team) => team.id));
  const filledScoreCells = bundle.scores.filter((score) => scoringTeamIds.has(score.team_id)).length;
  const maxScoreCells = scoringTeamIds.size * bundle.rounds.length;
  const scoreProgress = maxScoreCells ? Math.round(filledScoreCells / maxScoreCells * 100) : 0;

  // Host-only: load the five role codes once per quiz and cache them for offline use.
  const [roleCodes, setRoleCodes] = useState<Record<string, string> | null>(null);
  const [codesStatus, setCodesStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !authSession || !bundle.event || !isHostRole(role)) { setRoleCodes(null); setCodesStatus('error'); return; }
    const eventId = bundle.event.id;
    const cacheKey = `klj-quiz-codes-${eventId}`;
    setCodesStatus('loading');
    try { const raw = localStorage.getItem(cacheKey); if (raw) setRoleCodes(JSON.parse(raw) as Record<string, string>); } catch { /* ignore */ }
    let cancelled = false;
    void supabase.rpc('get_quiz_codes', { p_event_id: eventId }).then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) { setCodesStatus('error'); return; }
      setRoleCodes(data as Record<string, string>);
      setCodesStatus('ready');
      try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch { /* ignore */ }
    });
    return () => { cancelled = true; };
  }, [authSession, bundle.event?.id, role]);

  function rememberRole(next: MemberRole | null) {
    setRole(next);
    roleRef.current = next;
    try {
      if (next) localStorage.setItem(ROLE_KEY, next);
      else localStorage.removeItem(ROLE_KEY);
    } catch { /* local storage may be blocked */ }
  }

  async function joinEvent(e?: FormEvent, overrideCode?: string) {
    e?.preventDefault();
    if (!supabase || !authSession) return;
    const code = (overrideCode ?? sessionCodeInput).trim().toUpperCase().replace(/\s+/g, '');
    if (!code) { noticeFn('Vul je code in.', 'error'); return; }
    setJoiningSession(true);
    try {
      let eventId = '';
      let effectiveRole: MemberRole = 'owner';
      const { data, error } = await supabase.rpc('join_quiz_role_by_code', { p_code: code });
      if (error) {
        // Oudere database zonder V17-migratie: val terug op de hostcode.
        if (error.code === 'PGRST202' || /does not exist|schema cache/i.test(error.message)) {
          const legacy = await supabase.rpc('join_quiz_by_code', { p_session_code: code });
          if (legacy.error) throw legacy.error;
          if (!legacy.data) throw new Error('Code ongeldig of te veel pogingen. Probeer later opnieuw.');
          eventId = String(legacy.data);
          effectiveRole = 'owner';
        } else {
          throw error;
        }
      } else {
        const row = (Array.isArray(data) ? data[0] : data) as { event_id?: string; role?: MemberRole } | null;
        if (!row?.event_id) throw new Error('Code ongeldig of te veel pogingen. Probeer later opnieuw.');
        eventId = String(row.event_id);
        effectiveRole = row.role ?? 'owner';
      }
      if (pendingRole && !roleMatchesLogin(pendingRole, effectiveRole)) {
        if (roleCoversLogin(effectiveRole, pendingRole)) {
          // This browser is already logged in with a higher role for this quiz
          // (for example the host is testing the attendance screen). Open the
          // chosen screen; the database keeps the higher rights.
          effectiveRole = ROLE_OF_LOGIN[pendingRole];
        } else {
          rememberRole(null);
          try { localStorage.removeItem(ACTIVE_EVENT_KEY); } catch { /* ignore */ }
          setBundle(blankBundle());
          noticeFn(`Deze code hoort bij ${LOGIN_ROLE_LABEL[loginRoleOf(effectiveRole)]}. Gebruik de juiste code of open een privévenster.`, 'error');
          return;
        }
      }
      rememberRole(effectiveRole);
      if (effectiveRole === 'presenter') setPresenterLoginCode(code);
      setPendingRole(null);
      setSessionCodeInput('');
      try { window.history.replaceState({}, '', window.location.pathname); } catch { /* ignore */ }
      localStorage.setItem(ACTIVE_EVENT_KEY, eventId);
      resetQuizScopedUi();
      setBundle(blankBundle());
      const loaded = await reloadUserData(eventId);
      if (!loaded) {
        noticeFn('Code aanvaard, maar de quizgegevens konden niet laden. Controleer je verbinding.', 'error');
        return;
      }
    } catch (e) { noticeFn(`Inloggen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
    finally { setJoiningSession(false); }
  }

  async function createEvent(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !authSession) return;
    try {
      const sessionCode = makeSessionCode();
      const { data, error } = await supabase.rpc('create_quiz_event', {
        p_name: eventName.trim() || 'KLJ Quiz',
        p_quiz_date: null,
        p_expected_teams: 20,
        p_session_code: sessionCode,
      });
      if (error) throw error;
      if (!data) throw new Error('Supabase heeft geen quiz-ID teruggegeven.');
      const eventId = String(data);
      rememberRole('owner');
      localStorage.setItem(ACTIVE_EVENT_KEY, eventId);
      resetQuizScopedUi();
      setBundle(blankBundle());
      const loaded = await reloadUserData(eventId);
      if (!loaded) {
        noticeFn(`De quiz is aangemaakt (code ${sessionCode}), maar de gegevens konden niet volledig worden geladen. Herlaad de pagina of open de quiz opnieuw met deze sessiecode.`, 'error');
        return;
      }
      noticeFn(`Je quiz is klaar om in te stellen. Deel sessiecode ${sessionCode} met andere organisatoren.`, 'success');
    } catch (e) { noticeFn(`Quiz aanmaken mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  function setLocalBundle(updater: (old: Bundle) => Bundle) { localMutationRef.current += 1; const next = updater(bundleRef.current); bundleRef.current = next; setBundle(next); }

  async function addTeam(e: FormEvent) {
    e.preventDefault();
    if (!bundle.event || !teamName.trim()) return;
    const name = teamName.trim();
    if (bundle.teams.some((t) => t.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { noticeFn('Die teamnaam bestaat al.', 'error'); return; }
    const payload = { event_id: bundle.event.id, name, contact_name: teamContact.trim(), team_number: Math.max(0, ...bundle.teams.map((t) => t.team_number)) + 1, is_present: false };
    try {
      let row: Team;
      if (supabase && authSession) {
        const { data: eventUpdated, error: attendanceError } = await supabase.from('quiz_events').update({ attendance_confirmed: false, updated_at: new Date().toISOString() }).eq('id', bundle.event.id).select('id').maybeSingle();
        if (attendanceError) throw attendanceError;
        if (!eventUpdated) throw new Error('De aanwezigheidsstatus kon niet worden aangepast.');
        setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
        const { data, error } = await supabase.from('quiz_teams').insert(payload).select('*').single(); if (error) throw error; row = data as Team;
      } else row = { ...payload, id: `local-team-${Date.now()}` };
      setLocalBundle((old) => ({ ...old, teams: [...old.teams, row], event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
      setTeamName(''); setTeamContact(''); noticeFn(`${name} toegevoegd.`);
    } catch (e) { noticeFn(`Team toevoegen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function addBulkTeams(e: FormEvent) {
    e.preventDefault();
    if (!bundle.event) return;
    const seen = new Set(bundle.teams.map((t) => t.name.trim().toLocaleLowerCase()));
    const newNames: string[] = [];
    for (const rawName of bulkTeamsText.split(/\r?\n|,/)) {
      const name = rawName.trim();
      if (!name) continue;
      const key = name.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      newNames.push(name);
    }
    if (!newNames.length) { noticeFn('Geen nieuwe teamnamen gevonden.', 'info'); return; }
    const nextTeamNumber = Math.max(0, ...bundle.teams.map((t) => t.team_number)) + 1;
    const payload = newNames.map((name, i) => ({ event_id: bundle.event!.id, name, contact_name: '', team_number: nextTeamNumber + i, is_present: false }));
    try {
      let rows: Team[];
      if (supabase && authSession) {
        const { data: eventUpdated, error: attendanceError } = await supabase.from('quiz_events').update({ attendance_confirmed: false, updated_at: new Date().toISOString() }).eq('id', bundle.event.id).select('id').maybeSingle();
        if (attendanceError) throw attendanceError;
        if (!eventUpdated) throw new Error('De aanwezigheidsstatus kon niet worden aangepast.');
        setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
        const { data, error } = await supabase.from('quiz_teams').insert(payload).select('*'); if (error) throw error; rows = (data ?? []) as Team[];
      } else rows = payload.map((p, i) => ({ ...p, id: `local-team-${Date.now()}-${i}` }));
      setLocalBundle((old) => ({ ...old, teams: [...old.teams, ...rows], event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
      setBulkTeamsText(''); setBulkTeamsOpen(false); noticeFn(`${rows.length} teams toegevoegd.`);
    } catch (e) { noticeFn(`Teams importeren mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function renameTeam(team: Team) {
    const name = teamEditName.trim();
    if (!name || name === team.name) { setTeamEditId(null); return; }
    if (bundle.teams.some((t) => t.id !== team.id && t.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { noticeFn('Die teamnaam bestaat al.', 'error'); return; }
    try {
      if (supabase && authSession) { const { data, error } = await supabase.from('quiz_teams').update({ name }).eq('id', team.id).select('id').maybeSingle(); if (error) throw error; if (!data) throw new Error('Het team werd niet bijgewerkt. Herlaad de quiz en controleer de toegangsrechten.'); }
      setLocalBundle((old) => ({ ...old, teams: old.teams.map((t) => t.id === team.id ? { ...t, name } : t) }));
      setTeamEditId(null); noticeFn('Teamnaam aangepast.');
    } catch (e) { noticeFn(`Aanpassen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function deleteTeam(team: Team) {
    if (!await confirm({ title: 'Team verwijderen?', body: `“${team.name}” en alle bijhorende scores worden verwijderd.`, confirmLabel: 'Verwijderen', danger: true })) return;
    try {
      if (supabase && authSession) {
        const { data: eventUpdated, error: attendanceError } = await supabase.from('quiz_events').update({ attendance_confirmed: false, updated_at: new Date().toISOString() }).eq('id', bundle.event!.id).select('id').maybeSingle();
        if (attendanceError) throw attendanceError;
        if (!eventUpdated) throw new Error('De aanwezigheidsstatus kon niet worden aangepast.');
        setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
        const { data: deletedTeam, error } = await supabase.from('quiz_teams').delete().eq('id', team.id).select('id').maybeSingle();
        if (error) throw error;
        if (!deletedTeam) throw new Error('Het team werd niet verwijderd. Herlaad de quiz en controleer de toegangsrechten.');
      }
      setLocalBundle((old) => ({ ...old, teams: old.teams.filter((t) => t.id !== team.id), scores: old.scores.filter((s) => s.team_id !== team.id), event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
      noticeFn('Team verwijderd.');
    } catch (e) { noticeFn(`Verwijderen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function savePoints(team: Team, round: Round, points: number | null): Promise<string | null> {
    if (!bundle.event) return 'Geen actieve quiz.';
    try {
      let savedRow: Score | undefined;
      if (supabase && authSession) {
        const { data, error } = await supabase.rpc('save_quiz_round_scores', {
          p_event_id: bundle.event.id,
          p_round_id: round.id,
          p_scores: [{ team_id: team.id, points }],
        });
        if (error) throw error;
        savedRow = ((data ?? []) as Score[])[0];
        if (points !== null && !savedRow) throw new Error('De score kwam niet terug van de database.');
      } else if (points !== null) {
        const existing = scoreFor(bundle.scores, team.id, round.id);
        savedRow = { event_id: bundle.event.id, team_id: team.id, round_id: round.id, points, updated_at: new Date().toISOString(), id: existing?.id ?? `local-score-${Date.now()}` };
      }
      setLocalBundle((old) => {
        const rest = old.scores.filter((score) => !(score.team_id === team.id && score.round_id === round.id));
        return { ...old, scores: points === null ? rest : [...rest, savedRow!] };
      });
      return null;
    } catch (e) {
      if (supabase && authSession && isNetworkError(e)) {
        enqueueOffline({ kind: 'score', eventId: bundle.event.id, roundId: round.id, teamId: team.id, points });
        const existing = scoreFor(bundle.scores, team.id, round.id);
        const localRow: Score | null = points === null ? null : { event_id: bundle.event.id, team_id: team.id, round_id: round.id, points, updated_at: new Date().toISOString(), id: existing?.id ?? `local-score-${Date.now()}` };
        setLocalBundle((old) => {
          const rest = old.scores.filter((score) => !(score.team_id === team.id && score.round_id === round.id));
          return { ...old, scores: localRow ? [...rest, localRow] : rest };
        });
        refreshOutboxStatus();
        return null;
      }
      return errorText(e, 'Opslaan mislukt.');
    }
  }

  async function saveAttendance(team: Team, present: boolean, tableNumber: number | null): Promise<string | null> {
    if (!bundle.event) return 'Geen actieve quiz.';
    try {
      if (supabase && authSession) {
        const { error } = await supabase.rpc('set_quiz_attendance', {
          p_event_id: bundle.event.id,
          p_team_id: team.id,
          p_present: present,
          p_table_number: tableNumber,
        });
        if (error) {
          if (isHostRole(roleRef.current) && (error.code === 'PGRST202' || /does not exist|schema cache/i.test(error.message))) {
            const fallback = await supabase.from('quiz_teams').update({ is_present: present, table_number: tableNumber }).eq('id', team.id).select('id').maybeSingle();
            if (fallback.error) throw fallback.error;
            if (!fallback.data) throw new Error('Het team werd niet bijgewerkt.');
          } else {
            throw error;
          }
        }
      }
      setLocalBundle((old) => ({
        ...old,
        teams: old.teams.map((row) => row.id === team.id ? { ...row, is_present: present, table_number: tableNumber } : row),
      }));
      return null;
    } catch (e) {
      if (supabase && authSession && isNetworkError(e)) {
        enqueueOffline({ kind: 'attendance', eventId: bundle.event.id, teamId: team.id, present, tableNumber });
        setLocalBundle((old) => ({
          ...old,
          teams: old.teams.map((row) => row.id === team.id ? { ...row, is_present: present, table_number: tableNumber } : row),
        }));
        refreshOutboxStatus();
        return null;
      }
      return errorText(e, 'Aanwezigheid opslaan mislukt.');
    }
  }

  async function toggleTeamAttendance(team: Team) {
    const is_present = team.is_present !== true;
    const error = await saveAttendance(team, is_present, team.table_number ?? null);
    if (error) noticeFn(`Aanwezigheid aanpassen mislukt: ${error}`, 'error');
  }

  async function markAllTeamsPresent() {
    if (!bundle.event) return;
    if (bundle.teams.length === 0) { noticeFn('Voeg eerst minstens één team toe.', 'info'); return; }
    const results = await Promise.all(bundle.teams.map((team) => saveAttendance(team, true, team.table_number ?? null)));
    const failed = results.filter((value): value is string => Boolean(value));
    if (failed.length) { noticeFn(`Niet alle teams zijn bijgewerkt: ${failed[0]}`, 'error'); return; }
    noticeFn('Alle teams zijn als aanwezig gemarkeerd. Vink afwezigen weer uit.');
  }

  async function confirmAttendance() {
    if (!bundle.event) return;
    const presentCount = bundle.teams.filter((team) => team.is_present === true).length;
    if (!presentCount) { noticeFn('Markeer eerst minstens één team als aanwezig.', 'error'); return; }
    if (bundle.event.mode === 'zuipbeker') {
      const present = bundle.teams.filter((team) => team.is_present === true);
      if (present.some((team) => !team.table_number)) { noticeFn('Geef elk aanwezig team eerst een tafelnummer.', 'error'); return; }
      if (new Set(present.map((team) => team.table_number)).size !== present.length) { noticeFn('Twee teams staan op dezelfde tafel. Kies unieke tafelnummers.', 'error'); return; }
    }
    try {
      if (supabase && authSession) {
        const { error } = await supabase.rpc('set_quiz_attendance_confirmed', { p_event_id: bundle.event.id, p_confirmed: true });
        if (error) {
          if (isHostRole(roleRef.current) && (error.code === 'PGRST202' || /does not exist|schema cache/i.test(error.message))) {
            const { data, error: directError } = await supabase.from('quiz_events').update({ attendance_confirmed: true, updated_at: new Date().toISOString() }).eq('id', bundle.event.id).select('id').maybeSingle();
            if (directError) throw directError;
            if (!data) throw new Error('De aanwezigheid kon niet worden bevestigd. Controleer de quizrechten.');
          } else {
            throw error;
          }
        }
      }
      setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, attendance_confirmed: true } : null }));
      noticeFn(`Aanwezigheid bevestigd: ${presentCount} teams doen mee.`);
    } catch (e) {
      if (supabase && authSession && isNetworkError(e)) {
        enqueueOffline({ kind: 'attendance-confirmed', eventId: bundle.event.id, confirmed: true });
        setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, attendance_confirmed: true } : null }));
        refreshOutboxStatus();
        noticeFn('Aanwezigheid lokaal bevestigd. De wijziging wordt verstuurd zodra de verbinding terug is.', 'info');
        return;
      }
      noticeFn(`Aanwezigheid bevestigen mislukt: ${errorText(e, 'onbekende fout')}`, 'error');
    }
  }

  async function addRound(e: FormEvent) {
    e.preventDefault();
    if (!bundle.event || !roundNameInput.trim()) return;
    if (!isValidPointsInput(roundMaxInput)) { noticeFn('Het maximum aantal punten moet een getal van 0 of hoger zijn met maximaal 2 decimalen (bv. 10 of 7,5).', 'error'); return; }
    const maxPoints = parsePointsInput(roundMaxInput);
    const payload = { event_id: bundle.event.id, name: roundNameInput.trim(), description: roundDescriptionInput.trim(), max_points: maxPoints, round_order: Math.max(0, ...bundle.rounds.map((round) => round.round_order)) + 1 };
    try {
      let row: Round;
      if (supabase && authSession) { const { data, error } = await supabase.from('quiz_rounds').insert(payload).select('*').single(); if (error) throw error; row = data as Round; }
      else row = { ...payload, id: `local-round-${Date.now()}` };
      setLocalBundle((old) => ({ ...old, rounds: [...old.rounds, row] })); setSelectedRoundId(row.id);
      setRoundNameInput(''); setRoundDescriptionInput(''); setRoundMaxInput('10'); noticeFn('Ronde toegevoegd.');
    } catch (e) { noticeFn(`Ronde toevoegen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function ensureRoundsFromImport(specs: ParsedRoundSpec[]): Promise<Round[]> {
    const ev = bundleRef.current.event;
    if (!ev || !specs.length) return bundleRef.current.rounds;
    let current = [...bundleRef.current.rounds];
    for (const spec of specs) {
      const existing = current.find((r) => r.round_order === spec.round_order);
      if (existing) {
        if (existing.name !== spec.name || existing.description !== spec.description || Number(existing.max_points) !== spec.max_points) {
          if (supabase && authSession) {
            const { error } = await supabase.from('quiz_rounds').update({ name: spec.name, description: spec.description, max_points: spec.max_points }).eq('id', existing.id);
            if (error) throw error;
          }
          current = current.map((r) => (r.id === existing.id ? { ...r, name: spec.name, description: spec.description, max_points: spec.max_points } : r));
        }
        continue;
      }
      const payload = { event_id: ev.id, name: spec.name, description: spec.description, max_points: spec.max_points, round_order: spec.round_order };
      let created: Round;
      if (supabase && authSession) {
        const { data, error } = await supabase.from('quiz_rounds').insert(payload).select('*').single();
        if (error) throw error;
        created = data as Round;
      } else {
        created = { ...payload, id: `local-round-${Date.now()}-${spec.round_order}` };
      }
      current = [...current, created];
    }
    current.sort((a, b) => a.round_order - b.round_order);
    setLocalBundle((old) => ({ ...old, rounds: current }));
    return current;
  }

  async function saveRoundPatch(round: Round, patch: Partial<Round>) {
    if (patch.max_points !== undefined && !isValidPointsValue(Number(patch.max_points))) {
      setRoundEditDrafts((old) => ({ ...old, [round.id]: { ...old[round.id], max_points: round.max_points } }));
      noticeFn('Het maximum aantal punten moet een geldig getal van 0 of hoger zijn met maximaal 2 decimalen.', 'error');
      return;
    }
    if (patch.max_points !== undefined && bundle.scores.some((score) => score.round_id === round.id && Number(score.points) > Number(patch.max_points))) {
      setRoundEditDrafts((old) => ({ ...old, [round.id]: { ...old[round.id], max_points: round.max_points } }));
      noticeFn(`Maximaal ${fmtPoints(Number(round.max_points))} punten kan niet lager worden ingesteld zolang er scores boven dat maximum staan.`, 'error');
      return;
    }
    const merged = { ...round, ...patch };
    try {
      if (supabase && authSession) {
        const allowed = { name: merged.name, description: merged.description, max_points: merged.max_points };
        const { data, error } = await supabase.from('quiz_rounds').update(allowed).eq('id', round.id).select('id').maybeSingle(); if (error) throw error; if (!data) throw new Error('De ronde werd niet bijgewerkt. Herlaad de quiz en probeer opnieuw.');
      }
      setLocalBundle((old) => ({ ...old, rounds: old.rounds.map((r) => r.id === round.id ? merged : r) }));
      setRoundEditDrafts((old) => { const copy = { ...old }; delete copy[round.id]; return copy; });
      noticeFn('Ronde bijgewerkt.');
    } catch (e) { noticeFn(`Ronde aanpassen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function moveRound(round: Round, delta: -1 | 1) {
    const ordered = [...bundle.rounds].sort((a, b) => a.round_order - b.round_order);
    const index = ordered.findIndex((r) => r.id === round.id); const target = index + delta;
    if (target < 0 || target >= ordered.length) return;
    const a = ordered[index]; const b = ordered[target];
    const next = ordered.map((r) => r.id === a.id ? { ...r, round_order: b.round_order } : r.id === b.id ? { ...r, round_order: a.round_order } : r).sort((x, y) => x.round_order - y.round_order);
    try {
      if (supabase && authSession) {
        // A three-request swap can strand a temporary round_order if request 2/3
        // fails. The SQL RPC performs the swap in one transaction.
        const { error } = await supabase.rpc('swap_quiz_round_order', {
          p_event_id: bundle.event!.id,
          p_round_a: a.id,
          p_round_b: b.id,
        });
        if (error) throw error;
      }
      setLocalBundle((old) => ({ ...old, rounds: next }));
    } catch (e) { noticeFn(`Volgorde wijzigen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function deleteRound(round: Round) {
    const referencedStep = (bundle.event?.quiz_timeline ?? []).find((step) => step.roundId === round.id);
    if (bundle.event?.current_round_id === round.id) {
      noticeFn('Deze ronde staat momenteel live. Pauzeer of wissel eerst naar een andere ronde voordat je ze verwijdert.', 'error');
      return;
    }
    if (referencedStep) {
      noticeFn(`Deze ronde wordt gebruikt door de quizstap “${referencedStep.title}”. Pas die stap aan of verwijder ze eerst.`, 'error');
      return;
    }
    if (!await confirm({ title: 'Ronde verwijderen?', body: `“${round.name}” en de scores voor deze ronde worden verwijderd.`, confirmLabel: 'Verwijderen', danger: true })) return;
    try {
      if (supabase && authSession) {
        const { data, error } = await supabase.from('quiz_rounds').delete().eq('id', round.id).select('id').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('De ronde werd niet verwijderd. Herlaad de quiz en controleer de toegangsrechten.');
      }
      setLocalBundle((old) => ({ ...old, rounds: old.rounds.filter((r) => r.id !== round.id), scores: old.scores.filter((s) => s.round_id !== round.id) }));
      noticeFn('Ronde verwijderd.');
    } catch (e) { noticeFn(`Verwijderen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  async function saveScore(team: Team, round: Round) {
    const k = keyScore(team.id, round.id);
    const raw = scoreDrafts[k];
    if (raw === undefined) return;
    if (raw.trim() !== '' && !isValidPointsInput(raw)) {
      noticeFn('Punten moeten een getal van 0 of hoger zijn met maximaal 2 decimalen. Gebruik bijvoorbeeld 1,5 of 1.5.', 'error');
      return;
    }
    const points = raw.trim() === '' ? null : parsePointsInput(raw);
    if (points !== null && points > Number(round.max_points)) {
      noticeFn(`Maximaal ${fmtPoints(Number(round.max_points))} punten in deze ronde.`, 'error');
      return;
    }
    const existing = scoreFor(bundle.scores, team.id, round.id);
    if (scoreSaveInProgressRef.current.has('__batch__') || scoreSaveInProgressRef.current.has(k)) { noticeFn('Deze score wordt al opgeslagen. Wacht even en probeer opnieuw.', 'info'); return; }
    scoreSaveInProgressRef.current.add(k);
    try {
      let savedRow: Score | undefined;
      if (supabase && authSession) {
        // The same server-side validation is used for one score and for a whole round.
        const { data, error } = await supabase.rpc('save_quiz_round_scores', {
          p_event_id: bundle.event!.id,
          p_round_id: round.id,
          p_scores: [{ team_id: team.id, points }],
        });
        if (error) throw error;
        savedRow = ((data ?? []) as Score[])[0];
        if (points !== null && !savedRow) throw new Error('Supabase heeft geen opgeslagen score teruggegeven. De invoer blijft behouden; probeer opnieuw.');
      } else if (points !== null) {
        savedRow = {
          event_id: bundle.event!.id,
          team_id: team.id,
          round_id: round.id,
          points,
          updated_at: new Date().toISOString(),
          id: existing?.id ?? `local-score-${Date.now()}`,
        };
      }

      if (points === null) {
        setLocalBundle((old) => ({ ...old, scores: old.scores.filter((score) => !(score.team_id === team.id && score.round_id === round.id)) }));
      } else if (savedRow) {
        setLocalBundle((old) => ({ ...old, scores: [...old.scores.filter((score) => !(score.team_id === team.id && score.round_id === round.id)), savedRow!] }));
      }
      setScoreDrafts((old) => { if (old[k] !== raw) return old; const copy = { ...old }; delete copy[k]; return copy; });
      noticeFn(points === null ? `Score gewist voor ${team.name}.` : `Punten opgeslagen voor ${team.name}.`);
    } catch (e) {
      if (supabase && authSession && isNetworkError(e)) {
        enqueueOffline({ kind: 'score', eventId: bundle.event!.id, roundId: round.id, teamId: team.id, points });
        const localRow: Score | null = points === null ? null : {
          event_id: bundle.event!.id,
          team_id: team.id,
          round_id: round.id,
          points,
          updated_at: new Date().toISOString(),
          id: existing?.id ?? `local-score-${Date.now()}`,
        };
        setLocalBundle((old) => {
          const rest = old.scores.filter((score) => !(score.team_id === team.id && score.round_id === round.id));
          return { ...old, scores: localRow ? [...rest, localRow] : rest };
        });
        setScoreDrafts((old) => {
          if (old[k] !== raw) return old;
          const copy = { ...old };
          delete copy[k];
          return copy;
        });
        refreshOutboxStatus();
        noticeFn(`Punten voor ${team.name} lokaal bewaard. Ze worden verstuurd zodra de verbinding terug is.`, 'info');
        return;
      }
      noticeFn(`Punten opslaan mislukt: ${errorText(e, 'onbekende fout')}`, 'error');
    } finally {
      scoreSaveInProgressRef.current.delete(k);
    }
  }

  async function saveAllScores() {
    if (scoreSaveInProgressRef.current.size > 0) { noticeFn('Wacht tot de lopende puntopslag klaar is voordat je de hele ronde opslaat.', 'info'); return; }
    const round = bundle.rounds.find((r) => r.id === selectedRoundId);
    if (!round || !bundle.event) return;
    const participatingTeams = bundle.event.attendance_confirmed === true
      ? bundle.teams.filter((team) => team.is_present === true)
      : bundle.teams;
    const teamRows = participatingTeams.filter((team) => scoreDrafts[keyScore(team.id, round.id)] !== undefined);
    if (!teamRows.length) { noticeFn('Er zijn geen nieuwe punten om op te slaan.', 'info'); return; }

    // Validate the entire batch before writing any row, so one invalid score cannot
    // leave a half-saved round without telling the host.
    for (const team of teamRows) {
      const raw = scoreDrafts[keyScore(team.id, round.id)];
      if (raw.trim() === '') continue;
      if (!isValidPointsInput(raw)) {
        noticeFn(`Vul voor ${team.name} een geldig aantal punten van 0 of hoger in met maximaal 2 decimalen.`, 'error');
        return;
      }
      const points = parsePointsInput(raw);
      if (points > Number(round.max_points)) {
        noticeFn(`${team.name} heeft meer dan het maximum van ${fmtPoints(Number(round.max_points))} punten ingevoerd. Niets is opgeslagen.`, 'error');
        return;
      }
    }

    const sentRaw = new Map(teamRows.map((team) => [keyScore(team.id, round.id), scoreDrafts[keyScore(team.id, round.id)]] as const));
    scoreSaveInProgressRef.current.add('__batch__');
    setSavingScores(true);
    let savedRows: Score[] = [];
    try {
      const now = new Date().toISOString();
      const toSave = teamRows
        .map((team) => ({ team, raw: scoreDrafts[keyScore(team.id, round.id)] }))
        .filter((row) => row.raw.trim() !== '')
        .map(({ team, raw }) => ({ event_id: bundle.event!.id, team_id: team.id, round_id: round.id, points: parsePointsInput(raw), updated_at: now }));
      savedRows = toSave.map((row) => {
        const existing = scoreFor(bundle.scores, row.team_id, row.round_id);
        return { ...row, id: existing?.id ?? `local-score-${row.team_id}-${row.round_id}` };
      });

      if (supabase && authSession) {
        // The SQL RPC validates and writes the complete round in one database transaction.
        // Empty score fields are sent as null, meaning "remove the existing score".
        const { data, error } = await supabase.rpc('save_quiz_round_scores', {
          p_event_id: bundle.event.id,
          p_round_id: round.id,
          p_scores: teamRows.map((team) => {
            const raw = scoreDrafts[keyScore(team.id, round.id)];
            return { team_id: team.id, points: raw.trim() === '' ? null : parsePointsInput(raw) };
          }),
        });
        if (error) throw error;
        savedRows = (data ?? []) as Score[];
        if (savedRows.length !== toSave.length) throw new Error(`Verwachtte ${toSave.length} opgeslagen score(s), maar kreeg ${savedRows.length} terug. Controleer de database en probeer opnieuw.`);
      }

      const changedTeamIds = new Set(teamRows.map((team) => team.id));
      setLocalBundle((old) => ({
        ...old,
        scores: [
          ...old.scores.filter((score) => !(score.round_id === round.id && changedTeamIds.has(score.team_id))),
          ...savedRows,
        ],
      }));
      setScoreDrafts((old) => {
        const copy = { ...old };
        for (const team of teamRows) { const dk = keyScore(team.id, round.id); if (copy[dk] === sentRaw.get(dk)) delete copy[dk]; }
        return copy;
      });
      noticeFn(`Punten voor ${teamRows.length} ${teamRows.length === 1 ? 'team' : 'teams'} opgeslagen.`);
    } catch (e) {
      if (supabase && authSession && isNetworkError(e)) {
        const changedTeamIds = new Set(teamRows.map((team) => team.id));
        for (const team of teamRows) {
          const raw = sentRaw.get(keyScore(team.id, round.id)) ?? '';
          enqueueOffline({
            kind: 'score',
            eventId: bundle.event.id,
            roundId: round.id,
            teamId: team.id,
            points: raw.trim() === '' ? null : parsePointsInput(raw),
          });
        }
        setLocalBundle((old) => ({
          ...old,
          scores: [
            ...old.scores.filter((score) => !(score.round_id === round.id && changedTeamIds.has(score.team_id))),
            ...savedRows,
          ],
        }));
        setScoreDrafts((old) => {
          const copy = { ...old };
          for (const team of teamRows) {
            const draftKey = keyScore(team.id, round.id);
            if (copy[draftKey] === sentRaw.get(draftKey)) delete copy[draftKey];
          }
          return copy;
        });
        refreshOutboxStatus();
        noticeFn(`Punten voor ${teamRows.length} ${teamRows.length === 1 ? 'team' : 'teams'} lokaal bewaard. Ze worden verstuurd zodra de verbinding terug is.`, 'info');
        return;
      }
      noticeFn(`Punten opslaan mislukt: ${errorText(e, 'onbekende fout')}`, 'error');
    } finally {
      scoreSaveInProgressRef.current.delete('__batch__');
      setSavingScores(false);
    }
  }

  async function updateEvent(patch: Partial<QuizEvent>): Promise<boolean> {
    if (!bundle.event) { noticeFn('Geen actieve quiz om aan te passen.', 'error'); return false; }
    try {
      if (supabase && authSession) {
        const dbPatch: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
        delete dbPatch.created_by; delete dbPatch.id;
        const { data, error } = await supabase.from('quiz_events').update(dbPatch).eq('id', bundle.event.id).select('id').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('De quiz kon niet worden bijgewerkt. Controleer de Supabase-migraties en toegangsrechten.');
      }
      setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, ...patch } : null }));
      return true;
    } catch (e) {
      if (supabase && authSession && isNetworkError(e)) {
        enqueueOffline({ kind: 'event', eventId: bundle.event.id, patch });
        setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, ...patch } : null }));
        refreshOutboxStatus();
        return true;
      }
      noticeFn(`Opslaan mislukt: ${errorText(e, 'onbekende fout')}`, 'error');
      return false;
    }
  }


  // ───────────────────────── Derived quiz-flow state ─────────────────────────
  const pageCountOf = useCallback((id?: string) => (id ? pageCounts[id] || undefined : undefined), [pageCounts]);
  const timeline: TimelineStep[] = bundle.event?.quiz_timeline ?? [];
  const currentStepIndex = Number(bundle.event?.current_timeline_step ?? -1);
  const participantCount = bundle.teams.filter((t) => bundle.event?.attendance_confirmed !== true || t.is_present === true).length;
  participantCountRef.current = participantCount;
  const zuipbekerRevealMode = bundle.event?.zuipbeker?.revealMode ?? 'top3';
  const frames = useMemo(() => buildFrames(timeline, pageCountOf, participantCount, bundle.teams.length, zuipbekerRevealMode), [timeline, pageCountOf, participantCount, bundle.teams.length, zuipbekerRevealMode]);
  const directOverlay = parseDirectOverlay(bundle.event?.presentation_message);
  const cursorPage = directOverlay ? directOverlay.prevPage : Math.max(1, Number(bundle.event?.current_slide_index ?? 1));
  const frameIndex = findFrameIndex(frames, currentStepIndex, cursorPage);
  const presentationMode: PresentationMode = bundle.event?.presentation_mode ?? 'waiting';
  const expectedMode = (step?: TimelineStep): PresentationMode | null => {
    if (!step) return null;
    return step.kind === 'submission' ? 'message' : step.kind === 'black' ? 'black' : step.kind === 'pause' ? 'waiting' : step.kind === 'standings' || step.kind === 'ceremony' || step.kind === 'tiebreakCeremony' ? 'standings' : 'slides';
  };
  const sponsorStep = timeline.find((st) => st.kind === 'sponsors' && st.assetId);
  const sponsorPdfReady = Boolean(sponsorStep?.assetId && bundle.assets.some((a) => a.id === sponsorStep.assetId && isPdfAsset(a) && a.signed_url));
  const explicitSponsorsOnScreen = parseSponsors(bundle.event?.presentation_message) !== null;
  // Before the start the sponsors replace the waiting screen automatically, unless the
  // host explicitly chose "Wachtscherm" (screen_override) or another manual screen.
  const autoSponsorsOnScreen = Boolean(
    bundle.event?.status === 'setup' && frameIndex < 0 && sponsorPdfReady &&
    preStartSponsorConfig(bundle.event, sponsorStep?.assetId ? pageCounts[sponsorStep.assetId] : undefined),
  );
  const sponsorsOnScreen = explicitSponsorsOnScreen || autoSponsorsOnScreen;
  const zuipbekerData = bundle.event?.zuipbeker;
  // An overlay can also stay on screen after the quiz is finished (black, pause, sponsors).
  // A directly chosen pause/indienmoment is temporary: the draaiboek cursor stays put.
  // Before the start a manually chosen screen (zwart, tussenstand, pauze, sponsors…) is also an overlay;
  // without this the mirror kept showing the waiting screen while the real beamer already switched.
  const preStartManualScreen = frameIndex < 0 && bundle.event?.status === 'setup' && (
    presentationMode !== 'waiting' || Boolean(bundle.event?.presentation_message)
  );
  const overlayActive = directOverlay !== null || preStartManualScreen || (frameIndex >= 0 && (presentationMode !== expectedMode(timeline[frames[frameIndex]?.stepIndex]) || explicitSponsorsOnScreen));
  // The "Tussenstand" button under "Direct op de beamer" follows the choice made in the plan (default: order only, no points).
  const directStandingsMode: StandingsMode = timeline.find((st) => st.kind === 'standings' && st.roundId)?.standingsMode ?? 'order';

  const drawingKey = bundle.event && presentationMode === 'slides' && !sponsorsOnScreen && !directOverlay && bundle.event.status !== 'finished' && frameIndex >= 0 ? frameKey(bundle.event.current_asset_id, bundle.event.current_slide_index) : '';
  const drawing = useBeamerLive(bundle.event?.id, drawingKey);

  const assetProblem = useCallback((assetId: string, needPdf: boolean): string | null => {
    const a = bundleRef.current.assets.find((x) => x.id === assetId);
    if (!a) return 'het bestand bestaat niet meer (verwijderd?).';
    if (needPdf && !isPdfAsset(a)) return `“${a.original_name}” is geen PDF.`;
    if (!needPdf && !isAudioAsset(a)) return `“${a.original_name}” is geen muziekbestand.`;
    if (a.load_error) return `“${a.original_name}” kan niet geladen worden (${a.load_error}).`;
    if (isSupabaseConfigured && !a.signed_url) return `“${a.original_name}” heeft nog geen leeslink. Herlaad de pagina.`;
    if (needPdf && pageCountsRef.current[a.id] === 0) return `“${a.original_name}” kan niet gelezen worden als PDF.`;
    return null;
  }, []);
  const problems = useMemo(
    () => checkTimeline(timeline, (id, needPdf) => assetProblem(id, needPdf), pageCountOf),
    // bundle.assets/pageCounts change when files load
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timeline, bundle.assets, pageCounts, assetProblem, pageCountOf],
  );
  const usedAssetIds = useMemo(() => new Set(timeline.flatMap((s) => [s.assetId, s.audioAssetId].filter((x): x is string => Boolean(x)))), [timeline]);

  // Count uploaded PDFs so the file list can show each document’s page count.
  useEffect(() => {
    for (const asset of bundle.assets) {
      if (!isPdfAsset(asset) || !asset.signed_url || (pageCountsRef.current[asset.id] !== undefined && pageCountsRef.current[asset.id] !== 0) || pageCountPending.current.has(asset.id)) continue;
      pageCountPending.current.add(asset.id);
      getPdfPageCount(asset.id, asset.signed_url)
        .then((n) => setPageCounts((old) => ({ ...old, [asset.id]: n })))
        .catch(() => { forgetPdf(asset.id); setPageCounts((old) => ({ ...old, [asset.id]: 0 })); })
        .finally(() => { pageCountPending.current.delete(asset.id); });
    }
  }, [bundle.assets]);

  // ───────────────────────── Files ─────────────────────────
  function resetQuizScopedUi() {
    stopMusic();
    for (const asset of bundleRef.current.assets) if (asset.signed_url?.startsWith('blob:')) URL.revokeObjectURL(asset.signed_url);
    setPageCounts({});
    setScoreDrafts({});
    setRoundEditDrafts({});
    setTeamEditId(null); setTeamEditName(''); setTeamName(''); setTeamContact('');
    setBulkTeamsText(''); setBulkTeamsOpen(false);
  }

  async function uploadFile(file: File, kind: 'pdf' | 'audio'): Promise<Asset | null> {
    const event = bundleRef.current.event;
    if (!event) return null;
    let mime = '';
    if (kind === 'pdf') {
      if (!/\.pdf$/i.test(file.name)) { noticeFn('Upload een PDF-bestand. Een PowerPoint exporteer je eerst naar PDF (Bestand → Exporteren → PDF).', 'error'); return null; }
      mime = 'application/pdf';
    } else {
      mime = audioMimeType(file);
      if (!mime) { noticeFn('Dit audioformaat wordt niet ondersteund. Gebruik MP3, WAV, OGG, M4A/MP4, AAC, FLAC, OPUS of WebM.', 'error'); return null; }
    }
    if (file.size > 50 * 1024 * 1024) { noticeFn('Het bestand mag maximaal 50 MB zijn.', 'error'); return null; }
    setUploading(true);
    try {
      let asset: Asset;
      if (supabase && authSession) {
        const path = `${event.id}/${kind === 'audio' ? 'audio-' : ''}${Date.now()}-${cleanFileName(file.name)}`;
        const { error: uploadError } = await supabase.storage.from('quiz-presentations').upload(path, file, { contentType: mime, upsert: false });
        if (uploadError) throw uploadError;
        const { data, error } = await supabase.from('quiz_assets').insert({ event_id: event.id, round_id: null, original_name: file.name, storage_path: path, mime_type: mime }).select('*').single();
        if (error) { await supabase.storage.from('quiz-presentations').remove([path]); throw error; }
        const { data: signed, error: signedError } = await supabase.storage.from('quiz-presentations').createSignedUrl(path, 60 * 60 * 4);
        if (signedError || !signed?.signedUrl) {
          await supabase.from('quiz_assets').delete().eq('id', (data as Asset).id);
          await supabase.storage.from('quiz-presentations').remove([path]);
          throw signedError ?? new Error('Geen leeslink voor dit bestand gekregen.');
        }
        signedUrlCache.set(path, { url: signed.signedUrl, createdAt: Date.now() });
        asset = { ...(data as Asset), signed_url: signed.signedUrl };
      } else {
        asset = { id: `local-${kind}-${Date.now()}`, event_id: event.id, round_id: null, original_name: file.name, storage_path: '', mime_type: mime, signed_url: URL.createObjectURL(file) };
      }
      setLocalBundle((old) => ({ ...old, assets: [asset, ...old.assets] }));
      noticeFn(`“${asset.original_name}” is geüpload. De beamer is niet gewijzigd.`);
      return asset;
    } catch (e) { noticeFn(`Upload mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); return null; }
    finally {
      setUploading(false);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
      if (audioInputRef.current) audioInputRef.current.value = '';
    }
  }

  async function deleteAsset(asset: Asset) {
    const ev = bundleRef.current.event;
    const usedBy = (ev?.quiz_timeline ?? []).find((s) => s.assetId === asset.id || s.audioAssetId === asset.id);
    if (usedBy) { noticeFn(`“${asset.original_name}” wordt gebruikt in de stap “${usedBy.title}”. Pas of verwijder eerst die stap in het draaiboek.`, 'error'); return; }
    if (ev?.current_asset_id === asset.id && ev.presentation_mode === 'slides' && ev.status === 'live') { noticeFn('Dit bestand staat nu op de beamer. Zet eerst iets anders op het scherm.', 'error'); return; }
    if (!await confirm({ title: 'Bestand verwijderen?', body: `“${asset.original_name}” wordt definitief verwijderd.`, confirmLabel: 'Verwijderen', danger: true })) return;
    try {
      let warning = '';
      if (supabase && authSession) {
        const { data, error } = await supabase.from('quiz_assets').delete().eq('id', asset.id).select('id').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('Het bestand werd niet verwijderd. Herlaad de quiz en probeer opnieuw.');
        const { error: storageError } = await supabase.storage.from('quiz-presentations').remove([asset.storage_path]);
        if (storageError) warning = ` Het bestand zelf kon niet uit de opslag worden gehaald (${storageError.message}).`;
      } else if (asset.signed_url?.startsWith('blob:')) URL.revokeObjectURL(asset.signed_url);
      forgetPdf(asset.id);
      setLocalBundle((old) => ({ ...old, assets: old.assets.filter((a) => a.id !== asset.id) }));
      noticeFn(`Bestand verwijderd.${warning}`, warning ? 'error' : 'success');
    } catch (e) { noticeFn(`Verwijderen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }

  // ───────────────────────── Plan (draaiboek) ─────────────────────────
  async function savePlan(next: TimelineStep[], cursor: number) {
    const safe = Math.max(-1, Math.min(cursor, next.length - 1));
    const ev = bundleRef.current.event;
    if (!ev) return;
    // If the live step was deleted while the quiz runs, put the beamer on whatever now sits in that slot.
    const removedLive = cursor >= 0 && ev.current_timeline_step === cursor && next[safe]?.id !== ev.quiz_timeline?.[cursor]?.id && ev.status === 'live';
    await updateEvent({ quiz_timeline: next, current_timeline_step: safe });
    if (removedLive && safe >= 0) {
      const f = buildFrames(next, (id) => (id ? pageCountsRef.current[id] || undefined : undefined), participantCountRef.current, bundleRef.current.teams.length, bundleRef.current.event?.zuipbeker?.revealMode ?? 'top3').find((x) => x.stepIndex === safe);
      if (f) await showFrame(f, 'jump');
    }
  }

  // ───────────────────────── Sponsors & prizes live in the plan too ─────────────────────────
  function changeSponsors(patch: Partial<TimelineStep> | null) {
    const tl = bundleRef.current.event?.quiz_timeline ?? [];
    const i = tl.findIndex((x) => x.kind === 'sponsors');
    const cursor = Number(bundleRef.current.event?.current_timeline_step ?? -1);
    if (patch === null) { if (i >= 0) void savePlan(tl.filter((_, k) => k !== i), cursorAfterRemoval(cursor, i, tl.length - 1)); return; }
    if (i < 0) { void savePlan([...tl, { id: newStepId(), kind: 'sponsors', title: 'Sponsorscherm', page: 1, intervalSeconds: 8, ...patch }], cursor); return; }
    void savePlan(tl.map((x, k) => (k === i ? { ...x, ...patch } : x)), cursor);
  }
  async function uploadSponsorPdf(file: File) {
    const asset = await uploadFile(file, 'pdf');
    if (asset) changeSponsors({ assetId: asset.id, page: 1, endPage: undefined });
  }
  // Changes run one after the other and read the newest saved plan, so two quick edits (e.g. a prize text and then an animation) never overwrite each other.
  const ceremonyQueueRef = useRef<Promise<void>>(Promise.resolve());
  /** Patch one of the prize-ceremony steps (normal places or the schiftingsvraag card). */
  function changePrizeStep(kind: 'ceremony' | 'tiebreakCeremony', change: StepChange) {
    ceremonyQueueRef.current = ceremonyQueueRef.current.then(async () => {
      const tl = bundleRef.current.event?.quiz_timeline ?? [];
      const cursor = Number(bundleRef.current.event?.current_timeline_step ?? -1);
      const stepIndex = tl.findIndex((x) => x.kind === kind);
      if (stepIndex < 0) return;
      const step = tl[stepIndex];
      const patch = typeof change === 'function' ? change(step) : change;
      const updated: TimelineStep = { ...step, ...patch };
      const next = tl.map((x, i) => (i === stepIndex ? updated : x));
      const liveId = cursor >= 0 ? tl[cursor]?.id : undefined;
      const nextCursor = liveId
        ? (() => { const found = next.findIndex((x) => x.id === liveId); return found >= 0 ? found : Math.max(-1, Math.min(cursor, next.length - 1)); })()
        : (cursor >= 0 ? Math.min(cursor, next.length - 1) : cursor);
      await savePlan(next, nextCursor);
    }).catch(() => undefined);
  }
  function addPrizeStep(kind: 'ceremony' | 'tiebreakCeremony') {
    const tl = bundleRef.current.event?.quiz_timeline ?? [];
    const cursor = Number(bundleRef.current.event?.current_timeline_step ?? -1);
    if (tl.some((x) => x.kind === kind)) return;
    const step: TimelineStep = kind === 'ceremony'
      ? { id: newStepId(), kind: 'ceremony', title: 'Prijsuitreiking rondes', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] }
      : { id: newStepId(), kind: 'tiebreakCeremony', title: 'Prijsuitreiking schiftingsvraag', ceremonyPrizes: [] };
    const firstSponsor = tl.findIndex((x) => x.kind === 'sponsors');
    void savePlan(firstSponsor < 0 ? [...tl, step] : [...tl.slice(0, firstSponsor), step, ...tl.slice(firstSponsor)], cursor);
  }
  async function removeCeremony() {
    const tl = bundleRef.current.event?.quiz_timeline ?? [];
    const i = tl.findIndex((x) => x.kind === 'ceremony');
    if (i < 0) return;
    if (!await confirm({ title: 'Prijsuitreiking verwijderen?', body: 'De prijsuitreiking van de rondes en alle ingestelde prijzen worden verwijderd.', confirmLabel: 'Verwijderen', danger: true })) return;
    void savePlan(tl.filter((_, k) => k !== i), cursorAfterRemoval(Number(bundleRef.current.event?.current_timeline_step ?? -1), i, tl.length - 1));
  }

  // ───────────────────────── Music ─────────────────────────
  function bindAudioPlayer(url: string) {
    const player = new Audio(url);
    player.volume = 0.7;
    audioPlayerRef.current = player;
    return player;
  }
  function stopMusic() {
    const player = audioPlayerRef.current;
    if (player) { player.pause(); try { player.currentTime = 0; } catch { /* stream not loaded yet */ } }
  }

  // ───────────────────────── Live navigation ─────────────────────────
  type How = 'forward' | 'back' | 'jump' | 'restore';

  /** Put one frame (= one step, or one PDF page of a step) on the beamer. */
  async function showFrame(target: Frame, how: How, ceremonyConfigOverride?: ReturnType<typeof ceremonyConfigOf>): Promise<boolean> {
    const ev = bundleRef.current.event;
    if (!ev) return false;
    const tl = ev.quiz_timeline ?? [];
    const step = tl[target.stepIndex];
    if (!step) return false;
    const enteringStep = target.stepIndex !== Number(ev.current_timeline_step ?? -1);
    const patch: Partial<QuizEvent> = { current_timeline_step: target.stepIndex, status: 'live', screen_override: null };
    if (step.roundId) patch.current_round_id = step.roundId;
    let audioToPlay: Asset | undefined;
    const fail = (text: string) => { noticeFn(`${text} Pas het draaiboek aan.`, 'error'); return false; };

    if (step.kind === 'pdf' || (step.kind === 'music' && step.assetId)) {
      if (!step.assetId) return fail(`Stap “${step.title}” heeft geen PDF.`);
      const err = assetProblem(step.assetId, true);
      if (err) return fail(`Stap “${step.title}”: ${err}`);
      patch.current_asset_id = step.assetId;
      patch.current_slide_index = target.page ?? 1;
      patch.presentation_mode = 'slides';
      patch.presentation_message = '';
    }
    if (step.kind === 'submission') {
      patch.presentation_mode = 'message';
      patch.presentation_message = step.message?.trim() || 'NU INDIENEN AUB';
    } else if (step.kind === 'black') { patch.presentation_mode = 'black'; patch.presentation_message = ''; }
    else if (step.kind === 'pause') { patch.presentation_mode = 'waiting'; patch.presentation_message = step.message?.trim() || 'PAUZE'; }
    else if (step.kind === 'standings') {
      patch.presentation_mode = 'standings';
      if (step.zuipbeker) {
        const data = bundleRef.current.event?.zuipbeker;
        const rows = zuipbekerRanking(bundleRef.current.teams, data);
        const reveal = Math.max(0, target.reveal ?? 0);
        patch.presentation_message = encodeZuipbeker({
          title: data?.orderSessionName ? `Zuipbeker · ${data.orderSessionName}` : 'Zuipbeker',
          rows,
          reveal,
          rankBy: zuipbekerRankBy(data),
          revealMode: data?.revealMode ?? 'top3',
          revealOrder: data?.revealOrder ?? 'winnerFirst',
          ...(data?.winnerPrize?.trim() ? { winnerPrize: data.winnerPrize.trim() } : {}),
        });
        patch.current_slide_index = reveal + 1; // database requires >= 1
      } else {
        patch.presentation_message = encodeStandings(step.standingsMode ?? 'full');
      }
    }
    else if (step.kind === 'ceremony') {
      patch.presentation_mode = 'standings';
      patch.presentation_message = target.finalRanking
        ? encodeStandings('full')
        : encodeCeremony(target.reveal ?? 0, ceremonyConfigOverride ?? ceremonyConfigOf(step), target.podiumIntro);
      patch.current_slide_index = target.cursor ?? (target.reveal ?? 0) + 1; // database requires >= 1
    }
    else if (step.kind === 'tiebreakCeremony') {
      patch.presentation_mode = 'standings';
      const reveal = Math.max(0, target.reveal ?? 0);
      patch.presentation_message = reveal === 0 ? encodeTiebreakAnnouncement() : encodeTiebreakCard();
      patch.current_slide_index = reveal + 1;
    }
    else if (step.kind === 'music') {
      if (!step.audioAssetId) return fail(`Stap “${step.title}” heeft geen muziekbestand.`);
      const err = assetProblem(step.audioAssetId, false);
      if (err) return fail(`Stap “${step.title}”: ${err}`);
      if (!step.assetId) { patch.presentation_mode = 'slides'; patch.presentation_message = ''; if (!ev.current_asset_id) patch.presentation_mode = 'waiting'; }
      if (enteringStep && (how === 'forward' || how === 'jump') && step.autoPlayMusic !== false) audioToPlay = bundleRef.current.assets.find((a) => a.id === step.audioAssetId);
    }

    // Start audio right away (inside the user's click/key press) so the browser allows it.
    if (how !== 'restore' && enteringStep) stopMusic();
    let autoplay: Promise<boolean> | undefined;
    if (audioToPlay?.signed_url) {
      autoplay = bindAudioPlayer(audioToPlay.signed_url).play().then(() => true).catch(() => false);
    }
    const saved = await updateEvent(patch);
    if (!saved) { if (autoplay) stopMusic(); return false; }
    if (autoplay && !(await autoplay)) { stopMusic(); noticeFn('De stap staat live, maar de browser blokkeerde het automatisch afspelen van de muziek.', 'error'); }
    return true;
  }

  function currentNav() {
    const ev = bundleRef.current.event!;
    const tl = ev.quiz_timeline ?? [];
    const fr = buildFrames(tl, (id) => (id ? pageCountsRef.current[id] || undefined : undefined), participantCountRef.current, bundleRef.current.teams.length, bundleRef.current.event?.zuipbeker?.revealMode ?? 'top3');
    const direct = parseDirectOverlay(ev.presentation_message);
    const idx = findFrameIndex(fr, Number(ev.current_timeline_step ?? -1), direct ? direct.prevPage : Math.max(1, Number(ev.current_slide_index ?? 1)));
    const step = idx >= 0 ? tl[fr[idx].stepIndex] : undefined;
    const overlay = direct !== null || (idx >= 0 && ((ev.presentation_mode ?? 'waiting') !== expectedMode(step) || parseSponsors(ev.presentation_message) !== null));
    return { ev, tl, fr, idx, step, overlay };
  }
  /** Run navigation actions one after the other, so fast clicker presses are never lost or mixed up. */
  function enqueue(task: () => Promise<unknown>) {
    setPendingNav((n) => n + 1);
    navQueueRef.current = navQueueRef.current.then(task).then(() => undefined, () => undefined).then(() => setPendingNav((n) => n - 1));
  }

  function goNext() {
    enqueue(async () => {
      const { ev, tl, fr, idx, step, overlay } = currentNav();
      if (ev.status === 'finished') { noticeFn('De quiz is afgerond. Gebruik “Quiz heropenen” om verder te gaan.', 'info'); return; }
      if (!fr.length) { noticeFn('Het draaiboek is leeg.', 'info'); return; }
      if (idx < 0) {
        if (!isHostRole(roleRef.current)) { noticeFn('Wacht tot de host de quiz start.', 'info'); return; }
        if (problems.length && !await confirm({ title: 'Toch starten?', body: `Er zijn nog ${problems.length} problemen in het draaiboek (bv. “${problems[0].text}”).`, confirmLabel: 'Starten' })) return;
        await showFrame(fr[0], 'jump');
        return;
      }
      if (overlay) { await showFrame(fr[idx], 'restore'); return; }
      const nf = nextFrame(fr, idx);
      if (!nf) { noticeFn('Dit was het laatste scherm. Klik op “Quiz afronden” om de eindstand te tonen.', 'info'); return; }
      void tl;
      await showFrame(nf, 'forward');
    });
  }
  function goPrev() {
    enqueue(async () => {
      const { ev, fr, idx, overlay } = currentNav();
      if (ev.status === 'finished' || idx < 0) return;
      if (overlay) { await showFrame(fr[idx], 'restore'); return; }
      const pf = previousFrame(fr, idx);
      if (!pf) { noticeFn('Je zit al op het eerste scherm.', 'info'); return; }
      await showFrame(pf, 'back');
    });
  }
  function jumpTo(stepIndex: number) {
    enqueue(async () => {
      const { fr, ev } = currentNav();
      if (ev.status === 'finished') return;
      const f = fr.find((x) => x.stepIndex === stepIndex);
      if (f) await showFrame(f, 'jump');
    });
  }
  /**
   * Show one pause or hand-in moment directly on the beamer, without touching
   * current_timeline_step. The draaiboek stays exactly where it is; "Terug naar
   * de quiz" restores the current frame and page.
   */
  function showPauseOrSubmission(stepIndex: number) {
    enqueue(async () => {
      const { ev, tl, fr, idx, overlay } = currentNav();
      if (ev.status === 'finished') return;
      const step = tl[stepIndex];
      const pause = step ? isPauseStep(step) : false;
      const submission = step ? isSubmissionStep(step) : false;
      if (!step || (!pause && !submission)) return;
      const kind = pause ? 'pause' : 'submission';
      const screen = step.kind === 'pause' || step.kind === 'submission';
      const existing = parseDirectOverlay(ev.presentation_message);
      const prevPage = existing ? existing.prevPage : Math.max(1, Number(ev.current_slide_index ?? 1));
      if (screen) {
        // Already showing this exact screen as the normal frame: nothing to change.
        if (idx >= 0 && !overlay && fr[idx].stepIndex === stepIndex) return;
        const text = step.message?.trim() || (step.kind === 'pause' ? 'PAUZE' : 'NU INDIENEN AUB');
        stopMusic();
        await updateEvent({
          presentation_mode: step.kind === 'pause' ? 'waiting' : 'message',
          presentation_message: encodeDirectOverlay({ prevPage, kind, stepId: step.id, text }),
        });
        return;
      }
      if (!step.assetId) { noticeFn(`Stap “${step.title}” heeft geen PDF.`, 'error'); return; }
      const err = assetProblem(step.assetId, true);
      if (err) { noticeFn(`Stap “${step.title}”: ${err}`, 'error'); return; }
      const page = stepPageRange(step, (id) => (id ? pageCountsRef.current[id] || undefined : undefined))?.start ?? 1;
      if (idx >= 0 && !overlay && fr[idx].stepIndex === stepIndex && ev.presentation_mode === 'slides' && ev.current_asset_id === step.assetId && Math.max(1, Number(ev.current_slide_index ?? 1)) === page) return;
      stopMusic();
      await updateEvent({
        current_asset_id: step.assetId,
        current_slide_index: page,
        presentation_mode: 'slides',
        presentation_message: encodeDirectOverlay({ prevPage, kind, stepId: step.id, text: '' }),
      });
    });
  }
  /** Ceremony shortcuts: show every place at once, start over, or skip the whole ceremony. */
  function ceremonyAction(action: 'all' | 'restart' | 'skip') {
    enqueue(async () => {
      const { ev, tl, fr, idx } = currentNav();
      if (ev.status === 'finished' && action !== 'skip') { noticeFn('De quiz is afgerond. Heropen de quiz om de prijsuitreiking opnieuw te tonen.', 'info'); return; }
      const stepIndex = tl.findIndex((st) => st.kind === 'ceremony');
      if (stepIndex < 0) { noticeFn('Er is nog geen prijsuitreiking in het draaiboek.', 'info'); return; }
      const step = tl[stepIndex];
      if (action === 'skip') {
        const after = fr.find((f, i) => i > idx && f.stepIndex > stepIndex);
        if (after) { await showFrame(after, 'jump'); return; }
        void finishQuiz();
        return;
      }
      const config = ceremonyConfigOf(step);
      // 'Alles tonen' must override a saved top-N limit and reveal every team.
      const revealConfig = action === 'all' ? ceremonyConfigForRevealAll(config) : config;
      const events = ceremonyEvents(participantCountRef.current, revealConfig);
      const reveal = action === 'all' ? events.length : 0;
      await showFrame({ stepIndex, page: null, reveal }, 'jump', revealConfig);
    });
  }
  function startQuiz() {
    if (!isHostRole(roleRef.current)) { noticeFn('Alleen de host kan de quiz starten. Wacht tot de host start.', 'info'); return; }
    goNext();
  }
  function backToQuiz() {
    enqueue(async () => {
      const { ev, fr, idx } = currentNav();
      if (ev.status === 'finished') { await updateEvent({ presentation_mode: 'standings', presentation_message: '', screen_override: null }); return; }
      if (idx >= 0) await showFrame(fr[idx], 'restore');
      else await updateEvent({ presentation_mode: 'waiting', presentation_message: '', screen_override: null });
    });
  }
  function showOverlay(mode: 'black' | 'standings' | 'waiting' | 'message' | 'sponsors') {
    enqueue(async () => {
      const { ev, tl, fr, idx, overlay } = currentNav();
      const directNow = parseDirectOverlay(ev.presentation_message);
      const sponsorsNow = parseSponsors(ev.presentation_message) !== null;
      const sameOverlay = mode === 'sponsors' ? sponsorsNow : !sponsorsNow && ev.presentation_mode === mode && !directNow;
      if (sameOverlay && (overlay || idx < 0)) {
        if (ev.status === 'finished') { await updateEvent({ presentation_mode: 'standings', presentation_message: '', screen_override: null }); return; }
        if (idx >= 0) await showFrame(fr[idx], 'restore');
        // Before the start: toggling a manual screen off returns to the default pre-start state
        // (automatic sponsors, or "Klaar" when none are configured). "Wachtscherm" keeps its choice.
        else await updateEvent({ presentation_mode: 'waiting', presentation_message: '', screen_override: mode === 'waiting' ? 'waiting' : null });
        return;
      }
      if (mode === 'sponsors') {
        const sp = tl.find((st) => st.kind === 'sponsors' && st.assetId);
        if (!sp?.assetId) { noticeFn('Er is nog geen sponsor-PDF ingesteld. Doe dat bij “Sponsors” in de voorbereiding.', 'info'); return; }
        const err = assetProblem(sp.assetId, true);
        if (err) { noticeFn(`Sponsorscherm: ${err}`, 'error'); return; }
        const range = stepPageRange(sp, (id) => (id ? pageCountsRef.current[id] || undefined : undefined));
        stopMusic();
        await updateEvent({ presentation_mode: 'slides', current_asset_id: sp.assetId, current_slide_index: range?.start ?? 1, presentation_message: encodeSponsors({ seconds: sp.intervalSeconds ?? 8, start: range?.start ?? 1, end: range?.end ?? 1 }), screen_override: null });
        return;
      }
      if (mode !== 'standings') stopMusic();
      const directMode = tl.find((st) => st.kind === 'standings' && st.roundId)?.standingsMode ?? 'order';
      await updateEvent({
        presentation_mode: mode,
        presentation_message: mode === 'waiting' ? (idx < 0 ? '' : 'PAUZE') : mode === 'message' ? 'NU INDIENEN AUB' : mode === 'standings' ? encodeStandings(directMode) : '',
        // An explicit "Wachtscherm" before the start must survive a reload instead of
        // being replaced by the automatic sponsor screen.
        screen_override: mode === 'waiting' && idx < 0 ? 'waiting' : null,
        ...(directNow ? { current_slide_index: directNow.prevPage } : {}),
      });
    });
  }
  /** Back to the very beginning: as if the quiz had not started yet (points can optionally be wiped too). */
  async function resetQuiz() {
    const ev = bundleRef.current.event;
    if (!ev) return;
    if (!await confirm({ title: 'Opnieuw beginnen?', body: 'De quiz gaat terug naar het begin: nog niet gestart, het beamerscherm wacht weer, afgevinkte antwoordbladen worden gewist. Je draaiboek, teams en aanwezigheid blijven bestaan.', confirmLabel: 'Opnieuw beginnen' })) return;
    const wipePoints = await confirm({ title: 'Punten wissen?', body: 'Wil je ook alle ingegeven punten wissen? Handig na een test.', confirmLabel: 'Ja, punten wissen', cancelLabel: 'Nee, punten bewaren', danger: true });
    await navQueueRef.current;
    stopMusic();
    const cleared = (ev.quiz_timeline ?? []).map((st) => { const { receivedTeamIds: _r, completed: _c, ...rest } = st; void _r; void _c; return rest as TimelineStep; });
    try {
      if (wipePoints) {
        if (supabase && authSession) { const { error } = await supabase.from('quiz_scores').delete().eq('event_id', ev.id); if (error) throw error; }
        setLocalBundle((old) => ({ ...old, scores: [] }));
        setScoreDrafts({});
      }
      const ok = await updateEvent({ status: 'setup', current_timeline_step: -1, current_slide_index: 1, current_round_id: null, current_asset_id: null, presentation_mode: 'waiting', presentation_message: '', screen_override: null, quiz_timeline: cleared });
      if (ok) noticeFn(wipePoints ? 'Opnieuw begonnen. De punten zijn gewist.' : 'Opnieuw begonnen. De punten zijn bewaard.', 'success');
    } catch (e) { noticeFn(`Opnieuw beginnen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }
  async function reopenAttendance() {
    if (!bundle.event) return;
    try {
      if (supabase && authSession) {
        const { error } = await supabase.rpc('set_quiz_attendance_confirmed', { p_event_id: bundle.event.id, p_confirmed: false });
        if (error) {
          if (isHostRole(roleRef.current) && (error.code === 'PGRST202' || /does not exist|schema cache/i.test(error.message))) {
            const { error: directError } = await supabase.from('quiz_events').update({ attendance_confirmed: false }).eq('id', bundle.event.id);
            if (directError) throw directError;
          } else {
            throw error;
          }
        }
      }
      setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
      noticeFn('Aanwezigheid weer open gezet. Tot je opnieuw bevestigt, tellen alle teams mee.', 'success');
    } catch (e) {
      if (supabase && authSession && isNetworkError(e)) {
        enqueueOffline({ kind: 'attendance-confirmed', eventId: bundle.event.id, confirmed: false });
        setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, attendance_confirmed: false } : null }));
        refreshOutboxStatus();
        noticeFn('Aanwezigheid lokaal heropend. De wijziging wordt verstuurd zodra de verbinding terug is.', 'info');
        return;
      }
      noticeFn(`Heropenen mislukt: ${errorText(e, 'onbekende fout')}`, 'error');
    }
  }
  /** Host writes the zuipbeker snapshot; ceremony/beamer can then work offline. */
  async function saveZuipbeker(data: ZuipbekerData): Promise<boolean> {
    if (!bundle.event) return false;
    try {
      if (supabase && authSession) {
        const { error } = await supabase.rpc('set_quiz_zuipbeker', { p_event_id: bundle.event.id, p_data: data });
        if (error) {
          if (isHostRole(roleRef.current) && (error.code === 'PGRST202' || /does not exist|schema cache/i.test(error.message))) {
            const fallback = await supabase.from('quiz_events').update({ zuipbeker: data, updated_at: new Date().toISOString() }).eq('id', bundle.event.id).select('id').maybeSingle();
            if (fallback.error) throw fallback.error;
            if (!fallback.data) throw new Error('De zuipbeker-gegevens werden niet opgeslagen.');
          } else {
            throw error;
          }
        }
      }
      setLocalBundle((old) => ({ ...old, event: old.event ? { ...old.event, zuipbeker: data } : null }));
      // If the zuipbeker is already on the beamer, refresh it right away so a prize
      // typed during the reveal shows up without showing the screen again.
      const onScreen = parseZuipbeker(bundleRef.current.event?.presentation_message);
      if (onScreen) {
        const rows = zuipbekerRanking(bundleRef.current.teams, data);
        const reveal = onScreen.reveal ?? rows.length;
        await updateEvent({
          presentation_message: encodeZuipbeker({
            title: onScreen.title,
            rows,
            reveal,
            rankBy: zuipbekerRankBy(data),
            revealMode: data.revealMode ?? onScreen.revealMode ?? 'top3',
            revealOrder: data.revealOrder ?? onScreen.revealOrder ?? 'winnerFirst',
            ...(data.winnerPrize?.trim() ? { winnerPrize: data.winnerPrize.trim() } : {}),
          }),
          current_slide_index: reveal + 1,
        });
      }
      return true;
    } catch (e) {
      noticeFn(`Zuipbeker opslaan mislukt: ${errorText(e, 'onbekende fout')}`, 'error');
      return false;
    }
  }

  function showZuipbeker(rows: ZuipbekerRow[], title: string) {
    enqueue(async () => {
      const ev = bundleRef.current.event;
      if (!ev) return;
      // Prefer the zuipbeker step from the draaiboek: title → lower podium places → winner/second in the selected order.
      let tl = ev.quiz_timeline ?? [];
      let stepIndex = tl.findIndex(isZuipbekerStep);
      if (stepIndex < 0) {
        // The quick button must work during the party too, even when the planner was
        // never opened: add the reveal step once, before the ceremony if there is one.
        const step: TimelineStep = { id: newStepId(), kind: 'standings', title: 'Zuipbeker', standingsMode: 'full', zuipbeker: true };
        const ceremonyIndex = tl.findIndex((s) => s.kind === 'ceremony' || s.kind === 'tiebreakCeremony');
        const at = ceremonyIndex >= 0 ? ceremonyIndex : tl.length;
        const next = [...tl.slice(0, at), step, ...tl.slice(at)];
        await savePlan(next, Number(ev.current_timeline_step ?? -1));
        tl = next;
        stepIndex = at;
        noticeFn('Zuipbeker-stap toegevoegd aan het draaiboek.', 'info');
      }
      if (stepIndex >= 0) {
        const fr = buildFrames(tl, (id) => (id ? pageCountsRef.current[id] || undefined : undefined), participantCountRef.current, bundleRef.current.teams.length, bundleRef.current.event?.zuipbeker?.revealMode ?? 'top3');
        const first = fr.findIndex((f) => f.stepIndex === stepIndex);
        if (first >= 0) { await showFrame(fr[first], 'jump'); return; }
      }
      // Last resort: never dump all places, start on the title screen.
      stopMusic();
      const prize = bundleRef.current.event?.zuipbeker?.winnerPrize?.trim();
      const rankBy = zuipbekerRankBy(bundleRef.current.event?.zuipbeker);
      const ok = await updateEvent({ presentation_mode: 'standings', presentation_message: encodeZuipbeker({ title, rows, reveal: 0, rankBy, revealMode: bundleRef.current.event?.zuipbeker?.revealMode ?? 'top3', revealOrder: bundleRef.current.event?.zuipbeker?.revealOrder ?? 'winnerFirst', ...(prize ? { winnerPrize: prize } : {}) }), current_slide_index: 1 });
      if (ok) noticeFn('Zuipbeker staat op de beamer.', 'info');
    });
  }

  /** Save what the quizmaster wants to say on one slide (edited live or in the planner). */
  function saveNote(stepIndex: number, key: string, text: string) {
    const ev = bundleRef.current.event;
    if (!ev) return;
    void savePlan(withNote(ev.quiz_timeline ?? [], stepIndex, key, text), Number(ev.current_timeline_step ?? -1));
  }
  async function finishQuiz() {
    const ev = bundleRef.current.event;
    if (!ev) return;
    if (!isHostRole(roleRef.current)) { noticeFn('Alleen de host kan de quiz afronden.', 'info'); return; }
    if (ev.status === 'finished') { noticeFn('Deze quiz is al afgerond.', 'info'); return; }
    if (scoreSaveInProgressRef.current.size > 0 || savingScores) { noticeFn('Punten worden nog opgeslagen. Rond pas af als dat klaar is.', 'info'); return; }
    if (Object.keys(scoreDrafts).length > 0) { setTab('scores'); noticeFn('Er staan nog niet-opgeslagen punten klaar. Sla ze eerst op.', 'error'); return; }
    if (!await confirm({ title: 'Quiz afronden?', body: 'De eindstand komt op de beamer. Je kan de quiz daarna nog heropenen.', confirmLabel: 'Afronden' })) return;
    const directNow = parseDirectOverlay(ev.presentation_message);
    if (await updateEvent({ status: 'finished', current_round_id: null, presentation_mode: 'standings', presentation_message: '', screen_override: null, ...(directNow ? { current_slide_index: directNow.prevPage } : {}) })) {
      stopMusic();
      noticeFn('Quiz afgerond. De eindstand staat op de beamer.');
    }
  }
  function reopenQuiz() {
    enqueue(async () => {
      if (!await updateEvent({ status: 'live' })) return;
      const { fr, idx } = currentNav();
      if (idx >= 0) await showFrame(fr[idx], 'restore'); else await updateEvent({ presentation_mode: 'waiting', presentation_message: '', screen_override: null });
    });
  }

  // Operator krijgt meteen het avondscherm; voorbereiden is voor de host.
  useEffect(() => {
    if (role === 'operator') setTab('live');
  }, [role]);

  // Keep the screen on during the quiz (needs one click or key press; browsers do not allow it earlier).
  const [awake, setAwake] = useState(false);
  useEffect(() => onAwakeChange(setAwake), []);
  useEffect(() => {
    if (tab !== 'live') return;
    const start = () => { void keepAwake(); };
    window.addEventListener('pointerdown', start, { once: true });
    window.addEventListener('keydown', start, { once: true });
    return () => { window.removeEventListener('pointerdown', start); window.removeEventListener('keydown', start); };
  }, [tab]);

  // ───────────────────────── Tiebreak question ─────────────────────────
  async function addTiebreakRound(answer: string) {
    const ev = bundleRef.current.event;
    if (!isValidPointsInput(answer)) { noticeFn('Vul een geldig, positief getal in met maximaal 2 decimalen (maximaal 999999,99).', 'error'); return; }
    if (!ev) return;
    if (bundleRef.current.rounds.some(isTiebreakRound)) { noticeFn('Er is al een schiftingsvraag.', 'info'); return; }
    const order = bundleRef.current.rounds.reduce((m, r) => Math.max(m, r.round_order), 0) + 1;
    const row = { event_id: ev.id, name: 'Schiftingsvraag', description: tiebreakDescription(answer), max_points: 999999.99, round_order: order };
    try {
      let created: Round;
      if (supabase && authSession) {
        const { data, error } = await supabase.from('quiz_rounds').insert(row).select('*').single();
        if (error) throw error;
        created = data as Round;
      } else created = { ...row, id: `local-round-${Date.now()}` } as Round;
      setLocalBundle((old) => ({ ...old, rounds: [...old.rounds, created].sort((a, b) => a.round_order - b.round_order) }));
      noticeFn('Schiftingsvraag toegevoegd. Vul het juiste antwoord in en daarna wat elk team schreef.', 'success');
    } catch (e) { noticeFn(`Toevoegen mislukt: ${errorText(e, 'onbekende fout')}`, 'error'); }
  }
  async function saveTiebreakAnswer(round: Round, answer: string) {
    if (!isValidPointsInput(answer)) { noticeFn('Het juiste antwoord moet een getal van 0 tot 999999,99 zijn met maximaal 2 decimalen.', 'error'); return; }
    await saveRoundPatch(round, { description: tiebreakDescription(answer) });
  }

  // Keyboard / presentation clicker (only on the live screen, never while typing).
  const navKeysRef = useRef({ goNext, goPrev, showOverlay, finishQuiz });
  navKeysRef.current = { goNext, goPrev, showOverlay, finishQuiz };
  useEffect(() => {
    if (tab !== 'live') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // While the pause/hand-in slide chooser is open, the keys belong to that dialog.
      if (document.querySelector('[data-live-picker]')) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (t && t.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return; // let a focused button act normally
      const k = navKeysRef.current;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); k.goNext(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); k.goPrev(); }
      else if (e.key === 'b' || e.key === 'B' || e.key === '.') { e.preventDefault(); k.showOverlay('black'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab]);

  function exportCSV() {
    const rows = [
      ['Plaats', 'Team', ...bundle.rounds.map((r) => r.name), 'Totaal'],
      ...sortedStanding.map((row, i) => [String(i + 1), row.team.name, ...bundle.rounds.map((r) => { const s = scoreFor(bundle.scores, row.team.id, r.id); return s ? String(s.points) : ''; }), String(row.total)]),
    ];
    const csv = rows.map((row) => row.map((cell) => {
      const value = String(cell).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\r\n?|\n/g, ' ');
      const safe = /^[\s]*[=+@-]/.test(value) ? `'${value}` : value;
      return `"${safe.replace(/"/g, '""')}"`;
    }).join(';')).join('\r\n');
    const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${(bundle.event?.name ?? 'KLJ-quiz').replace(/[^a-z0-9_-]+/gi, '-')}-scores.csv`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** New quiz with the same rounds, files and plan (no teams, no points). Ideal for the next edition. */
  async function duplicateQuiz() {
    const ev = bundleRef.current.event;
    if (!ev) return;
    if (!supabase || !authSession) { noticeFn('Quiz kopiëren werkt alleen met Supabase gekoppeld (niet in de lokale demo).', 'info'); return; }
    if (!await confirm({ title: 'Quiz kopiëren?', body: `“${ev.name}” wordt gekopieerd naar een nieuwe quiz. Rondes, bestanden en draaiboek worden overgenomen. Teams, punten en aanwezigheid beginnen leeg.`, confirmLabel: 'Kopiëren' })) return;
    setCopying(true);
    let newId = '';
    try {
      const src = bundleRef.current;
      const { data, error } = await supabase.rpc('create_quiz_event', { p_name: `${ev.name} (kopie)`, p_quiz_date: null, p_expected_teams: ev.expected_teams || 20, p_session_code: makeSessionCode() });
      if (error) throw error;
      newId = String(data);
      const roundMap = new Map<string, string>();
      const ordered = [...src.rounds].sort((a, b) => a.round_order - b.round_order);
      for (const r of ordered) {
        const { data: row, error: e } = await supabase.from('quiz_rounds').insert({ event_id: newId, name: r.name, description: r.description, max_points: r.max_points, round_order: r.round_order }).select('id').single();
        if (e) throw e;
        roundMap.set(r.id, String((row as { id: string }).id));
      }
      const assetMap = new Map<string, string>();
      for (const a of src.assets) {
        const newPath = `${newId}/${a.storage_path.split('/').slice(1).join('/')}`;
        const { error: copyError } = await supabase.storage.from('quiz-presentations').copy(a.storage_path, newPath);
        if (copyError) throw new Error(`Bestand “${a.original_name}” kopiëren mislukt: ${copyError.message}`);
        const { data: row, error: e } = await supabase.from('quiz_assets').insert({ event_id: newId, round_id: null, original_name: a.original_name, storage_path: newPath, mime_type: a.mime_type }).select('id').single();
        if (e) throw e;
        assetMap.set(a.id, String((row as { id: string }).id));
      }
      const { error: planError } = await supabase.from('quiz_events').update({ quiz_timeline: remapTimeline(ev.quiz_timeline ?? [], assetMap, roundMap), current_timeline_step: -1, screen_bg_color: ev.screen_bg_color ?? null, screen_text_color: ev.screen_text_color ?? null, screen_auto_contrast: ev.screen_auto_contrast !== false }).eq('id', newId);
      if (planError) throw planError;
      localStorage.setItem(ACTIVE_EVENT_KEY, newId);
      resetQuizScopedUi();
      setBundle(blankBundle());
      const loaded = await reloadUserData(newId);
      if (!loaded) throw new Error('De kopie is aangemaakt, maar kon niet volledig worden ingeladen. Herlaad de pagina om ze opnieuw te openen.');
      setTab('dashboard');
      noticeFn('Quiz gekopieerd. Je zit nu in de kopie: pas de naam aan bij Instellingen en voeg je teams toe.', 'success');
    } catch (e) {
      noticeFn(`Kopiëren mislukt: ${errorText(e, 'onbekende fout')}.${newId ? ' Er is een onvolledige kopie aangemaakt; je oorspronkelijke quiz is niet gewijzigd.' : ''}`, 'error');
    } finally { setCopying(false); }
  }

  function switchQuiz() {
    if (!isSupabaseConfigured) return;
    resetQuizScopedUi();
    rememberRole(null);
    localStorage.removeItem(ACTIVE_EVENT_KEY);
    setBundle(blankBundle());
    setTab('dashboard');
    noticeFn('Open een andere quiz met een sessiecode, of maak een nieuwe quiz.');
  }

  async function deleteQuiz() {
    const ev = bundleRef.current.event;
    if (!ev || !supabase || !authSession) return;
    if (roleRef.current !== 'owner') { noticeFn('Alleen de eigenaar kan een quiz verwijderen.', 'error'); return; }
    if (!await confirm({ title: 'Quiz verwijderen?', body: `“${ev.name}” wordt definitief verwijderd, samen met alle teams, rondes, scores en bestanden. Dit kan niet ongedaan worden gemaakt.`, confirmLabel: 'Definitief verwijderen', danger: true })) return;
    try {
      const paths = (bundleRef.current.assets ?? []).map((a) => a.storage_path).filter((p): p is string => Boolean(p));
      if (paths.length) {
        const { error: storageError } = await supabase.storage.from('quiz-presentations').remove(paths);
        if (storageError) throw storageError;
      }
      const { data, error } = await supabase.from('quiz_events').delete().eq('id', ev.id).select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('De quiz werd niet verwijderd. Controleer je toegangsrechten.');
      resetQuizScopedUi();
      rememberRole(null);
      localStorage.removeItem(ACTIVE_EVENT_KEY);
      setBundle(blankBundle());
      setTab('dashboard');
      noticeFn('Quiz verwijderd.', 'success');
    } catch (e) {
      noticeFn(`Verwijderen mislukt: ${errorText(e, 'onbekende fout')}`, 'error');
    }
  }

  async function logoutHost() {
    if (!await confirm({ title: 'Uitloggen?', body: 'De quiz en alle scores blijven bewaard.', confirmLabel: 'Uitloggen' })) return;
    resetQuizScopedUi();
    rememberRole(null);
    localStorage.removeItem(ACTIVE_EVENT_KEY);
    setBundle(blankBundle());
    setSessionCodeInput('');
    setAuthError('');
    if (!supabase) {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* local storage may be blocked */ }
      setBundle(blankBundle());
      setAuthSession(null);
      return;
    }
    logoutInProgressRef.current = true;
    setAuthLoading(true);
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      const { data, error: signInError } = await supabase!.auth.signInAnonymously();
      if (signInError) throw signInError;
      setAuthSession(data.session);
      setAuthError('');
      setTab('dashboard');
    } catch (e) {
      setAuthSession(null);
      setAuthError(`Uitloggen is afgerond, maar een nieuwe anonieme sessie starten mislukte. Herlaad of probeer opnieuw. ${errorText(e, '')}`);
    } finally {
      logoutInProgressRef.current = false;
      setAuthLoading(false);
    }
  }

  async function resetDemo() {
    if (isSupabaseConfigured) return;
    if (!await confirm({ title: 'Demo opnieuw instellen?', body: 'Alle lokale demogegevens worden vervangen door een nieuwe demo.', confirmLabel: 'Opnieuw instellen', danger: true })) return;
    const next = makeDemoBundle(); setBundle(next); setScoreDrafts({}); setTab('dashboard'); noticeFn('Demo teruggezet.');
  }

  function leaveQuiz() {
    resetQuizScopedUi();
    rememberRole(null);
    setPendingRole(null);
    setPresenterLoginCode('');
    setHostCreateOpen(false);
    try { localStorage.removeItem(ACTIVE_EVENT_KEY); } catch { /* ignore */ }
    setBundle(blankBundle());
    setSessionCodeInput('');
  }

  // QR-link: ?rol=punten&code=XXXX vult de code in en logt meteen in.
  useEffect(() => {
    if (!isSupabaseConfigured || !authSession || bundle.event || !pendingRole) return;
    const { role: urlRole, code } = readLoginParams();
    if (!urlRole || urlRole !== pendingRole || !code) return;
    const key = `${urlRole}:${code}:${authSession.user.id}`;
    if (autoJoinRef.current === key) return;
    autoJoinRef.current = key;
    if (!sessionCodeInput) setSessionCodeInput(code);
    void joinEvent(undefined, code);
  }, [authSession, bundle.event, pendingRole, sessionCodeInput]);

  // Beamer-QR: meteen door naar het beamerscherm.
  useEffect(() => {
    if (bundle.event) return;
    const { role: urlRole, code } = readLoginParams();
    if (urlRole !== 'presenter') return;
    window.location.replace(`./presenter.html${code ? `?code=${encodeURIComponent(code)}` : ''}`);
  }, [bundle.event]);


  if (isSupabaseConfigured && authLoading) return <LoadingScreen label="Laden…" />;
  if (isSupabaseConfigured && !authSession) return <AnonymousAuthScreen error={authError} onRetry={() => { void supabase?.auth.signInAnonymously().then(({ data, error }) => { if (error) setAuthError(error.message); else { setAuthError(''); setAuthSession(data.session); } }); }} />;
  if (isSupabaseConfigured && authSession && !bundle.event && !dataLoading) {
    if (!pendingRole) return <RolePickerScreen onPick={(pick) => {
      if (pick === 'presenter') { window.location.assign('./presenter.html'); return; }
      setSessionCodeInput('');
      setPendingRole(pick);
    }} />;
    return <RoleLoginScreen
      role={pendingRole}
      code={sessionCodeInput}
      setCode={setSessionCodeInput}
      onSubmit={(e) => void joinEvent(e)}
      onBack={() => { setPendingRole(null); setSessionCodeInput(''); setHostCreateOpen(false); }}
      joining={joiningSession}
      notice={notice}
      hostCreate={pendingRole === 'host' ? <HostCreatePanel open={hostCreateOpen} onToggle={() => setHostCreateOpen((v) => !v)} name={eventName} setName={setEventName} onCreate={createEvent} /> : null}
    />;
  }
  if (!bundle.event) return <LoadingScreen label={dataLoading ? 'Quizgegevens laden…' : 'Quiz openen…'} />;

  if (role === 'presenter') {
    return (
      <div className="role-redirect-page">
        <section className="panel role-redirect-card">
          <h1>Beamerscherm</h1>
          <div className="role-redirect-actions">
            <button className="btn btn-primary" onClick={() => window.location.assign(`./presenter.html${presenterLoginCode ? `?code=${encodeURIComponent(presenterLoginCode)}` : ''}`)}>Openen</button>
            <button className="btn btn-secondary" onClick={leaveQuiz}>Andere code</button>
          </div>
        </section>
      </div>
    );
  }
  if (role === 'scores') {
    return <NightScoresView bundle={bundle} selectedRoundId={selectedRoundId} setSelectedRoundId={setSelectedRoundId} savePoints={savePoints} onExit={leaveQuiz} />;
  }
  if (role === 'attendance') {
    return (
      <NightAttendanceView
        bundle={bundle}
        saveAttendance={saveAttendance}
        markAllPresent={markAllTeamsPresent}
        confirmAttendance={confirmAttendance}
        reopenAttendance={reopenAttendance}
        onExit={leaveQuiz}
      />
    );
  }

  const event = bundle.event;
  const hasPdf = bundle.assets.some(isPdfAsset);
  const ceremonyStep = timeline.find((x) => x.kind === 'ceremony');
  const tiebreakCeremonyStep = timeline.find((x) => x.kind === 'tiebreakCeremony');
  const sponsorStepAny = timeline.find((x) => x.kind === 'sponsors');
  const navGroups: { label: string; items: { id: Tab; label: string; icon: typeof LayoutDashboard; chip?: string; mode?: 'attendance' }[] }[] = isHostRole(role) ? [
    { label: '', items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    ] },
    { label: 'VOORBEREIDEN', items: [
      { id: 'teams', label: 'Teams', icon: Users, chip: String(bundle.teams.length) },
      { id: 'rounds', label: 'Rondes', icon: ClipboardList, chip: String(bundle.rounds.filter((r) => !isTiebreakRound(r)).length) },
      { id: 'files', label: 'Bestanden', icon: Upload, chip: String(bundle.assets.length) },
      { id: 'sponsors', label: 'Sponsors', icon: Presentation },
      { id: 'plan', label: 'Draaiboek', icon: ListChecks, chip: String(timeline.filter((x) => x.kind !== 'sponsors').length) },
      { id: 'prizes', label: 'Prijzen', icon: Trophy },
    ] },
    { label: 'QUIZAVOND', items: [
      { id: 'teams', label: 'Aanwezigheid', icon: Users, mode: 'attendance' },
      { id: 'live', label: 'Bediening', icon: RadioTower },
      { id: 'scores', label: 'Punten', icon: Trophy },
    ] },
  ] : [
    { label: 'QUIZAVOND', items: [
      { id: 'live', label: 'Bediening', icon: RadioTower },
    ] },
  ];
  const activeTitle: Record<Tab, string> = {
    dashboard: 'Dashboard', teams: 'Teams', rounds: 'Rondes', files: 'Bestanden', plan: 'Draaiboek', sponsors: 'Sponsors', prizes: 'Prijzen', tiebreak: 'Prijzen', live: 'Quiz bedienen', scores: 'Punten invoeren', zuipbeker: 'Prijzen', settings: 'Instellingen',
  };
  const goToTeams = (mode: 'roster' | 'attendance') => { setTeamMode(mode); setTab('teams'); };
  const setTabAndClose = (next: Tab) => { if (next === 'teams') setTeamMode('roster'); setTab(next); setMobileNav(false); };
  const copyCode = () => { const code = event.session_code; if (!code) { noticeFn('Een deelbare code is er pas als Supabase is gekoppeld.', 'info'); return; } void navigator.clipboard.writeText(code).then(() => noticeFn('Sessiecode gekopieerd.')).catch(() => noticeFn(`Sessiecode: ${code}`, 'info')); };
  const copyText = (text: string, label: string) => {
    if (!text) { noticeFn(`De ${label}-code is nog niet beschikbaar.`, 'info'); return; }
    void navigator.clipboard.writeText(text).then(() => noticeFn(`${label}-code gekopieerd.`)).catch(() => noticeFn(`${label}-code: ${text}`, 'info'));
  };
  const busy = pendingNav > 0;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div>
          <div><strong>KLJ QUIZ</strong></div>
          <button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Menu sluiten"><X size={18} /></button>
        </div>
        <div className="event-mini-card">
          <div className="event-mini-top"><span className={`status-dot ${event.status === 'live' ? 'is-live' : ''}`} /><span className={`mini-state ${event.status === 'live' ? 'mini-state-live' : ''}`}>{event.status === 'live' ? 'LIVE' : event.status === 'finished' ? 'AFGEROND' : 'OPBOUW'}</span></div>
          {event.name && event.name !== 'KLJ Quiz' && <strong>{event.name}</strong>}
        </div>
        <nav className="side-nav" aria-label="Hoofdnavigatie">
          {navGroups.map((group, gi) => <div key={group.label} style={{ display: 'contents' }}>
            {group.label && <span className={`nav-section-label ${gi > 0 ? 'nav-section-spaced' : ''}`}>{group.label}</span>}
            {group.items.map((item) => {
              const active = (item.id === 'prizes' ? tab === 'prizes' || tab === 'zuipbeker' || tab === 'tiebreak' : tab === item.id) && (item.mode === 'attendance' ? teamMode === 'attendance' : tab !== 'teams' || teamMode !== 'attendance');
              return <button key={`${item.id}-${item.mode ?? 'default'}`} className={`nav-item ${active ? 'nav-item-active' : ''}`} onClick={() => (item.mode === 'attendance' ? goToTeams('attendance') : setTabAndClose(item.id))}><item.icon size={18} strokeWidth={2.2} /><span>{item.label}</span>{item.chip && <span className="nav-chip">{item.chip}</span>}</button>;
            })}
          </div>)}
          {isHostRole(role) && <>
            <button className={`nav-item ${tab === 'settings' ? 'nav-item-active' : ''}`} style={{ marginTop: 10 }} onClick={() => setTabAndClose('settings')}><Settings size={18} /><span>Instellingen</span></button>
          </>}
        </nav>
        <div className="sidebar-bottom">
          {isSupabaseConfigured && <button className="nav-item signout-item" onClick={() => void logoutHost()} disabled={authLoading} title="Uitloggen uit de quiz"><LogOut size={17} /><span>Uitloggen</span></button>}
          <div className={`connection-box ${isSupabaseConfigured ? 'connected' : 'demo'}`} title={isSupabaseConfigured ? (realtimeConnected ? 'Realtime verbonden' : 'Auto-herstel actief') : 'Lokale demo'}>
            <span className="connection-led" />
            <span className="connection-label">{isSupabaseConfigured ? (realtimeConnected ? 'Online' : 'Offline') : 'Demo'}</span>
            {outboxPending > 0 && <span className={`connection-pending ${outboxFailures ? 'has-errors' : ''}`} title={`${outboxPending} wacht op verbinding${outboxFailures ? ` · ${outboxFailures} met fout` : ''}`}>{outboxPending}</span>}
          </div>
        </div>
      </aside>
      {mobileNav && <button className="sidebar-scrim" onClick={() => setMobileNav(false)} aria-label="Menu sluiten" />}
      <main className="main-panel">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setMobileNav(true)} aria-label="Menu openen"><Menu size={21} /></button>
          <strong className="topbar-title">{activeTitle[tab]}</strong>
          <div className="topbar-right">
            {tab !== 'live' && event.status !== 'finished' && <button className="btn btn-primary btn-small topbar-present" onClick={() => setTab('live')}><RadioTower size={14} /> Quiz bedienen</button>}
            <span className={`live-pill ${event.status === 'live' ? 'live-pill-on' : ''}`} title={event.status === 'live' ? 'Quiz live' : event.status === 'finished' ? 'Quiz afgerond' : 'Voorbereiding'}><span /></span>
          </div>
        </header>
        {!isSupabaseConfigured && <div className="demo-banner"><strong>DEMO</strong><button onClick={() => setTab('settings')}>Instellen</button></div>}
        {notice && <div className={`notice notice-${notice.kind}`} role="status"><span>{notice.kind === 'error' ? '!' : notice.kind === 'success' ? '✓' : 'i'}</span>{notice.text}<button onClick={() => setNotice(null)} aria-label="Melding sluiten"><X size={15} /></button></div>}
        <div className="page-content">
          <div className="page-heading">
            <h1>{activeTitle[tab]}</h1>
          </div>
          {dataLoading && <div className="sync-strip"><RefreshCw size={14} className="spin" /> Gegevens vernieuwen…</div>}

          {tab === 'dashboard' && <SetupView bundle={bundle} problems={problems} onGo={(t) => (t === 'teams' ? goToTeams('roster') : setTab(t))} onCopyCode={copyCode} onCopyPresenterLink={copyPresenterLink} onOpenPresenter={openPresenterSite} codes={roleCodes} codesStatus={codesStatus} onCopyText={copyText} />}
          {tab === 'teams' && <TeamsView bundle={bundle} mode={teamMode} setMode={setTeamMode} teamName={teamName} setTeamName={setTeamName} teamContact={teamContact} setTeamContact={setTeamContact} addTeam={addTeam} bulkTeamsOpen={bulkTeamsOpen} setBulkTeamsOpen={setBulkTeamsOpen} bulkTeamsText={bulkTeamsText} setBulkTeamsText={setBulkTeamsText} addBulkTeams={addBulkTeams} teamEditId={teamEditId} setTeamEditId={setTeamEditId} teamEditName={teamEditName} setTeamEditName={setTeamEditName} renameTeam={renameTeam} deleteTeam={deleteTeam} toggleAttendance={toggleTeamAttendance} setTable={(team, table) => void saveAttendance(team, team.is_present === true, table)} markAllPresent={markAllTeamsPresent} confirmAttendance={confirmAttendance} reopenAttendance={() => void reopenAttendance()} standing={sortedStanding} rounds={bundle.rounds} />}
          {tab === 'rounds' && <RoundsView bundle={bundle} selectedRoundId={selectedRoundId} setSelectedRoundId={setSelectedRoundId} addRound={addRound} roundNameInput={roundNameInput} setRoundNameInput={setRoundNameInput} roundDescriptionInput={roundDescriptionInput} setRoundDescriptionInput={setRoundDescriptionInput} roundMaxInput={roundMaxInput} setRoundMaxInput={setRoundMaxInput} roundEditDrafts={roundEditDrafts} setRoundEditDrafts={setRoundEditDrafts} saveRoundPatch={saveRoundPatch} moveRound={moveRound} deleteRound={deleteRound} onGoScores={() => setTab('files')} addTiebreak={(ans) => void addTiebreakRound(ans)} saveTiebreakAnswer={(r, ans) => void saveTiebreakAnswer(r, ans)} />}
          {tab === 'files' && <FilesView bundle={bundle} pageCounts={pageCounts} uploading={uploading} pdfInputRef={pdfInputRef} audioInputRef={audioInputRef} onUploadPdf={(f) => void uploadFile(f, 'pdf')} onUploadAudio={(f) => void uploadFile(f, 'audio')} onDelete={(a) => void deleteAsset(a)} usedAssetIds={usedAssetIds} />}
          {tab === 'plan' && <PlanView bundle={bundle} pageCounts={pageCounts} timeline={timeline} currentStepIndex={currentStepIndex} problems={problems} busy={busy} onChange={(t, c) => void savePlan(t, c)} onEnsureRounds={ensureRoundsFromImport} />}
          {tab === 'sponsors' && <SponsorsView bundle={bundle} step={sponsorStepAny} pageCounts={pageCounts} uploading={uploading} onUploadPdf={(f) => void uploadSponsorPdf(f)} onChange={changeSponsors} onShowNow={() => { setTab('live'); showOverlay('sponsors'); }} />}
          {(tab === 'prizes' || tab === 'zuipbeker' || tab === 'tiebreak') && <div className="score-filter-tabs prizes-tabs">
            <button className={tab === 'prizes' ? 'selected' : ''} onClick={() => setTab('prizes')}>Prijsuitreiking</button>
            <button className={tab === 'zuipbeker' ? 'selected' : ''} onClick={() => setTab('zuipbeker')}>Zuipbeker</button>
            <button className={tab === 'tiebreak' ? 'selected' : ''} onClick={() => setTab('tiebreak')}>Schiftingsvraag</button>
          </div>}
          {tab === 'prizes' && <PrizesView bundle={bundle} step={ceremonyStep} teamCount={participantCount} onAdd={() => addPrizeStep('ceremony')} onChange={(ch) => changePrizeStep('ceremony', ch)} onRemove={removeCeremony} />}
          {tab === 'tiebreak' && <TiebreakView bundle={bundle} step={tiebreakCeremonyStep} onAdd={() => addPrizeStep('tiebreakCeremony')} onChange={(ch) => changePrizeStep('tiebreakCeremony', ch)} onGoRounds={() => setTab('rounds')} />}
          {tab === 'live' && <LiveView bundle={bundle} timeline={timeline} frames={frames} frameIndex={frameIndex} mode={presentationMode} overlayActive={overlayActive} busy={busy} problems={problems} pageCounts={pageCounts} scoreProgress={scoreProgress} drawing={drawing} hasSponsors={Boolean(sponsorStep)} sponsorsOnScreen={sponsorsOnScreen} directStandingsMode={directStandingsMode} awake={awake} canStart={isHostRole(role)} onResetQuiz={() => void resetQuiz()}
            onStart={startQuiz} onNext={goNext} onPrev={goPrev} onJump={jumpTo} onShowPauseSubmission={showPauseOrSubmission} onCeremonyAction={ceremonyAction} onOverlay={showOverlay} onBackToQuiz={backToQuiz} onFinish={() => void finishQuiz()} onReopen={reopenQuiz} onNote={saveNote}
            onGo={(t) => (t === 'teams' ? goToTeams('attendance') : setTab(t))} onOpenPresenter={openPresenterSite} onCopyPresenterLink={copyPresenterLink} />}
          {tab === 'scores' && <ScoringView bundle={bundle} selectedRoundId={selectedRoundId} setSelectedRoundId={setSelectedRoundId} scoreDrafts={scoreDrafts} setScoreDrafts={setScoreDrafts} saveScore={saveScore} saveAllScores={saveAllScores} savingScores={savingScores} />}
          {tab === 'zuipbeker' && <ZuipbekerView bundle={bundle} busy={busy} onSave={saveZuipbeker} onSaveTable={(team, table) => saveAttendance(team, team.is_present === true, table)} onShow={showZuipbeker} onSetMode={(on) => void updateEvent({ mode: on ? 'zuipbeker' : 'quiz' })} />}
          {tab === 'settings' && <SettingsView bundle={bundle} onUpdate={updateEvent} onExport={exportCSV} onResetDemo={resetDemo} onSwitchQuiz={switchQuiz} onDuplicate={() => void duplicateQuiz()} onDeleteQuiz={deleteQuiz} canDeleteQuiz={role === 'owner'} copying={copying} isDemo={!isSupabaseConfigured} />}
        </div>
      </main>
    </div>
  );
}
