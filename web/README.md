# Site-ul

AI Studio și Editing Room sunt cele două camere de lucru. Acasă și Conexiuni sunt comune ambelor camere. Aplicația pentru Mac și [site-ul pentru jurizare](https://gsd-media-hackstage.vercel.app/) folosesc aceeași interfață React.

## Pornire

Ai nevoie de Node 20.19+ sau 22.12+ și npm. Verificat pe Windows cu Node v26.15.0 și npm 11.21.3.

```
npm install
npm run dev
```

Site-ul pornește la `http://127.0.0.1:5173`. Nu are nevoie de motor, chei API sau fișiere media.

| Comandă | Ce face |
| --- | --- |
| `npm run dev` | Server local pe portul 5173, cu reîncărcare la salvare |
| `npm test` | Rulează testele automate (Vitest), fără browser |
| `npm run typecheck` | Verifică tipurile TypeScript |
| `npm run build` | Verifică tipurile, apoi scrie buildul în `dist/` |
| `npm run build:jury` | Construiește separat site-ul static de jurizare în `dist/jury/` |
| `npm run preview` | Servește local buildul din `dist/` |

## Site-ul pentru jurizare

În `web/` rulează `npm ci` și `npm run build:jury`. Servește conținutul din `dist/jury/` de la rădăcina unui site static. `#/demo` deschide FREQ, cu selecție de cadru, comparație sincronizată și export simulat. `#/retea` prezintă [simularea Packet Tracer](../docs/network/README.md). Aceste două rute sunt disponibile numai în această versiune. Selecția de cadru se păstrează în fila curentă.

Cu Chrome și dependențele din `desktop/` instalate, `node verify-jury.mjs` verifică local buildul în patru dimensiuni de ecran. `node verify-jury.mjs --live` verifică versiunea publicată. Folosește `--promo` la verificare numai pentru un build care include un film aprobat.

## Ce există acum

- **Brief** este comun camerelor AI Studio și Editing Room. Primul mesaj sau fișier poate porni proiectul. În motor, istoricul și materialele rămân salvate la reîncărcare. Ciorna rămâne în sesiune.
- **Codex pe Mac.** În [aplicația desktop](../desktop/README.md), activează Codex în Conexiuni pentru a discuta direct în Brief. Alege modelul și nivelul de reasoning lângă mesaj, în oricare dintre camere. Cere un plan, o variantă sau un montaj de probă. În Brief poți permite sau refuza analiza materialelor cerute. Autorizează și pornește randarea Blender din etapa activă. Instrucțiunile de copiere de mai jos se aplică unui client extern prin MCP.
- **Higgsfield pe Mac.** Alege „Conectează Higgsfield” în Conexiuni. În conversația centrală din Studio verifică promptul și referințele. Pentru dialog alege o voce presetată. Pentru imagini alege 1–4 variante. „Generează” permite transferul și aprobă bugetul total. Rezultatele apar automat sub mesaj, inclusiv după repornire.
- **Nume pentru imagini.** Apasă pe o imagine, scrie un nume și alege „Salvează numele”. Tastează `@` în Brief pentru sugestii în ambele camere. `@suzi` și aliasul inițial indică același material din proiect. Numele rămâne separat de aprobarea etapei.
- **AI Studio.** Scrie ideea, adaugă referințe și cere AI-ului tău să citească Brief prin MCP. Butonul de copiere pregătește instrucțiunea cu ID-urile proiectului și mesajului. Trimite-o în clientul conectat. Clientul poate cere detalii, propune etape și asocia materiale. Aprobă câte o variantă în ordine. Dacă ceri modificări, acea etapă și următoarele cer o nouă aprobare. Variantele se păstrează. Exemplele de producție rămân accesibile separat.
- **Producție prin MCP.** În etapa activă, „Cere o variantă” direcționează ciorna din Brief spre etapa selectată. Scrie cererea și transmite instrucțiunea clientului AI. Verifică promptul, materialele și prețul. Permite separat transferul referințelor și aprobă suma pentru o încercare. Folosește „Copiază pentru AI și continuă” în clientul conectat. Blender rulează local. Generările cu cost sunt trimise de clientul tău prin conectorul propriu, după confirmarea prețului. Rezultatul se atașează etapei și așteaptă aprobarea ta.
- **Stil și montaj.** Poți cere în Brief „Folosește ritmul din @Video1 și culorile din @Video2. Păstrează vocea.” Verifică aliasurile proiectului și bifează „Doar stil” pentru repere. AI-ul poate analiza separat culorile, mișcarea și tăieturile, ajusta viteza între 0,5× și 2×, adăuga treceri între cadre sau efecte pe intervale. Încărcarea ori analiza unui material nu modifică montajul.
- **Materiale.** Selectează mai multe fișiere odată. Un clic pe alias îl introduce în Brief. Descrie rolul fiecărei referințe. După aprobarea planului, alege un MP4 aprobat ca sursă. Fără plan poți alege direct un clip. Deschiderea în editor folosește același material, fără un upload nou. Pentru altă sursă, deschide un proiect nou.
- **Editing Room.** Poți reda originalul fără versiuni și fără efecte. Cere în Brief tăieturi, subtitrări, zoomuri, imagini sau clipuri suprapuse fără sunet și o pistă audio. Menționează materialele, intervalul și poziția. Bifează „Doar stil” pentru un reper pe care vrei să îl excluzi din inserții. Compară versiunile, revino la o versiune veche, aprobă și exportă exact versiunea aprobată.
- **Conflict 409.** Dacă între timp a apărut o versiune mai nouă, schimbarea ta nu se aplică și nu se retrimite singură. Site-ul recitește proiectul, păstrează textul și îți oferă „Reaplică pe vN”. O schimbare de mână se recalculează pe versiunea nouă. O aprobare nu se mută niciodată pe altă versiune.
- **Job fără rezultat.** După 90 s site-ul se oprește din urmărit și oferă „Continuă urmărirea” pentru același job. Nu pornește singur altul.
- **Actualizări externe.** Site-ul recitește proiectul și Brief la două secunde cât timp camera este vizibilă. Mesajul netrimis se păstrează.
- **Acasă.** Pagina pe care o deschide adresa goală. Arată proiectul deschis în Editing Room (miniatura cu forma și durata clipului, stilul, versiunea în lucru, cea aprobată și din ce versiune pleacă exportul), cele două camere cu eticheta fiecăreia și legenda etichetelor. Lista are doar proiectul sesiunii: contractul v1 citește un singur proiect după ID. „Alege un clip” și „Proiect nou” cer un fișier și deschid proiectul nou în Editing Room; „Proiect nou” îl înlocuiește pe cel deschis.
- **Conexiuni.** Ce poate și ce nu poate conectorul GSD MCP și cea mai nouă versiune salvată din afara site-ului. Site-ul nu vede dacă un client AI e conectat și nu spune asta nicăieri. Pe exemple cardul spune „Indisponibil în modul exemple”; după „Revizie venită din MCP” din meniul „Simulări”, butonul „Vezi v2 în Editing Room” duce la versiunea simulată. În modul motor, ecranul cere o dată lista de stiluri când se deschide și spune dacă motorul local răspunde.

Analytics este în pauză. Adresele vechi cu `#/analytics` deschid Acasă. Codul, datele de exemplu și testele rămân în proiect.

## Modul de date

Implicit, site-ul rulează pe exemple. Fișierele și Brief rămân în memoria paginii. Nu se cer răspunsuri AI și nu se pornesc randări.

Pentru [motorul local](../engine/README.md), rulează `VITE_DATA_MODE=engine npm run dev` din `web/`. Vite trimite cererile relative `/api` la `127.0.0.1:8000`. Reconectează clientul MCP dacă lipsesc `propose_generation` sau `analyze_references` din lista celor 24 de instrumente.

În modul motor, camera ține în `localStorage` (cheia `gsd.editing.v1`) ID-ul proiectului, ID-ul sursei, durata, dacă s-au găsit cuvinte și ID-urile joburilor, ca să redeschidă proiectul după reîncărcarea paginii. Transcrierea și clipul nu se salvează în browser. Un clip nou înlocuiește ce era salvat. Modul exemple nu salvează nimic.

Tot în modul motor, `http://127.0.0.1:5173/#/editing?project=<id>` deschide un proiect pe care browserul nu l-a încărcat, de exemplu unul importat prin MCP. Fără montaj se încarcă doar proiectul și materialele. Pentru versiunile existente se folosesc joburile cunoscute de browser și se solicită pe rând preview-urile lipsă.

## Cum e organizat

| Cale | Ce conține |
| --- | --- |
| `src/index.css` | Culorile și stilurile de text comune |
| `src/components/` | Cele 14 componente din pagina „02 Components”, câte un fișier |
| `src/rooms/` | Câte un director pe cameră |
| `src/rooms/editing/session.ts` | Starea și regulile camerei: versiuni, joburi, aprobare, export, revenire, conflict, recitire la 2 s |
| `src/rooms/editing/remember.ts` | Ce ține browserul ca să redeschidă proiectul după reîncărcare, numai în modul motor |
| `src/rooms/editing/PreviewMedia.tsx` | Playerul simulat din D27 și playerul pentru MP4-ul randat de motor |
| `src/rooms/shared/` | Brief, materiale și sincronizarea proiectului prin `src/data/workspace.ts` |
| `src/rooms/studio/` | AI Studio: ecranul (`StudioRoom.tsx`, `Stage.tsx`), starea sesiunii (`studio.ts`) și predarea către Editing Room (`handoff.ts`) |
| `src/rooms/home/` | Acasă: ecranul (`HomeRoom.tsx`) și textele deduse din starea sesiunii Editing Room, plus predarea fișierului (`home.ts`) |
| `src/rooms/connections/` | Conexiuni: ecranul (`ConnectionsRoom.tsx`), textele deduse din sesiune, din modul de date și din verificarea motorului, și listele „Poate / Nu poate” (`connections.ts`) |
| `src/data/studio.ts` | Catalogul de rețete din contract și textele camerei, într-un singur loc |
| `src/rooms/analytics/` | Analytics în pauză, cu ecranul (`AnalyticsRoom.tsx`), cifrele ținute în sesiune (`analytics.ts`) și predarea către chat (`handoff.ts`) |
| `src/data/analytics.ts` | Exemplul din contract și calculele: rată, diferență, test propus |
| `src/lib/project.ts` | Numele afișat al proiectului deschis în Editing Room |
| `src/data/contract.ts` | Tipurile din contractul v1 |
| `src/data/examples.ts` | Exemplele din `contract/examples/`, importate prin aliasul `@contract` |
| `src/data/api.ts` | Singurul adaptor de date: rutele din contract, ca interfață |
| `src/data/mockApi.ts`, `engineApi.ts` | Cele două implementări: exemple în memorie și motorul prin `/api` |
| `src/lib/describe.ts` | Titlul, lista de schimbări și răspunsul din chat, deduse din diferența dintre versiuni (D26) |
| `src/lib/timeline.ts` | Trecerea din timpul montajului în timpul sursei |
| `src/lib/format.ts` | Formatarea românească pentru secunde și timp |
| `src/**/*.test.ts` | Testele pentru regulile de mai sus |

## Reguli

- Ecranele vorbesc numai cu adaptorul din `src/data/`. Datele vin din `contract/examples/` sau din `/api`. Nu copia exemplele în `web/` și nu adăuga câmpuri care nu sunt în contract.
- În modul exemple, ecranul poartă eticheta „Simulare” și nimic nu se prezintă drept randare. Eticheta „Generat cu AI” face parte din player și nu se poate ascunde.
- Schimbă o culoare sau o spațiere întâi în Figma, apoi în `src/index.css`.
- Fără fișiere video sau audio și fără chei în git. Clipul ales rămâne în browser. `vite.config.ts` trimite `/api` la `127.0.0.1:8000` doar local, pentru modul motor.
- Buildul citește `contract/examples/` din afara lui `web/`. La publicare, directorul rădăcină al proiectului trebuie să permită asta.
