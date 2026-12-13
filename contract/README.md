# Contract v1 · GSD Media

Exemplele, site-ul, motorul și MCP se actualizează împreună.

## Proiect comun și Brief

[Exemplu de proiect](examples/workspace.json). Proiectul poate începe fără clip. `revision` numără schimbările din Brief și materiale, separat de versiunile de montaj. Toate scrierile pe un proiect existent cer revizia citită. La 409 se recitește, se păstrează textul nesalvat și se așteaptă o alegere explicită. Nicio scriere nu se retrimite automat.

| Metodă și rută locală | Date | Rezultat |
| --- | --- | --- |
| POST /api/projects | fără corp | 201, proiect gol cu revizia 0 |
| GET /api/projects/{id}/workspace | — | proiect, materiale, mesaje și etape |
| POST /api/projects/{id}/assets | formular cu file, revision și role (reference, variant sau source) | 201, proiect actualizat. Sursa și variantele sunt MP4. Referințele pot fi și JPEG, PNG, WebP, MP3 sau WAV. Maximum 256 MiB pe fișier și 120 s pentru MP4. |
| GET /api/projects/{id}/assets/{asset_id} | Range opțional | materialul proiectului, 200 sau 206 |
| POST /api/projects/{id}/assets/{asset_id}/name | revision, handle | 200, nume unic pentru o imagine din proiect. Păstrează ID-ul și aliasul numeric. |
| POST /api/projects/{id}/select | revision, asset_id | alege explicit o variantă video drept sursă, o singură dată în proiect |
| POST /api/projects/{id}/brief | revision, room (studio sau editing), text, base_version (ultima versiune cunoscută în editor, altfel null), opțional style_only_ids sau stage_id | 201, mesaj salvat, fără job sau montaj |
| POST /api/projects/{id}/stages/{stage_id} | revision și action. propose, select_image și approve cer asset_id, clear_image, skip și resume îl omit sau îl trimit null, revise cere feedback | 200, proiect actualizat. Deciziile apar în stage_decisions |

Fiecare material are ID opac, nume de afișare local fără cale și alias stabil numerotat în ordinea adăugării pe tip, inclusiv sursa. De exemplu, după o sursă @Video1 urmează referința @Video2. Numărul nu se schimbă la alegerea variantei. Mențiunile din text sunt legate de ID-uri în `asset_ids`. Un alias inexistent se respinge. Creatorul explică liber rolul fiecărui material. Simplul atașament nu produce o inserție. Mesajele rețin camera, sursa și versiunea de la trimitere. Un răspuns se leagă de o singură cerere prin `reply_to`.

[Exemplul de nume](examples/brief-name.json) leagă `@suzi` de o imagine. `handle` începe cu o literă și conține până la 32 de litere, cifre sau caractere `_`, fără a număra prefixul `@`. Numele numerotate de sistem sunt rezervate. Compararea ignoră diferențele de majuscule după normalizarea NFC. Un nume deja ocupat de alt material dă 409. Redenumirea păstrează `previous_handles` pe aceeași imagine. În ambele camere, mențiunile se rezolvă la ID-urile distincte în ordinea apariției. Alegerea unui nume păstrează etapa și sursa neschimbate.

Clientul MCP activ al creatorului folosește `get_brief`, `inspect_asset` și `reply_brief`. Cu `attach_video` poate adăuga un MP4 ales din inbox prin project_id, revision, input_id și role (variant sau reference), fără a-l selecta. Pentru materiale generate setează ai_label=true. `reply_brief` cere project_id, revision, reply_to și text. Un mesaj singur nu apelează AI-ul. Doar creatorul aprobă în site.

### Proiecte în aplicația Mac

[Exemplul sintetic](examples/desktop-projects.json) acoperă lista și redenumirea. Rutele există exclusiv pe socketul privat al aplicației. Interfața web și instrumentele MCP păstrează accesul după ID.

