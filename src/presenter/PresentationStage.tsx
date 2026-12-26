import './presentation-stage.css';
import type { CSSProperties, ReactNode } from 'react';
import { LoaderCircle, MonitorPlay, WifiOff } from 'lucide-react';
import { resolvePresentationScreenState } from './presentationState';
import PdfViewer from './components/PdfViewer';
import CeremonyScreen, { TiebreakAnnouncementScreen, TiebreakCardScreen } from './components/CeremonyScreen';
import { DEFAULT_CEREMONY, parseCeremony, parseTiebreakAnnouncement, parseTiebreakCard, type Prize } from './lib/ceremony';
import { encodeSponsors, parseSponsors, parseStandings, preStartSponsorConfig, sponsorPage } from '../lib/sponsors';
import { presentationMessageText } from '../lib/direct';
import { resolveScreenTheme } from '../lib/screenColors';
import StandingsScreen from './components/StandingsScreen';
import ZuipbekerScreen from './components/ZuipbekerScreen';
import { parseZuipbeker, formatEuro, formatConsumptions } from '../lib/zuipbeker';
import { tiebreakWinner, isTiebreakRound, tiebreakAnswer } from '../lib/tiebreak';
import { fmtPoints, isPdfName } from '../lib/helpers';

type EventStatus = 'setup' | 'live' | 'finished';
type PresentationMode = 'slides' | 'black' | 'standings' | 'waiting' | 'message';

export interface PresentationTimelineStep {
  kind?: string;
  assetId?: string;
  page?: number;
  endPage?: number;
  intervalSeconds?: number;
  ceremonyPrizes?: Prize[];
}

export interface PresentationEvent {
  id: string;
  name: string;
  status: EventStatus;
  current_round_id?: string | null;
  current_asset_id?: string | null;
  current_slide_index?: number;
  current_timeline_step?: number;
  presentation_mode?: PresentationMode;
  presentation_message?: string;
  screen_override?: string | null;
  screen_bg_color?: string | null;
  screen_text_color?: string | null;
  screen_auto_contrast?: boolean | null;
  quiz_timeline?: PresentationTimelineStep[];
  attendance_confirmed?: boolean;
  zuipbeker?: unknown;
}

export interface PresentationAsset {
  id: string;
  original_name: string;
  mime_type?: string;
  signed_url?: string;
  load_error?: string;
  storage_path?: string;
  created_at?: string;
}

export interface PresentationStanding {
  team: { id: string; name: string };
  total: number;
  roundsScored: number;
  guess: number | null;
  diff: number | null;
  tied: boolean;
}

interface Props {
  event: PresentationEvent;
  rounds: { id?: string; description?: string; name?: string }[];
  selectedAsset: PresentationAsset | null;
  standings: PresentationStanding[];
  pdfCacheKey: string;
  /** The sponsor PDF (from the draaiboek) so the pre-start screen can show it automatically. */
  sponsorAsset?: PresentationAsset | null;
  sponsorPageCount?: number;
  sponsorTick?: number;
  sponsorPageOverride?: number;
  waitingTitle?: string;
  preload?: { done: number; total: number; failed: number };
  pdfOverlay?: ReactNode;
}

/**
 * The one source of truth for the audience-facing screen. It is rendered both
 * on the projector and, at a smaller size, in the controller's live monitor.
 */
