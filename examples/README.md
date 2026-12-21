# Voorbeeldbestanden voor AI-PowerPointgeneratie

Deze map bevat twee voorbeelden die samen gebruikt worden:

- `voorbeeld-indeling-ppt.json`: quizstructuur, rondes, dia's, pauzes, indienmomenten, prijsuitreiking en schiftingsvraag.
- `voorbeeld-spreekteksten.json`: spreektekst per PDF-dia voor de quizmaster.

## Koppeling schiftingsvraag

Beide bestanden gebruiken dezelfde `question_id` (`tiebreak-q1`). De indeling koppelt de vraag aan pagina 16 en het antwoord aan pagina 17. Het numerieke antwoord staat in `tiebreaker.answer` én in `rounds[].answer`, zodat de AI en de bestaande import dezelfde correcte waarde gebruiken. De spreektekst verwijst naar dezelfde ID.

## Pauzes en indienmomenten

De indeling toont beide varianten:

- Zonder `page`: digitaal scherm dat de website over de PDF/PowerPoint heen toont.
- Met `page`: de bestaande pauze- of indienmomentdia uit de PDF/PowerPoint.

Kies per moment de variant die het best bij de presentatie past.

## Gebruik

Geef beide JSON-bestanden samen aan de AI die de PowerPoint maakt. Laat de AI de pagina-indeling en IDs behouden, spreekteksten op de juiste dia's plaatsen en vraag en antwoord van de schiftingsvraag met dezelfde `question_id` koppelen.

Extra beschrijvende velden zoals `question_id`, `question_text` en `tiebreaker` zijn metadata voor PPT-generatie. De KLJ Quiz-import leest de ondersteunde velden zoals `pages`, `rounds`, `settings` en `slides`.