- `GET /api/desktop/projects` întoarce o listă de rezumate locale, inclusiv arhiva, cu proiectele fixate primele, apoi în ordinea ultimei modificări. Titlul ales de creator are prioritate față de primul mesaj, numele sursei sau primul material. `updated_ms` folosește milisecunde Unix. `stamp` este un șir opac pentru starea întregului proiect, inclusiv a montajului. `generating` indică o cerere în curs de estimare, preluare sau generare.
- `POST /api/desktop/projects/{id}` cere `revision`, `stamp` și `action` din lista `rename`, `pin`, `unpin`, `archive`, `restore`, `trash`. Doar `rename` cere `title` de 1–100 de caractere. Răspunsul conține ID-ul și acțiunea confirmată. Organizarea schimbă `stamp`, păstrând revizia din Brief și versiunile de montaj. La 409 se recitește lista fără repetarea acțiunii. Crearea folosește în continuare `POST /api/projects`.
- Electron refuză schimbările de organizare pentru proiectul cu un răspuns Codex în curs. Motorul refuză mutarea în Coș în timpul unei generări sau randări. Mutarea grupează proiectul, randările și legăturile locale la conversațiile sale. Arhivarea păstrează datele pe loc. Schimbarea proiectului deschis lasă rezultatele și aprobările în proiectul de origine.

### Codex în aplicația Mac

În modul local, salvarea unui mesaj în Brief nu pornește nimic. După activarea Codex, interfața pornește o singură cerere pentru mesajul tocmai salvat. Creatorul poate alege explicit un mesaj vechi fără răspuns. [Exemplul sintetic](examples/brief-codex.json) arată cererea, răspunsul intern și mesajul salvat.

- Pe originea privată `gsd://app`, `GET /codex/status` întoarce starea conexiunii, modelele, modelul ales și ultima încercare. `POST /codex/connect`, `/codex/login` și `/codex/disconnect` primesc un obiect gol. `POST /codex/model` primește `model` și opțional `effort` din lista `efforts` a modelului. Fără un nivel explicit folosește `defaultEffort` din catalog. Alegerea este comună camerelor, se salvează pe cont și se aplică de la următorul mesaj. Nu există rute Codex pe serverul web.
- `POST /codex/turn` primește `project`, `message` și `revision`. Aplicația recitește proiectul și verifică mesajul, revizia, sursa și versiunea. `POST /codex/stop` cere oprirea prin `id` al încercării active. La întrerupere sau eroare, textul parțial rămâne temporar. Recitirea stării nu pornește altă cerere.
- Procesul principal Electron citește prin socket `GET /internal/codex-tools` și înregistrează 13 instrumente la crearea conversației. `POST /internal/projects/{id}/codex-tool` primește `revision`, `reply_to` și `call` cu `tool` și `arguments`. Gazda fixează proiectul, mesajul și revizia. Modelul nu le poate înlocui. Cele 14 rețete sunt comune cu MCP. Pentru `get_brief` privat, `guidance` include instrucțiunile locale pentru etapa în lucru și cererea curentă. Procesul principal le include în contextul mesajului. Citirile omit celelalte mesaje, numele fișierelor și căile.
- În AI Studio, pentru un mesaj cu referințe exclusiv la imagini și fără sursă sau montaj, `POST /codex/turn` acceptă opțional `analyzeImages: true` doar prin „Trimite și analizează”. Enter folosește ID-urile. În lipsa opțiunii, cererea de analiză este refuzată fără dialog. Acordul expiră la încheierea cererii și nu se salvează în proiect.
- Dacă instrumentul cere acord, `run.permission` conține un `id` unic, `kind` și domeniul cererii. Pentru `media` sunt enumerate aliasurile și versiunea, pentru `quote` modelul. `POST /codex/permission` primește `id` și `allow` boolean. Acordul pentru cadre, sunet, transcrieri, subtitrări și analize acoperă sursa, montajul curent și materialele menționate doar în acea cerere. Acordul pentru o estimare Higgsfield cu date sintetice este separat. Doar gazda transmite motorului `permission` sau estimarea `quote`. O estimare nu acordă dreptul de a cheltui.
- Validarea propunerii întoarce `staged: true`, fără scriere. După finalizare, doar Electron trimite prin socket `POST /internal/projects/{id}/codex-reply` cu `revision`, `reply_to`, `text`, opțional `proposal` și `quote`. Propunerea poate fi `reply_brief` cu `steps` sau `edit`, `propose_stage` ori `propose_generation`. Motorul verifică din nou contextul sub blocarea proiectului. Salvează atomic propunerea și un singur răspuns cu `provider: "codex"`. Clientul MCP poate citi acest câmp prin `get_brief`, fără să îl poată seta. Oprirea sau eșecul înainte de salvare elimină propunerea.
- Pe Mac, creatorul poate porni o randare Blender autorizată prin `POST /api/projects/{id}/generations/{generation_id}/render` cu `revision`. Ruta admite doar cost zero și o singură preluare. Codex nu poate apela ruta, aproba, alege sursa, porni generări cu plată sau exporta.

