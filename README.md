# KLJ Quiz V17 — één site, één login

Alles van de quizavond zit in één Vite-project:

| URL | Voor wie | Wat je ziet |
| --- | --- | --- |
| `/` (`index.html`) | host, bediening, punten, aanwezigheid | voorbereiding, quiz bedienen, punten, aanwezigheid, zuipbeker |
| `/presenter.html` | beamercomputer | alleen het beamerscherm |

De rol bepaalt automatisch welk scherm je krijgt. Er is maar **één codeveld**: elke rol heeft zijn eigen code. De gekozen rol wordt onthouden in de browser.

## Eerste keer opzetten

1. **Supabase-migratie uitvoeren** (verplicht):
   `supabase/migration-v17.sql` in de SQL-editor van het quizproject.
   Dit voegt rolcodes, rollen, tafelnummers, `mode`, `zuipbeker` en de nieuwe RPC's toe.
   Kreeg je vroeger bij het aanzetten van de zuipbeker
   `permission denied for table quiz_events`? Voer dan ook
   `supabase/migration-v17-grants-fix.sql` één keer uit: dat geeft de host
   opnieuw schrijfrecht op de kolommen `mode`, `zuipbeker` en `screen_override`.
   Geeft inloggen met een bedienings-, punten- of aanwezigheidscode een fout,
   of werkt er na een reeks testen plots geen enkele code meer? Voer dan
   `supabase/migration-v17-login-fix.sql` uit: dat herstelt de rolcodelogin en
   wist de tijdelijke pogingenlimiet.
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

## Quizavond in het kort

1. Host: zet teams klaar en bevestig de aanwezigheid.
2. Bij een zuipbeker: elk aanwezig team krijgt **één vaste tafel** (uniek binnen de quiz).
3. Beamer: `presenter.html` openen, presentatiecode invullen, volledig scherm.
   De PDF's worden vooraf opgeslagen, dus een WiFi-storing stopt het scherm niet.
4. Host start de quiz; daarna doet de bediening alles met **Volgende**.
5. Prijsuitreiking: per klik één plaats. Met **Opnieuw / Alles tonen / Overslaan** kan je vrij inhaken.
   De schiftingsvraag staat standaard vóór de prijzen; dat is per draaiboek aan te passen (vóór, na of niet tonen).
6. Punten en aanwezigheid werken tijdens een WiFi-storing: de invoer wordt lokaal bewaard en zodra de verbinding terug is automatisch verstuurd. De footer toont hoeveel er nog wacht.

## Zuipbeker

1. Zet de quiz op **Zuipbeker** (schakelaar op het tabblad Zuipbeker).
2. Vul de code van de bestelsessie van *KLJ ober* in en klik **Koppelen**.
3. Vink aan welke producten meetellen. Standaard staan alle dranken aan; eten telt nooit mee.
4. **Verversen** haalt de nieuwste bestellingen op en bewaart een snapshot in de quizdatabase.
   Daardoor blijft de stand op de beamer werken zonder verbinding.
5. Winnaar = hoogste besteed bedrag. Gelijke stand? De **grootste enkele bestelling** wint.
   Geannuleerde bestellingen tellen nooit mee.

De quiz schrijft **nooit** iets naar het bestelsysteem; alleen lezen.

## Offline

- Beamer: PDF's worden bij het verbinden in IndexedDB opgeslagen.
- Host/punten/aanwezigheid: schrijfacties gaan via een outbox en worden herhaald zodra de browser weer online is.
- Alleen het live tonen van de prijsuitreiking en nieuwe besteltotalen hebben op dat moment verbinding nodig.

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