export default function PresentationStage({
  event,
  rounds,
  selectedAsset,
  standings,
  pdfCacheKey,
  sponsorAsset,
  sponsorPageCount,
  sponsorTick = 0,
  sponsorPageOverride,
  waitingTitle,
  preload,
  pdfOverlay,
}: Props) {
  const theme = resolveScreenTheme(event.screen_bg_color, event.screen_text_color, event.screen_auto_contrast !== false);
  const stageStyle = {
    '--stage-bg': theme.bg,
    '--stage-text': theme.text,
    '--stage-accent': theme.accent,
    '--stage-accent-text': theme.accentText,
    '--stage-bg-rgb': theme.bgRgb,
    '--stage-text-rgb': theme.textRgb,
  } as CSSProperties;

  // Before the quiz starts, the sponsors replace the plain "Klaar" waiting screen.
  // A manual "Wachtscherm" choice (screen_override) or any other overlay wins.
  const explicitSponsorCfg = parseSponsors(event.presentation_message);
  const sponsorReady = Boolean(sponsorAsset && isPdfName(sponsorAsset.original_name) && sponsorAsset.signed_url);
  const autoSponsorCandidate = !explicitSponsorCfg && sponsorReady ? preStartSponsorConfig(event, sponsorPageCount) : null;
  const autoSponsor = autoSponsorCandidate && autoSponsorCandidate.assetId === sponsorAsset?.id ? autoSponsorCandidate : null;
  const activeEvent: PresentationEvent = autoSponsor
    ? { ...event, current_asset_id: autoSponsor.assetId, presentation_mode: 'slides', presentation_message: encodeSponsors(autoSponsor.config) }
    : event;
  const activeSelectedAsset = autoSponsor ? sponsorAsset ?? null : selectedAsset;
  const activePdfCacheKey = autoSponsor && sponsorAsset
    ? `${sponsorAsset.id}|${sponsorAsset.storage_path ?? ''}|${sponsorAsset.created_at ?? ''}`
    : pdfCacheKey;

  const presentationMode = activeEvent.presentation_mode ?? 'slides';
  const { showFinale, isBlackout, isLiveStandings, isMessageScreen, shouldShowSlides } =
    resolvePresentationScreenState(activeEvent.status, presentationMode, activeEvent.presentation_message);
  const audienceMessage = presentationMessageText(
    activeEvent.presentation_message,
    presentationMode === 'waiting' ? 'PAUZE' : 'NU INDIENEN AUB',
  );
  const missingAssetReference = shouldShowSlides && Boolean(activeEvent.current_asset_id) && !activeSelectedAsset;
  const assetNeedsHelp = shouldShowSlides && (
    missingAssetReference || (Boolean(activeSelectedAsset) && !activeSelectedAsset?.signed_url)
  );
  const standingsMode = parseStandings(activeEvent.presentation_message);
  const zuipbeker = parseZuipbeker(activeEvent.presentation_message);
  const ceremony = activeEvent.status !== 'finished' && presentationMode === 'standings'
    ? parseCeremony(activeEvent.presentation_message)
    : null;
  const showTiebreakAnnouncement = activeEvent.status !== 'finished' && presentationMode === 'standings' &&
    !ceremony && !zuipbeker && parseTiebreakAnnouncement(activeEvent.presentation_message);
  const showTiebreakCard = activeEvent.status !== 'finished' && presentationMode === 'standings' &&
    !ceremony && !zuipbeker && parseTiebreakCard(activeEvent.presentation_message);
  const currentStepPrizes = activeEvent.quiz_timeline?.[Number(activeEvent.current_timeline_step ?? -1)]?.ceremonyPrizes;
  // The tiebreak step only holds the tiebreak prize (place -1); standings and the
  // normal ceremony need the place prizes, even when opened directly from the quick bar.
  const timelinePrizes = activeEvent.quiz_timeline?.find((step) => step.ceremonyPrizes?.some((p) => p.place >= 0))?.ceremonyPrizes;
  const prizeList = timelinePrizes ?? currentStepPrizes;
  const tiebreakPrizes = activeEvent.quiz_timeline?.find((step) => step.kind === 'tiebreakCeremony' && step.ceremonyPrizes?.length)?.ceremonyPrizes ?? currentStepPrizes;
  const sponsorCfg = parseSponsors(activeEvent.presentation_message);
  const livePageRaw = Math.max(1, Math.floor(Number(activeEvent.current_slide_index) || 1));
  const livePage = sponsorPageOverride ?? (sponsorCfg ? sponsorPage(sponsorCfg, sponsorTick) : livePageRaw);
  const viewerUrl = activeSelectedAsset && isPdfName(activeSelectedAsset.original_name) ? (activeSelectedAsset.signed_url ?? '') : '';
  const hasDisplay = Boolean(viewerUrl) && shouldShowSlides && !assetNeedsHelp;
  const tiebreakTeam = tiebreakWinner(standings);
  const tiebreakCorrect = tiebreakAnswer(rounds.find(isTiebreakRound));
  const waitingScreenTitle = waitingTitle ??
    (activeEvent.status === 'live' ? (rounds.find((round) => round.id === activeEvent.current_round_id)?.name ?? 'Klaar') : 'Klaar');

  let content: ReactNode;
  if (isBlackout) {
    content = <section className="blackout-screen" aria-label="Zwart scherm" />;
  } else if (zuipbeker && presentationMode === 'standings') {
    content = <ZuipbekerScreen
      title={zuipbeker.title}
      rows={zuipbeker.rows}
      format={zuipbeker.rankBy === 'drinks' ? formatConsumptions : formatEuro}
      rankBy={zuipbeker.rankBy}
      reveal={zuipbeker.reveal}
      winnerPrize={zuipbeker.winnerPrize}
      revealOrder={zuipbeker.revealOrder ?? 'winnerFirst'}
      revealMode={zuipbeker.revealMode ?? 'top3'}
    />;
  } else if (showTiebreakAnnouncement) {
    content = <TiebreakAnnouncementScreen eventName={activeEvent.name} />;
  } else if (showTiebreakCard) {
    content = <TiebreakCardScreen
      eventName={activeEvent.name}
      format={fmtPoints}
      tiebreak={tiebreakTeam ? { name: tiebreakTeam.team.name, guess: tiebreakTeam.guess, diff: tiebreakTeam.diff } : null}
      answer={tiebreakCorrect}
      prizes={tiebreakPrizes}
    />;
  } else if (ceremony) {
    content = <CeremonyScreen
      standings={standings.map((row) => ({ id: row.team.id, name: row.team.name, points: row.total }))}
      cfg={ceremony.cfg}
      k={ceremony.k}
      eventName={activeEvent.name}
      format={fmtPoints}
      prizes={prizeList}
      podiumIntro={ceremony?.podiumIntro ?? false}
    />;
  } else if (showFinale || (isLiveStandings && standingsMode === 'full')) {
    // Same layout as the prize ceremony, with every place filled in and the winner on the right.
    content = <CeremonyScreen
      final
      standings={standings.map((row) => ({ id: row.team.id, name: row.team.name, points: row.total }))}
      cfg={DEFAULT_CEREMONY}
      k={0}
      eventName={activeEvent.name}
      format={fmtPoints}
      prizes={prizeList}
    />;
  } else if (isLiveStandings) {
    content = <StandingsScreen
      rows={standings.map((row) => ({ id: row.team.id, name: row.team.name, points: row.total }))}
      mode={standingsMode}
      title="De tussenstand"
      subtitle={activeEvent.name}
      format={fmtPoints}
      prizes={prizeList}
    />;
  } else if (isMessageScreen) {
    content = <section className="audience-message-screen"><h1>{audienceMessage}</h1></section>;
  } else if (hasDisplay) {
    content = <PdfViewer
      cacheKey={activePdfCacheKey}
      url={viewerUrl}
      page={livePage}
      background="#000"
      className="slide-frame"
    >
      {pdfOverlay}
    </PdfViewer>;
  } else if (assetNeedsHelp) {
    content = <section className="presentation-load-error">
      <div className="file-warning-icon"><WifiOff size={28} /></div>
      <h1>Presentatie niet geladen</h1>
      <p>{missingAssetReference
        ? 'De host verwijst naar een presentatie die niet meer in de bestandenlijst staat. Kies op de host opnieuw een bestaand bestand en toon het opnieuw.'
        : selectedAsset?.load_error
          ? `De beamer kan het bestand niet openen: ${selectedAsset.load_error}`
          : 'Het bestand is geselecteerd, maar er kon geen tijdelijke leeslink worden gemaakt.'}</p>
      <p>Controleer of het bestand nog in de privébucket quiz-presentations staat en voer de Supabase-setup uit als de kolommen of toegangsregels gewijzigd zijn.</p>
    </section>;
  } else {
    content = <section className="waiting-screen">
      <div className="waiting-grid" />
      <div className="waiting-brand">
        <div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div>
        <span>KLJ QUIZ</span>
      </div>
      <div className="waiting-center">
        <div className="waiting-rings"><MonitorPlay size={43} strokeWidth={1.4} /></div>
        <h1>{waitingScreenTitle}</h1>
        <div className="waiting-progress">
          <span className="progress-dot active" /><span className="progress-line" />
          <span className="progress-dot" /><span className="progress-line" /><span className="progress-dot" />
        </div>
        {preload && preload.total > 0 && preload.done < preload.total && <div className="waiting-preload" role="status">
          <LoaderCircle size={14} className="spin" /> Presentatie voorbereiden… {preload.done}/{preload.total}
        </div>}
        {preload && preload.total > 0 && preload.done === preload.total && preload.failed === 0 && <div className="waiting-preload" role="status">
          ✓ Alle {preload.total} PDF-bestanden staan offline klaar
        </div>}
        {preload && preload.failed > 0 && <div className="waiting-preload is-error" role="alert">
          ⚠ {preload.failed} PDF-bestand(en) zijn niet offline opgeslagen. Controleer de verbinding vóór de quiz.
        </div>}
      </div>
    </section>;
  }

  return <div className="presentation-stage" style={stageStyle} aria-label="Wat op de beamer wordt getoond">{content}</div>;
}