[Exemplul planului de producție](examples/brief-studio.json) include o propunere pentru prima etapă. În varianta desktop, `reply_brief` poate include `stage_kinds` aliniat cu `steps` și `first_generation` cu parametrii de producție fără ID-uri de proiect, etapă sau mesaj. Motorul caută o etapă de tipul cerut, indiferent de poziție, validează materialele și salvează planul, propunerea și răspunsul în aceeași revizie. O eroare anulează întreaga scriere. Un plan simplu rămâne valid. Nicio propunere nu pornește generarea.

### Higgsfield direct în Studio pe Mac

[Exemplul sintetic](examples/studio-higgsfield.json) arată propunerea Codex și cererile pentru estimare, generare și compatibilitate cu propunerile vechi. Prețul este fictiv. Rutele există numai în aplicația desktop, prin socketul privat. Niciun instrument Codex sau MCP nu poate apela aceste rute.

- `GET /api/higgsfield` citește starea locală `missing`, `off`, `linked` sau `ready`, disponibilitatea Blender și, după verificare, contul mascat și spațiul de facturare. `POST /api/higgsfield/{action}` cu `{}` permite `connect`, `login`, `disconnect` și `voices`. Conectarea verifică sesiunea CLI curentă. Doar `login` cere autentificare în browser. Deconectarea păstrează sesiunea CLI. `voices` întoarce vocile presetate disponibile cu `id` și `name`.
- Pentru o propunere Codex cu plată, `estimated_credits: 0` indică un preț încă necunoscut. Cererea salvată are `connector: "higgsfield"`, `status: "permission"` și niciun preț. Pentru voce, creatorul alege ulterior un preset. Estimarea sintetică opțională din Brief nu autorizează transferul sau generarea.
- Sub `/api/projects/{id}/generations/{generation_id}/higgsfield`, fiecare POST cere `revision`. La `/estimate` se adaugă `voice_id` doar pentru voce. Motorul folosește text sintetic, fără atașamente. Răspunde cu `totals`, o listă de plafoane în credite pentru 1–4 imagini sau un singur clip ori o singură voce. Estimarea rămâne în memoria procesului, legată de cont, spațiu, cerere și voce.
- `/generate` cere `count`, `credits` egale cu totalul selectat și, pentru voce, `voice_id`. O singură acțiune permite transferul promptului și al materialelor enumerate și autorizează bugetul total. Fiecare material distinct se încarcă o singură dată. În `pricing` se salvează `transfer_revision`, `batch_count` și `budget_credits`. Dacă prețul real depășește bugetul înainte de prima trimitere, rămâne `quoted` cu `price_changed: true` și noul total în `estimated_credits`. Acordul nou prin `/submit` cu `credits` reutilizează aceleași fișiere încărcate. Ruta `/quote` rămâne pentru clienți mai vechi.
- O singură scriere sub blocarea proiectului marchează toate variantele `claimed` înainte de prima trimitere. Fiecare variantă are un ID unic și propriul `confirmed_credits`. Grupurile de imagini au același `group_id` și poziții `position` de la 1 la `batch_count`. Ordinea se păstrează în conversație, indiferent de momentul descărcării. Un cost peste plafonul reverificat pe variantă oprește restul grupului. Fără confirmare, operațiunea incertă rămâne `claimed`. Restul variantelor netrimise sunt `failed` cu `failure: "skipped"`. Nicio trimitere nu se repetă automat.
- După primirea unui `provider_job_id`, starea devine `running`. Motorul urmărește automat aceeași operațiune, inclusiv după repornire, reconectare și erori temporare de citire. `/check` rămâne disponibil pentru compatibilitate. Un rezultat valid pentru operațiunea în curs, același model și etapa existentă devine material AI, cu `asset_id` și `completed` într-o singură scriere. Dacă între timp creatorul a ales o imagine, rezultatele sosite ulterior se adaugă la variante și păstrează alegerea. Adresa temporară a rezultatului nu se salvează.
- Pentru o cerere cu `connector`, ruta generală de decizie acceptă doar `decline` înainte de preluare. `start_generation`, `report_generation` și `complete_generation` o resping. O revizuire închide cererile afectate ca `superseded`. Nu se retrimite automat nicio scriere.

