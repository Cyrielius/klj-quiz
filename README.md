# KLJ Quiz V17 — één site, één login

Alles van de quizavond zit in één Vite-project:

| URL | Voor wie | Wat je ziet |
| --- | --- | --- |
| `/` (`index.html`) | host, bediening, punten, aanwezigheid | voorbereiding, quiz bedienen, punten, aanwezigheid, zuipbeker |
| `/presenter.html` | beamercomputer | alleen het beamerscherm |

De rol bepaalt automatisch welk scherm je krijgt. Er is maar **één codeveld**: elke rol heeft zijn eigen code. De gekozen rol wordt onthouden in de browser.

## Eerste keer opzetten

1. **Supabase-migraties uitvoeren**:
   - Eerst de bestaande basis-setup (bijvoorbeeld `supabase/setup.sql`) als dat project nog niet is ingericht.
   - Daarna `supabase/migration-v17.sql`.
   - Daarna `supabase/migration-v17-codes-fix.sql`. Dit zorgt er ook voor dat quizzen die
     later worden aangemaakt meteen alle rolcodes krijgen. Het bestand is veilig opnieuw
     uit te voeren; maak altijd eerst een databaseback-up.
   - Daarna `supabase/migration-v17-login-fix.sql`, zodat herhaald aanmelden tijdens
     voorbereiden/tests de rolcodes niet tijdelijk blokkeert.
   - Voor een bestaande database waarop de schermkleurvelden nog ontbreken:
     `supabase/migration-v18.sql`.
   - Daarna `supabase/migration-security-hardening.sql` en
     `supabase/migration-round-order-transaction.sql` (zie de bestanden zelf).
   V17 voegt rolcodes, rollen, tafelnummers, `mode`, `zuipbeker` en de nieuwe RPC's toe.
   Kreeg je na deze migraties toch bij het aanzetten van de zuipbeker
   `permission denied for table quiz_events`? Voer dan ook
   `supabase/migration-v17-grants-fix.sql` één keer uit: dat geeft de host
   opnieuw schrijfrecht op de kolommen `mode`, `zuipbeker` en `screen_override`.
2. **Omgevingsvariabelen** instellen (lokaal in `../.env.local`, dus één map boven de projectmap; op de host in de deploy-instellingen):
   ```
   VITE_SUPABASE_URL=...
   VITE_SUPABASE_ANON_KEY=...
   # optioneel, alleen-lezen voor de zuipbeker:
   VITE_ORDER_SUPABASE_URL=...
   VITE_ORDER_SUPABASE_ANON_KEY=...
   ```
3. `npm install`, daarna `npm run dev` (lokaal) of `npm run build` (deploy).
4. Open de site, maak een quiz aan of open een bestaande quiz met de **hostcode**.

## Rollen en codes

| Rol | Mag |
| --- | --- |
| host (`owner`/`collaborator`) | alles: voorbereiden, starten, afronden, prijzen, zuipbeker koppelen |
| bediening (`operator`) | quiz bedienen (volgende/vorige, zwart scherm, pauze, tussenstand), **niet** starten of afronden |
| punten (`scores`) | enkel punten invoeren, automatisch opslaan |
| aanwezigheid (`attendance`) | aanwezigheid en vaste tafelnummers ingeven en bevestigen |
| beamer (`presenter`) | alleen het beamerscherm; op het hostadres word je doorverwezen naar `presenter.html` |

De codes staan op het dashboard van de host en kunnen daar gekopieerd worden.

## Draaiboek: soorten stappen

