import type { CeremonyOrder, Prize } from './lib/ceremony';
import type { StandingsMode } from './lib/sponsors';

export type Tab = 'dashboard' | 'teams' | 'rounds' | 'files' | 'plan' | 'sponsors' | 'prizes' | 'tiebreak' | 'live' | 'scores' | 'zuipbeker' | 'settings';
export type EventStatus = 'setup' | 'live' | 'finished';
export type PresentationMode = 'slides' | 'black' | 'standings' | 'waiting' | 'message';
export type TimelineKind = 'pdf' | 'submission' | 'black' | 'pause' | 'standings' | 'music' | 'ceremony' | 'tiebreakCeremony' | 'sponsors';
/** The kinds of PDF rows: a question, an answer, a break slide, a hand-in slide, or a normal slide. */
export type PdfKind = 'question' | 'answer' | 'slide' | 'pause' | 'submission';

export interface TimelineStep {
  id: string;
  kind: TimelineKind;
  title: string;
  assetId?: string;
  page?: number;
  endPage?: number;
  /** PDF steps: vraag, antwoord of gewone dia. */
  pdfKind?: PdfKind;
  message?: string;
  audioAssetId?: string;
  autoPlayMusic?: boolean;
  roundId?: string;
  completed?: boolean;
  receivedTeamIds?: string[];
  /** What kind of block this is, used by the planner only. */
  segment?: 'question' | 'answer' | 'slide' | 'pause' | 'break' | 'black' | 'standings' | 'zuipbeker' | 'submission' | 'ceremony' | 'tiebreakCeremony';
  /** Legacy: old plans stored the page type from the JSON layout. Kept so older data still loads. */
  pageType?: string;
  /** What the quizmaster has to say, per page (key = page number) or per reveal in a ceremony (key = r0, r1, …); 'step' for steps without pages. Only the host sees this. */
  notes?: Record<string, string>;
  /** Sponsors step: seconds per page while the pages rotate by themselves. */
  intervalSeconds?: number;
  /** Standings step: show points or not. */
  standingsMode?: StandingsMode;
  /** Ceremony: how many places to reveal, and whether place 2 gets its own moment. */
  /** First place to reveal (0/empty = begin at the last place). */
  ceremonyStart?: number;
  /** Legacy (older plans): top-N. Read as ceremonyStart. */
  ceremonyPlaces?: number;
  /** Legacy (old plans); replaced by ceremonyOrder. */
  ceremonySecondApart?: boolean;
  /** winnerFirst: 5, 4, 3, winner, 2. classic: 5, 4, 3, 2, 1. */
  ceremonyOrder?: CeremonyOrder;
  /** Prize text + animation per place (place 0 = last place; -1 = tiebreak prize on the tiebreakCeremony step). */
  ceremonyPrizes?: Prize[];
  /** This standings step is the zuipbeker ranking, not the normal points table. */
  zuipbeker?: boolean;
}

export type QuizMode = 'quiz' | 'zuipbeker';
/** Zuipbeker ranking: most money spent (default) or most drinks ordered. */
export type ZuipbekerRankBy = 'money' | 'drinks';
export type MemberRole = 'owner' | 'collaborator' | 'operator' | 'scores' | 'attendance' | 'presenter';
export interface ZuipbekerTable { total: number; largestOrder: number; orders: number; /** Number of counted drinks ordered. */ drinks?: number }
export interface ZuipbekerData {
  enabled?: boolean;
  orderSessionId?: string;
  orderSessionCode?: string;
  orderSessionName?: string;
  syncedAt?: string;
  includeProductIds?: string[];
  includeNames?: string[];
  tables?: Record<string, ZuipbekerTable>;
  /** What decides the ranking. Older saves have no value: most money spent. */
  rankBy?: ZuipbekerRankBy;
  /** What the winner gets. Shown on the top-3 reveal; may stay empty. */
  winnerPrize?: string;
  /** Reveal either the top 3 podium places or only the winner. */
  revealMode?: 'top3' | 'winnerOnly';
  /** Top-3 reveal order after third place. */
  revealOrder?: 'winnerFirst' | 'classic';
}
export interface QuizEvent {
  id: string; name: string; quiz_date: string | null; expected_teams: number;
  status: EventStatus; current_round_id: string | null; current_asset_id?: string | null;
  current_slide_index?: number; presentation_mode?: PresentationMode; presentation_message?: string;
  quiz_timeline?: TimelineStep[]; current_timeline_step?: number;
  session_code?: string; presenter_code?: string; attendance_confirmed?: boolean;
  mode?: QuizMode; zuipbeker?: ZuipbekerData; screen_override?: 'black' | 'waiting' | 'standings' | 'sponsors' | null;
  /** Beamer colours (hex). Empty/null = KLJ red with white text. Never used for PDF slides. */
  screen_bg_color?: string | null; screen_text_color?: string | null;
  /** Automatically switch to black/white text when the chosen text colour has too little contrast. Default true. */
  screen_auto_contrast?: boolean | null;
  created_by?: string; created_at?: string;
}
export interface Team { id: string; event_id: string; name: string; contact_name: string; team_number: number; is_present?: boolean; table_number?: number | null; created_at?: string }
export interface Round { id: string; event_id: string; name: string; description: string; max_points: number; round_order: number; created_at?: string }
export interface Score { id?: string; event_id: string; team_id: string; round_id: string; points: number; notes?: string; updated_at?: string }
export interface Asset { id: string; event_id: string; round_id: string | null; original_name: string; storage_path: string; mime_type: string; created_at?: string; signed_url?: string; load_error?: string }
export interface Bundle { event: QuizEvent | null; teams: Team[]; rounds: Round[]; scores: Score[]; assets: Asset[] }
