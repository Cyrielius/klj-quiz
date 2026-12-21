import './presentation-stage.css';
import type { ReactNode } from 'react';
import { LoaderCircle, MonitorPlay, WifiOff } from 'lucide-react';
import { resolvePresentationScreenState } from './presentationState';
import PdfViewer from './components/PdfViewer';
import CeremonyScreen, { TiebreakAnnouncementScreen, TiebreakCardScreen } from './components/CeremonyScreen';
import { DEFAULT_CEREMONY, parseCeremony, parseTiebreakAnnouncement, parseTiebreakCard, type Prize } from './lib/ceremony';
import { parseSponsors, parseStandings, sponsorPage } from '../lib/sponsors';
import { presentationMessageText } from '../lib/direct';
import StandingsScreen from './components/StandingsScreen';
import ZuipbekerScreen from './components/ZuipbekerScreen';
import { parseZuipbeker, formatEuro, formatConsumptions } from '../lib/zuipbeker';
import { tiebreakWinner, isTiebreakRound, tiebreakAnswer } from '../lib/tiebreak';
import { fmtPoints, isPdfName } from '../lib/helpers';

type EventStatus = 'setup' | 'live' | 'finished';
type PresentationMode = 'slides' | 'black' | 'standings' | 'waiting' | 'message';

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
  quiz_timeline?: { ceremonyPrizes?: Prize[] }[];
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
  sponsorTick?: number;
  sponsorPageOverride?: number;
  waitingTitle?: string;
  preload?: { done: number; total: number };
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
  sponsorTick = 0,
  sponsorPageOverride,
  waitingTitle,
  preload,
  pdfOverlay,
}: Props) {
  const presentationMode = event.presentation_mode ?? 'slides';
  const { showFinale, isBlackout, isLiveStandings, isMessageScreen, shouldShowSlides } =
    resolvePresentationScreenState(event.status, presentationMode, event.presentation_message);
  const audienceMessage = presentationMessageText(
    event.presentation_message,
    presentationMode === 'waiting' ? 'PAUZE' : 'NU INDIENEN AUB',
  );
  const missingAssetReference = shouldShowSlides && Boolean(event.current_asset_id) && !selectedAsset;
  const assetNeedsHelp = shouldShowSlides && (
    missingAssetReference || (Boolean(selectedAsset) && !selectedAsset?.signed_url)
  );
  const standingsMode = parseStandings(event.presentation_message);
  const zuipbeker = parseZuipbeker(event.presentation_message);
  const ceremony = event.status !== 'finished' && presentationMode === 'standings'
    ? parseCeremony(event.presentation_message)
    : null;
  const showTiebreakAnnouncement = event.status !== 'finished' && presentationMode === 'standings' &&
    !ceremony && !zuipbeker && parseTiebreakAnnouncement(event.presentation_message);
  const showTiebreakCard = event.status !== 'finished' && presentationMode === 'standings' &&
    !ceremony && !zuipbeker && parseTiebreakCard(event.presentation_message);
  const ceremonyPrizes = event.quiz_timeline?.[Number(event.current_timeline_step ?? -1)]?.ceremonyPrizes;
  const sponsorCfg = parseSponsors(event.presentation_message);
  const livePageRaw = Math.max(1, Math.floor(Number(event.current_slide_index) || 1));
  const livePage = sponsorPageOverride ?? (sponsorCfg ? sponsorPage(sponsorCfg, sponsorTick) : livePageRaw);
  const viewerUrl = selectedAsset && isPdfName(selectedAsset.original_name) ? (selectedAsset.signed_url ?? '') : '';
  const hasDisplay = Boolean(viewerUrl) && shouldShowSlides && !assetNeedsHelp;
  const tiebreakTeam = tiebreakWinner(standings);
  const tiebreakCorrect = tiebreakAnswer(rounds.find(isTiebreakRound));
  const waitingScreenTitle = waitingTitle ??
    (event.status === 'live' ? (rounds.find((round) => round.id === event.current_round_id)?.name ?? 'Klaar') : 'Klaar');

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
    content = <TiebreakAnnouncementScreen eventName={event.name} />;
  } else if (showTiebreakCard) {
    content = <TiebreakCardScreen
      eventName={event.name}
      format={fmtPoints}
      tiebreak={tiebreakTeam ? { name: tiebreakTeam.team.name, guess: tiebreakTeam.guess, diff: tiebreakTeam.diff } : null}
      answer={tiebreakCorrect}
      prizes={ceremonyPrizes}
    />;
  } else if (ceremony) {
    content = <CeremonyScreen
      standings={standings.map((row) => ({ id: row.team.id, name: row.team.name, points: row.total }))}
      cfg={ceremony.cfg}
      k={ceremony.k}
      eventName={event.name}
      format={fmtPoints}
      prizes={ceremonyPrizes}
      podiumIntro={ceremony?.podiumIntro ?? false}
    />;
  } else if (showFinale || (isLiveStandings && standingsMode === 'full')) {
    // Same layout as the prize ceremony, with every place filled in and the winner on the right.
    content = <CeremonyScreen
      final
      standings={standings.map((row) => ({ id: row.team.id, name: row.team.name, points: row.total }))}
      cfg={DEFAULT_CEREMONY}
      k={0}
      eventName={event.name}
      format={fmtPoints}
      prizes={ceremonyPrizes ?? event.quiz_timeline?.find((step) => step.ceremonyPrizes?.length)?.ceremonyPrizes}
    />;
  } else if (isLiveStandings) {
    content = <StandingsScreen
      rows={standings.map((row) => ({ id: row.team.id, name: row.team.name, points: row.total }))}
      mode={standingsMode}
      title="De tussenstand"
      subtitle={event.name}
      format={fmtPoints}
    />;
  } else if (isMessageScreen) {
    content = <section className="audience-message-screen"><h1>{audienceMessage}</h1></section>;
  } else if (hasDisplay) {
    content = <PdfViewer
      cacheKey={pdfCacheKey}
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
        {preload && preload.total > 0 && preload.done < preload.total && <div className="waiting-preload">
          <LoaderCircle size={14} className="spin" /> Presentatie voorbereiden… {preload.done}/{preload.total}
        </div>}
      </div>
    </section>;
  }

  return <div className="presentation-stage" aria-label="Wat op de beamer wordt getoond">{content}</div>;
}
