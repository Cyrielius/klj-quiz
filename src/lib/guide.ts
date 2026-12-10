import type { Tab } from '../types';

/** The preparation, as one numbered path. Every page shows where you are and what to do now. */
export interface GuideStep { n: number; tab: Tab; label: string; title: string; what: string; todo: string; optional?: boolean }
export const GUIDE: GuideStep[] = [
  { n: 1, tab: 'teams', label: 'Teams', title: 'Voeg je teams toe', what: 'Alle ploegen die meedoen.', todo: 'Typ een teamnaam en klik op toevoegen, of plak een hele lijst (één naam per regel). Wie er op de avond zelf is, vink je later af.' },
  { n: 2, tab: 'rounds', label: 'Rondes', title: 'Maak je rondes aan', what: 'Elk onderdeel van de quiz is een ronde, bv. “Algemene kennis” of “Muziek”.', todo: 'Geef elke ronde een naam en het maximum aantal punten. Heb je een schiftingsvraag? Voeg die hier ook toe met de knop onderaan.' },
  { n: 3, tab: 'files', label: 'Bestanden', title: 'Upload je PDF’s en muziek', what: 'Je vragen als PDF. Eén PDF voor de hele quiz mag.', todo: 'Klik op “PDF kiezen” en upload je presentatie. Heb je een aparte PDF met sponsors, of muziekfragmenten? Upload die hier ook.' },
  { n: 4, tab: 'plan', label: 'Draaiboek', title: 'Zeg welke pagina’s bij welke ronde horen', what: 'Zo weet de app wat er wanneer op de beamer komt.', todo: 'Per rij: “pagina 3 tot 12 = ronde 1”. Klik daarna op “Draaiboek opbouwen”. Je kan het resultaat nog stap voor stap aanpassen.' },
  { n: 5, tab: 'sponsors', label: 'Sponsors', title: 'Kies je sponsorscherm', what: 'Pagina’s met je sponsors die vanzelf wisselen op de beamer.', todo: 'Kies de PDF met je sponsors. Je toont ze vóór de start en tijdens pauzes.', optional: true },
  { n: 6, tab: 'prizes', label: 'Prijzen', title: 'Stel de prijsuitreiking in', what: 'Wie wint wat, en met welke animatie het wordt onthuld.', todo: 'Kies per plek een prijs. Plekken zonder prijs worden ook getoond, maar met een lichte animatie.', optional: true },
];
export const guideIndexOf = (tab: Tab) => GUIDE.findIndex((g) => g.tab === tab);