### Etapele din Studio

- Toate etapele sunt sugestii. Pot fi abordate în orice ordine. Un `kind` indică tipul propunerii pentru acea etapă. Pentru un personaj nou se poate sugera `outfit` între `portrait` și `character`. O cerere pentru 1–4 imagini poate preselecta cantitatea în `suggested_count`. Doar `count` confirmat la generare autorizează cantitatea.
- În răspunsul la o idee, `steps` are 1–64 de titluri. Motorul atribuie câte un ID fiecărei etape din `stages`. La reordonare, etapele cu titluri identice își păstrează ID-urile și variantele. Cele eliminate sunt arhivate în `previous_stages`. O etapă cu o alegere sau o generare preluată nu poate fi eliminată din plan.
- [Exemplul cu etape opționale](examples/studio-optional.json) arată acțiunile `skip` și `resume` pentru o etapă fără selecție. `skip` setează `skipped: true` și închide cererile netrimise ale etapei ca `superseded`. Variantele și rezultatele în curs sunt păstrate. `resume` elimină marcajul. Aceste acțiuni nu trimit mesaje, nu repetă cereri și nu aprobă materiale.
- În Brief pe desktop, `propose_generation` poate viza orice etapă existentă sau folosi `stage_id: "new"` când tipul lipsește. O cerere directă de video poate înlocui destinația veche a mesajului. Propunerea marchează sugestiile anterioare fără selecție ca omise în aceeași revizie. Referințele selectate pot avea rolurile `identity` și `location`, fără `opening`. Propunerea rămâne în așteptarea acordului creatorului.
- `propose_stage` primește project_id, revision, stage_id și asset_ids. Toate propunerile trebuie să existe în proiect. Numai creatorul alege materialul folosit în fiecare etapă.
- [Alegerea imaginilor](examples/studio-image-choice.json) folosește `select_image` pentru prima alegere sau înlocuirea ei cu o altă imagine a etapei și `clear_image` pentru deselectare. Ambele actualizează `approved_asset_id`, inclusiv în proiectele v1 existente, fără feedback, mesaj în Brief sau generare. Acțiunile nu se aplică etapelor video, voce sau previzualizare 3D.
- La schimbarea sau deselectarea imaginii, etapele dependente cu o alegere pierd selecția și primesc `needs_review: true`. Variantele rămân disponibile. Portretul, ținuta, locația, obiectul și vocea se păstrează dacă nu folosesc o referință schimbată. Etapele ulterioare fără tip se revizuiesc preventiv. Cererile încă netrimise afectate de schimbare devin `superseded`. Alegerea nu autorizează cheltuieli.
- `approve` rămâne disponibil în orice ordine pentru celelalte materiale și pentru compatibilitate. `revise` păstrează variantele, trimite feedback în Brief cu `stage_id` și redeschide alegerea vizată și alegerile dependente. Înregistrările de generare indică dependențele indiferent de ordinea etapelor.
- Creatorul poate transfera un MP4 aprobat fără parcurgerea celorlalte etape. Un MP4 independent cu rol `variant` poate fi ales direct dacă nu este în evaluare într-o etapă activă și nu există deja alt clip aprobat. Cererile încă netrimise expiră la alegerea sursei. După transfer poate schimba în continuare imaginile. Sursa și montajul rămân intacte. În lipsa unui plan, rămâne disponibilă alegerea directă a sursei.

### Producție și aprobări prin MCP

Un mesaj din Studio poate indica orice etapă din proiect prin `stage_id`. „Cere o variantă” atașează această destinație ciornei. Salvarea mesajului nu generează materiale. O propunere MCP trebuie să respecte destinația explicită a mesajului. Pentru o etapă omisă, creatorul o reia întâi în Studio.

[Exemplul de propunere MCP](examples/studio-generation.json) are un preț fictiv. Tabloul opțional `generations` păstrează o înregistrare pentru fiecare încercare. Fiecare operație folosește ID-ul proiectului și revizia curentă. Doar site-ul local poate înregistra acordul creatorului.

