import { supabase } from './supabase';
import { clampPage } from './timeline';
import { rankTeams } from './tiebreak';
import { TIMELINE_KINDS, normalizePositivePage, normalizeTimeline } from './normalizeTimeline';
export { TIMELINE_KINDS, normalizePositivePage, normalizeTimeline };
import type { Prize } from './ceremony';
import type { Asset, Bundle, EventStatus, PresentationMode, QuizEvent, Round, Score, Team, TimelineKind, TimelineStep } from '../types';

interface LocalPresentation { name: string; url: string; mime_type: string; local: true }

export const PRESENTATION_MODES = new Set<PresentationMode>(['slides', 'black', 'standings', 'waiting', 'message']);


export function normalizeQuizEvent(input: QuizEvent): QuizEvent {
  const timeline = normalizeTimeline(input.quiz_timeline);
  const rawStep = Number(input.current_timeline_step ?? -1);
  const currentStep = Number.isInteger(rawStep) && rawStep >= -1 && (rawStep === -1 || rawStep < timeline.length) ? rawStep : -1;
  const status: EventStatus = input.status === 'live' || input.status === 'finished' ? input.status : 'setup';
  const mode: PresentationMode = input.presentation_mode && PRESENTATION_MODES.has(input.presentation_mode) ? input.presentation_mode : (input.current_asset_id ? 'slides' : 'waiting');
  return {
    ...input,
    status,
    current_round_id: typeof input.current_round_id === 'string' ? input.current_round_id : null,
    current_asset_id: typeof input.current_asset_id === 'string' ? input.current_asset_id : null,
    current_slide_index: normalizePositivePage(input.current_slide_index),
    presentation_mode: mode,
    presentation_message: typeof input.presentation_message === 'string' ? input.presentation_message : '',
    quiz_timeline: timeline,
    current_timeline_step: currentStep,
    attendance_confirmed: input.attendance_confirmed === true,
  };
}

export const STORAGE_KEY = 'klj-quiz-host-demo-v2';
export const ACTIVE_EVENT_KEY = 'klj-quiz-active-event-v1';
export const SIGNED_URL_REFRESH_MS = 3.5 * 60 * 60 * 1000;
export const signedUrlCache = new Map<string, { url: string; createdAt: number }>();

export function makeDemoBundle(): Bundle {
  const event: QuizEvent = { id: 'demo-event', name: 'KLJ Quiz', quiz_date: null, expected_teams: 20, status: 'setup', current_round_id: null, attendance_confirmed: false };
  return { event, teams: [], rounds: [], scores: [], assets: [] };
}
export function blankBundle(): Bundle { return { event: null, teams: [], rounds: [], scores: [], assets: [] }; }
export function readDemoBundle(): Bundle {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Bundle>;
      if (parsed?.event && Array.isArray(parsed.teams) && Array.isArray(parsed.rounds) && Array.isArray(parsed.scores)) {
        return {
          event: normalizeQuizEvent(parsed.event as QuizEvent),
          teams: parsed.teams as Team[],
          rounds: parsed.rounds as Round[],
          scores: parsed.scores as Score[],
          assets: Array.isArray(parsed.assets)
            ? (parsed.assets as Asset[]).filter((asset) => !(asset.storage_path === '' && asset.signed_url?.startsWith('blob:')))
            : [],
        };
      }
    }
  } catch { /* local storage may be blocked */ }
  return makeDemoBundle();
}
export const roundName = (rounds: Round[], id: string | null) => rounds.find((r) => r.id === id)?.name ?? 'Nog geen ronde geselecteerd';
export const makeSessionCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join('');
};
export const keyScore = (teamId: string, roundId: string) => `${teamId}:${roundId}`;
export const isPptx = (name: string) => /\.pptx?$/i.test(name);
export const isPdfName = (name: string) => /\.pdf$/i.test(name);
export const isPdfAsset = (asset: Asset | undefined | null): boolean => Boolean(asset && isPdfName(asset.original_name));
export const cleanFileName = (name: string) => name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-').slice(-120);
export const SUPPORTED_AUDIO_MIME_TYPES = new Set([
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/ogg',
  'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/aacp',
  'audio/flac', 'audio/x-flac', 'audio/webm', 'audio/opus',
]);
export function isAudioAsset(asset: Asset | undefined | null): boolean {
  return Boolean(asset && (/^audio\//i.test(asset.mime_type) || /\.(mp3|wav|ogg|m4a|mp4|aac|flac|webm|opus)$/i.test(asset.original_name)));
}
export function audioMimeType(file: File) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.mp3')) return 'audio/mpeg';
  if (name.endsWith('.wav')) return 'audio/wav';
  if (name.endsWith('.ogg')) return 'audio/ogg';
  if (name.endsWith('.m4a') || name.endsWith('.mp4')) return 'audio/mp4';
  if (name.endsWith('.aac')) return 'audio/aac';
  if (name.endsWith('.flac')) return 'audio/flac';
  if (name.endsWith('.webm')) return 'audio/webm';
  if (name.endsWith('.opus')) return 'audio/opus';
  const type = file.type.toLowerCase();
  return SUPPORTED_AUDIO_MIME_TYPES.has(type) ? type : '';
}
export const fmtPoints = (points: number) => { const value = Number(points); if (!Number.isFinite(value)) return '0'; return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '').replace('.', ','); };

export async function loadBundle(event: QuizEvent): Promise<Bundle> {
  if (!supabase) return { event, teams: [], rounds: [], scores: [], assets: [] };
  const [teamsRes, roundsRes, scoresRes, assetsRes] = await Promise.all([
    supabase.from('quiz_teams').select('*').eq('event_id', event.id).order('team_number'),
    supabase.from('quiz_rounds').select('*').eq('event_id', event.id).order('round_order'),
    supabase.from('quiz_scores').select('*').eq('event_id', event.id),
    supabase.from('quiz_assets').select('*').eq('event_id', event.id).order('created_at', { ascending: false }),
  ]);
  for (const result of [teamsRes, roundsRes, scoresRes, assetsRes]) if (result.error) throw result.error;
  const assets: Asset[] = await Promise.all((assetsRes.data ?? []).map(async (asset: Asset) => {
    const cached = signedUrlCache.get(asset.storage_path);
    if (cached && Date.now() - cached.createdAt < SIGNED_URL_REFRESH_MS) return { ...asset, signed_url: cached.url };
    const { data, error: signedError } = await supabase!.storage.from('quiz-presentations').createSignedUrl(asset.storage_path, 60 * 60 * 4);
    if (signedError) return { ...asset, load_error: signedError.message };
    if (data?.signedUrl) signedUrlCache.set(asset.storage_path, { url: data.signedUrl, createdAt: Date.now() });
    return { ...asset, signed_url: data?.signedUrl, load_error: undefined };
  }));
  return { event: normalizeQuizEvent(event), teams: (teamsRes.data ?? []) as Team[], rounds: (roundsRes.data ?? []) as Round[], scores: (scoresRes.data ?? []) as Score[], assets };
}

export function scoreFor(scores: Score[], teamId: string, roundId: string) {
  return scores.find((s) => s.team_id === teamId && s.round_id === roundId);
}
export function standings(bundle: Bundle) {
  const teams = bundle.teams.filter((team) => bundle.event?.attendance_confirmed !== true || team.is_present === true);
  return rankTeams(teams, bundle.scores, bundle.rounds);
}