Een quiz is een draaiboek van stappen. De bediening gaat met **Volgende** / **Vorige** door de stappen (en door de pagina's van een PDF).

- **PDF-stappen** (`Vraag`, `Antwoord`, `Dia`, `Pauze`, `Indienmoment`): pagina's uit een geüploade PDF.
- **Pauze / Indienmoment (scherm)**: een tekstscherm op de beamer zonder PDF-dia.
- **Tussenstand**: de rangschikking op de beamer (zonder punten, top 3, verborgen of volledig).
- **Prijsuitreiking rondes**: per klik één plaats, met eigen prijzen en animaties.
- **Prijsuitreiking schiftingsvraag**: één scherm met wie het dichtst gokte en het juiste antwoord.
- **Prijsuitreiking zuipbeker**: titel → derde → (winnaar, tweede) of (tweede, winnaar).
- **Sponsorscherm**: pagina's uit een sponsor-PDF die automatisch wisselen.
- **Zwart scherm**: effen zwart op de beamer.

Er is geen muziek- of audiofunctie meer: enkel PDF's en de bovenstaande schermen worden gebruikt.

## Quizavond in het kort

1. Host: zet teams klaar en bevestig de aanwezigheid.
2. Bij een zuipbeker: elk aanwezig team krijgt **één vaste tafel** (uniek binnen de quiz).
3. Beamer: `presenter.html` openen, presentatiecode invullen, wachten op de melding
   **Alle PDF-bestanden staan offline klaar** en daarna volledig scherm. Als er een
   PDF-cachewaarschuwing staat, herstel de verbinding en controleer de bestanden vóór je start.
4. Host start de quiz; daarna doet de bediening alles met **Volgende**.
5. Prijsuitreiking: per klik één plaats. Met **Opnieuw / Alles tonen / Overslaan** kan je vrij inhaken.
   De schiftingsvraag en de zuipbeker zijn eigen stappen: sleep ze in het draaiboek waar je ze wil.
6. **Snelbediening** (zwart scherm, pauze, indienmoment, tussenstand, sponsors): de knop van het scherm dat
   tijdelijk op de beamer staat, licht geel op. Nogmaals op die knop (of op **B** voor zwart scherm) gaan =
   terug naar de quiz op dezelfde stap. Een gewone stap uit het draaiboek (bv. een pause- of zwart-schermstap)
   licht de snelknoppen niet op.

## Schiftingsvraag

- Voeg de schiftingsvraag toe bij **Rondes** (met het juiste antwoord). Ze telt als aparte ronde en geeft nooit punten.
- De gok van elk team vul je in bij **Punten** (of via de rol *punten*), in de ronde “Schiftingsvraag”.
- De voortgang **Scores ingevuld** telt de schiftingsvraag mee: pas wanneer alle teams een gok hebben, staat die op 100%.
- Bij een gelijke stand in de quiz wint het team wiens gok het dichtst bij het juiste antwoord ligt.
- De prijs en animatie van de schiftingsvraag stel je in bij **Prijzen → Schiftingsvraag**.

## Zuipbeker

1. Zet de quiz op **Zuipbeker** (schakelaar op het tabblad Zuipbeker).
2. Vul de code van de bestelsessie van *KLJ ober* in en klik **Koppelen**.
3. Vink aan welke producten meetellen. Standaard staan alle dranken aan; eten telt nooit mee.
4. **Verversen** haalt de nieuwste bestellingen op en bewaart een snapshot in de quizdatabase.
   Daardoor blijft de stand op de beamer werken zonder verbinding.
5. Kies waarop gerangschikt wordt:
   - **Meeste geld**: hoogste besteed bedrag. Gelijke stand? De **grootste enkele bestelling** wint.
   - **Aantal consumpties**: meeste gedronken items. Gelijke stand? Op teamnaam.
6. Geannuleerde bestellingen tellen nooit mee. Enkel aanwezige teams (na bevestiging van de aanwezigheid) komen op de beamer.

De quiz schrijft **nooit** iets naar het bestelsysteem; alleen lezen.

## Offline

- Beamer: PDF's worden bij het verbinden in IndexedDB opgeslagen. Controleer vóór de quiz
  dat de beamer meldt dat alle PDF's offline klaarstaan. Houd de beamerpagina open;
  na herladen of opnieuw openen moet de quizdata opnieuw van Supabase worden opgehaald.
- De host kan ingevoerde scores, teamaanwezigheid, aanwezigheid bevestigen en
  schermwissels tijdelijk lokaal bewaren. De footer toont wachtende wijzigingen;
  wijzigingen met een fout blijven in de wachtrij staan en worden zichtbaar gemeld.
- Team-/rondebeheer, bestandsuploads, nieuwe quizdata en synchronisatie van de
  afzonderlijke beamer vereisen internet. Een hotspot moet dus zowel host als beamer
  verbinden; een hotspot op alleen de host herstelt de externe beamerbediening niet.

## Quiz omzetten met AI (JSON)

De pagina-indeling en het volledige draaiboek kan je als JSON importeren en exporteren
(tabblad **Draaiboek** → *Importeren en exporteren (JSON)*):

- **Voorbeeld-JSON** downloadt een volledig voorbeeld (alle schermtypes, rondes, prijzen en spreekteksten).
- **AI-uitleg + voorbeeld** downloadt een Markdown-bestand met uitleg van alle velden plus het volledige voorbeeld, om samen met je quiz aan een AI-assistent te geven.

De app controleert de JSON eerst en toont duidelijke fouten vóór er iets aan het draaiboek verandert.

## Controle

```
npm run typecheck
npm run test:logic
npm run build
```