| Operație | Date și efect |
| --- | --- |
| `propose_generation` | `stage_id`, `message_id`, `kind`, `prompt`, `estimated_credits`, lista ordonată `references` cu `asset_id` și `role`, configurația tipului ales. Salvează cererea și atribuie un ID unic. |
| `POST /api/projects/{id}/generations/{generation_id}` | `revision` și `action`. Pentru materiale externe, `allow_inputs` trece din permission în quoted. Fără materiale, cererea începe în quoted. `approve` autorizează o singură încercare în limita afișată. `decline` refuză sau retrage acordul înainte de preluare. Răspuns 200 cu proiectul actualizat. |
| `start_generation` | `generation_id` și `confirmed_credits`. Respinge depășirea plafonului și preluarea repetată. Blender rulează local și atașează rezultatul. Pentru celelalte modele răspunde cu `submitted=false`, configurația și numele rezultatului. Clientul AI al creatorului face trimiterea prin propriul conector. |
| `report_generation` | `generation_id`, `status=running` și ID-ul opac `provider_job_id` al operațiunii. La eșec confirmat, `status=failed` cu același ID dacă a fost înregistrat. |
| `complete_generation` | `generation_id` și același `provider_job_id`. Un singur fișier din inbox cu numele exact al cererii și extensia tipului așteptat devine material AI și opțiune la etapa corectă în aceeași scriere. |

- `portrait` folosește Soul 2.0 la 2K, 3:4, fără referințe. `outfit` folosește Nano Banana 3 la 2K, 3:4. `character` folosește Nano Banana 3 la 4K, 16:9. Motorul fixează formatul și rezoluția. `location`, `object`, `storyboard`, `anchor` și `frame` folosesc Nano Banana 3 la 2K cu formatul cerut. Pentru `quote_higgsfield` doar Nano Banana 3 acceptă `resolution` explicit, `2k` implicit sau `4k` pentru fișa personajului. `voice` cere un `voice_id` și cel mult 500 de caractere pentru ElevenLabs v4. `previs` cere obiectul `scene` de la `blender_previs`, 1–4 s și zero credite. `video` cere `aspect`, `duration_s` între 4 și 10 și folosește Seedance 2.5 în mod Draft la 480p. `generate_audio` este implicit false.
- Fișa cere întâi `identity`, apoi `outfit` când există o ținută aleasă. Fiecare material aprobat în etapele de portret și ținută trebuie respectat. O fișă independentă poate folosi doar un portret ales. Pentru `anchor` se pot folosi o identitate, o locație, ambele sau doar o descriere.
- Rolurile `identity`, `outfit`, `location`, `object`, `style`, `opening` și `ending` cer imagini. `motion` cere un clip și `sound` o pistă audio. Ultimele două roluri sunt pentru producția video. Clientul preia prețul dintr-o estimare, apoi confirmă costul configurației reale. O estimare sintetică nu include întotdeauna costul referințelor.
- Un rezultat video devine variantă, celelalte rezultate devin referințe. Fiecare are `generation_id` și `ai_label=true`. Materialul și montajul rămân neaprobate până la decizia creatorului. Revizuirea invalidează cererile active afectate, marcate `superseded`. Nu anulează operațiuni la furnizor. Un răspuns pierdut cere verificarea stării înaintea oricărei alte acțiuni.

### Stil și timp în Editing Room

[Exemplul de revizie](examples/brief-effects.json) accelerează primul segment și plasează tranziția pe tăietura de la secunda 1.

