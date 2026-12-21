export type ProjectorEventStatus = 'setup' | 'live' | 'finished';
export type ProjectorPresentationMode = 'slides' | 'black' | 'standings' | 'waiting' | 'message';

/**
 * Resolve the public screen from the persisted event state.
 * The final ranking is the normal finished state, but a direct host override
 * (black, pause/message, or manually shown slides) must still be able to replace
 * it. Keeping this rule in a pure helper makes it easy to regression-test.
 */
export function resolvePresentationScreenState(
  status: ProjectorEventStatus,
  mode: ProjectorPresentationMode,
  message: string | null | undefined,
) {
  const showFinale = status === 'finished' && mode === 'standings';
  return {
    showFinale,
    isBlackout: !showFinale && mode === 'black',
    isLiveStandings: !showFinale && mode === 'standings',
    isMessageScreen: !showFinale && (mode === 'message' || (mode === 'waiting' && (Boolean(message) || status === 'live'))),
    shouldShowSlides: !showFinale && mode === 'slides',
  };
}