- `analyze_references` primește `project_id` și lista ordonată de ID-uri vizuale distincte `asset_ids`. Răspunde cu `source`, `references` și `revision`. Fiecare referință păstrează aliasul și măsurătorile proprii. `suggested_grade` este o aproximație față de sursa originală sau null fără sursă. Pentru video, timpii tăieturilor, lungimile cadrelor și mișcarea sunt estimate la 15 Hz. Deplasările pozitive indică dreapta și jos. Instrumentul nu salvează versiuni.
- `keep[].speed` și `segments[].speed` acceptă 0,5–2. Păstrează viteza existentă pentru o porțiune cu viteză uniformă. Pentru a reveni la viteza normală folosește 1. Durata în cadre este cea a intervalului sursă pe grila de 60 Hz împărțită la viteză și rotunjită la cel mai apropiat întreg, cel puțin un cadru. Timpii subtitrărilor și efectelor sunt pe noul montaj. O pistă independentă sau o inserție video care ar trebui accelerată necesită intervale explicite.
- `grade` înlocuiește ajustările sursei. Acceptă `brightness` între −0,3 și 0,3, `contrast` între 0,5 și 1,5, `saturation` între 0 și 2 și `warmth` între −0,5 și 0,5. Obiectul gol le elimină.
- `effects` înlocuiește lista de maximum 64 de efecte pe sursă, înainte de inserții și text. Fiecare are `kind`, `at` și `duration` în secunde. Sunt suportate blur, vignette, monochrome, fade-in, fade-out, dip-black, dip-white și dissolve. Fade cere minimum două cadre, dip minimum trei. Dissolve folosește 4–120 cadre centrate pe o tăietură, fără suprapunere cu alt dissolve. Folosește cadrele de la marginea celor două segmente și nu schimbă durata. Lista goală elimină efectele.

### Inserții explicite în Editing Room

[Exemplu de răspuns MCP](examples/brief-layers.json) pentru ultimul mesaj din [proiect](examples/workspace.json). Prima cerere de montaj pornește de la sursa intactă. Răspunsul și versiunea neaprobată se salvează atomic.

- `edit.keep` folosește intervale din sursă. `captions`, `zooms` și `broll` înlocuiesc integral listele respective după tăiere. Câmpurile omise păstrează conținutul rămas după tăiere. `broll: []` șterge inserțiile și `music: null` scoate pista adăugată.
- Fiecare `src` nou sau modificat trebuie să fie un ID secundar al proiectului menționat în mesaj și permis pentru inserare. `style_only_ids` este un subset al `asset_ids` din mesaj. Materialele respective pot fi inspectate, dar nu pot fi introduse în montaj prin acea cerere.
- `broll` suprapune imagini și clipuri fără sunet în ordinea listei. `at` și `duration` folosesc secundele montajului înaintea cartonașului final. `in` este poziția în fișier, implicit 0, obligatoriu 0 la imagini. `position` poate fi full (implicit), center, top-left, top-right, bottom-left sau bottom-right. Inserțiile mici încap într-o zonă de 40% pe fiecare axă.
- `music` adaugă o pistă WAV sau MP3 la sunetul sursei. `volume_db` este obligatoriu între −60 și 0. `at` și `in` pornesc implicit de la 0. Fără `duration`, pista se oprește la primul capăt de material sau de montaj. O tăiere care ar împărți pista în fragmente discontinue cere o nouă alegere explicită pentru `music`.

## Exemple istorice de compatibilitate v1

1. Deschide un proiect simulat cu [upload](examples/upload.json) și o listă care conține [stilul](examples/style.json). Motorul mapează `asset_001` la un clip local de test. Numele de fișiere și căile de pe disc nu trec prin API.
2. Alege stilul → [v1](examples/edit.json) → cere randare `preview` → urmărește [jobul](examples/jobs.json). Pentru simulare se poate folosi un MP4 ales local în browser. Marchează explicit simularea. Nu pretinde că acel fișier a fost randat.
3. Aprobă v1. În testul de revizie, trimite lista goală de zoomuri. [v2](examples/edit-v2.json) păstrează tăieturile, sunetul și subtitrările. Se schimbă doar versiunea, ID-ul și lista de zoomuri. [Proiectul](examples/project.json) are acum v2 în lucru și v1 aprobată.
4. Redă cele două preview-uri, alege v2 sau revino la v1. Aprobă versiunea dorită și exportă exact versiunea aprobată. Simulează și cazul în care MCP a salvat deja v2 și site-ul încearcă să modifice v1 → [conflict](examples/error.json).

## Transport

- Pe Mac, Electron servește interfața la `gsd://app/` și trimite aceleași rute `/api` printr-un socket Unix privat. Doar acest motor acceptă POST în flux fără `Content-Length`, cu verificarea limitei în timpul citirii. API-ul web cere în continuare `Content-Length` la POST.
- Local, Vite la `http://127.0.0.1:5173` trimite `/api` la FastAPI pe `http://127.0.0.1:8000`. Web folosește rute relative. Adresele locale nu se folosesc dintr-o pagină publicată.
- JSON UTF-8, câmpuri obligatorii ca în exemple, valori nule doar unde sunt descrise. ID-uri opace de tip șir. Versiuni întregi începând de la 1. GET nu are corp. Răspuns 200 dacă tabelul nu indică alt cod. Uploadurile folosesc `multipart/form-data`.
- Timp în secunde, intervale cu început inclus și sfârșit exclus. Cuvintele și `segments[].in/out` folosesc timpul sursei. Subtitrările, zoomurile și inserțiile folosesc montajul de la zero. B-roll se suprapune, cartonul final se adaugă la sfârșit. `music` și `end_card` pot fi null. Orice `src` este un ID de material accesibil proiectului. `ai_label: true` se păstrează la fiecare versiune și se afișează pe rezultat.
- În exemple, `edit_001` durează 7,55 s (2,70 + 3,35 + 1,50). Segmentele sunt fixate manual pentru a testa randarea și compararea versiunilor. Transcriptul fictiv lasă pauze mai lungi de 0,35 s. Verifică separat tăierea automată a pauzelor pe un clip cu voce. Dacă un material opțional lipsește, montajul poate avea `broll: []` și `music: null`.
- Pentru proiectele cu materiale suplimentare, o inserție din `broll` are forma `{"at":4.0,"src":"asset_002","duration":1.2}`, iar o pistă `music` are forma `{"src":"asset_003","volume_db":-18}`. Nu presupune că aceste materiale există în proiectul de test.

## API necesar pentru demo

| Cerere | Intrare | Răspuns |
| --- | --- | --- |
| `POST /api/upload` | `file` MP4, câte un proiect nou pentru fiecare upload principal | 201 [upload.json](examples/upload.json), cuvinte cu timpi în `transcript`, listă goală la material mut |
| `GET /api/styles` | — | listă de obiecte [style.json](examples/style.json), inclusiv când există un singur stil |
| `POST /api/edit` | `{"project_id":"prj_001","asset_id":"asset_001","style_id":"ugc-produs-rapid"}` | 201 [edit.json](examples/edit.json), prima versiune a proiectului, o singură dată |
| `GET /api/projects/:id` | ID proiect | [project.json](examples/project.json), înainte de primul montaj ambele versiuni sunt null și lista este goală |
| `GET /api/projects/:id/edits/:version` | ID proiect și număr versiune | montajul imuabil al versiunii cerute |
| `POST /api/edit/revise` | [revise.json](examples/revise.json) sau modificare manuală descrisă mai jos | 201 [edit-v2.json](examples/edit-v2.json) |
| `POST /api/chat` | aceeași cerere în limbaj natural ca la `revise` | rută veche de revizie, 503 pentru text pe baza curentă. Ambele camere trimit mesajele prin Brief |
| `POST /api/edit/restore` | `{"project_id":"prj_001","base_version":2,"source_version":1}` | 201 copie nouă v3 din v1. Păstrează v1 și v2 |
| `POST /api/approve` | `{"project_id":"prj_001","base_version":2,"approved":true,"comment":""}` | proiect actualizat. Cu `approved: true`, motorul aprobă versiunea curentă. Cu `approved: false`, păstrează atât aprobarea anterioară, cât și propunerea pentru corecturi |
| `POST /api/render` | `{"project_id":"prj_001","version":2,"quality":"preview"}`, calitate `preview` sau `final` | 202 job, de regulă `queued`. Preview pentru orice versiune, final numai pentru `approved_version` |
| `GET /api/jobs/:id` | ID job | un singur obiect din [jobs.json](examples/jobs.json) |
| `GET /api/media/:id` | ID material sau rezultat, opțional antet `Range` | MP4 cu `Content-Type: video/mp4`, `Accept-Ranges: bytes`, 200 sau 206 cu `Content-Range`. Interval invalid → 416 |

## Versiuni, controale și MCP

- `head_version` este ultima versiune creată. `approved_version` este null până la prima aprobare. O revizie sau o restaurare adaugă o versiune și lasă aprobarea veche intactă. Web arată explicit numărul exportat. Refuzul nu publică și nu șterge nimic. Butonul „Revino” folosește `restore`.
- Pentru o modificare manuală, înlocuiește `request` din revizie cu `"changes":{"zooms":[]}` sau cu `"changes":{"captions":[{"start":0,"end":1.1,"text":"Ceasul","emphasis":true}]}`. În v1 se înlocuiesc integral doar listele trimise, dintre `zooms` și `captions`. Exact una dintre `request` și `changes`. Modificările manuale nu cer Claude API.
- **D32 · Poziția textului, aprobată de A și B.** Fiecare element din `captions` poate avea un câmp opțional `position` cu una dintre valorile `"top"`, `"center"` sau `"bottom"`. Textul este centrat orizontal. Fără câmp se păstrează poziția presetului, jos pentru Original și la centru pentru UGC. Nu se adaugă câmpul la citirea montajelor vechi. O valoare nulă sau necunoscută produce 422. [Exemplul de revizie](examples/revise-position.json) mută sus doar primul text din v2. Poziția se păstrează la corectarea textului, la tăieturi și la restaurare. O mutare este o schimbare vizibilă în comparație chiar dacă textul și timpii coincid.
- Instrumentul MCP local `revise_edit` primește [aceleași argumente](examples/revise.json), apelează aceeași revizie o singură dată și întoarce montajul salvat. Nu publică, nu aprobă și nu închiriază GPU. Pe proiectul deschis, web recitește proiectul la revenirea în tab și la 2 s cât este vizibil. Dacă apare o versiune nouă, o încarcă și cere preview. Păstrează mesajul netrimis al utilizatorului.
- Motorul verifică atomic `base_version == head_version` la salvare, inclusiv după un apel AI. O bază veche produce 409. Reîncarcă proiectul și oferă reaplicare explicită. Nu retrimite automat mutații și nu pierde istoricul după refresh.

## Joburi și erori

- [jobs.json](examples/jobs.json) conține secvențele `preview_v1` pentru v1 și `preview` pentru v2, alternativa `failed` pentru v2 și un rezultat `final` după aprobarea v2. Cheile exterioare sunt doar pentru teste. `progress` este procent întreg 0–100. Versiunea, proiectul și calitatea rămân fixe pe durata jobului.
- Interoghează la 1 s până la `succeeded` sau `failed`. După 90 s fără rezultat, oferă reluarea urmăririi aceluiași ID. Nu porni automat alt job. La succes redă `result_url` doar pentru versiunea și calitatea cerute. La eșec păstrează ultimul preview bun și afișează eroarea.
- Erori HTTP în forma [error.json](examples/error.json). `current_version` apare numai la conflict de versiune. În job, `error` conține direct obiectul interior al erorii sau null. Fără chei ori căi locale în mesaje.
- Coduri minime 404 `NOT_FOUND`, 409 `VERSION_CONFLICT` sau `NOT_APPROVED`, 415 `UNSUPPORTED_MEDIA`, 422 `INVALID_INPUT`, 503 `PROVIDER_UNAVAILABLE`. Jobul poate eșua cu `RENDER_FAILED`. `retryable` permite reîncercarea explicită după remediere.

## Funcții suplimentare, fără dependențe pentru primul montaj

- **Stil derivat, propunere ulterioară.** `POST /api/styles/from-reference` primește `file`, `project_id` și `style_id` prin multipart. 201 [reference.json](examples/reference.json). Stilul derivat aparține proiectului și poate fi folosit la `/api/edit`. Prima măsurătoare este ritmul, celelalte câmpuri se moștenesc din preset. Nu se încarcă drept sursă de montaj.
- **AI Studio.** [studio.json](examples/studio.json) este catalogul local de exemple. O fișă descrie rețeta și exemplul pregătit. Exemplul ales se încarcă o singură dată ca variantă. Deschiderea în Editing Room folosește ID-ul salvat. `POST /api/avatar` rămâne rezervat pentru o etapă ulterioară, fără apel în demo.
- **Analytics.** [analytics.json](examples/analytics.json) este un exemplu local, fără OAuth. Site-ul calculează rata de finalizare din numere introduse, afișează diferența în puncte procentuale și propune un test. Pentru zero vizualizări afișează „Date insuficiente”. Recomandarea intră în chat ca text editabil și se trimite numai după confirmare.
