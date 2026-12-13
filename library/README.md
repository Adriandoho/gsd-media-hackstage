# Biblioteca GSD Media

## Workflow-uri pentru AI

AI-ul creatorului citește catalogul prin `list_workflows`, alege rețeta după
cerere și o încarcă prin `get_workflow`. Fără argument, primește montajul UGC.

| Cererea creatorului | Skill | Primul rezultat de verificat |
| --- | --- | --- |
| Am o idee pentru un film. | [gsd-studio](workflows/gsd-studio/SKILL.md) | Plan adaptat ideii, fișe, storyboard și variante aprobate pe rând |
| Am un clip și mai multe repere de montaj. | [gsd-editing](workflows/gsd-editing/SKILL.md) | Ritm, mișcare și culoare măsurate separat. Modificări numai la cerere |
| Am filmarea. Scoate reluările, dar păstrează demonstrația. | [gsd-ugc](workflows/gsd-ugc/SKILL.md) | Montaj curățat, cu motivele și timpii tăieturilor |
| Vreau să prezint un produs cu un personaj fictiv. | [gsd-ugc-production](workflows/gsd-ugc-production/SKILL.md) | Două deschideri și dovada vizuală a afirmației |
| Vreau un film de produs, cu sau fără mâini în cadru. | [gsd-valusis](workflows/gsd-valusis/SKILL.md) | Planșa produsului, apoi priza și contactul dacă apar mâini |
| Vreau o singură mișcare de cameră printr-un șir de vehicule. | [gsd-supercars](workflows/gsd-supercars/SKILL.md) | Traiectoria, ordinea și momentele în care se vede fiecare vehicul |
| Vreau un scurtmetraj animat panoramic. | [gsd-wick](workflows/gsd-wick/SKILL.md) | Povestea, schimbarea emoțională și momentele care au nevoie de liniște |

### Rețete automate în Brief

Aplicația alege instrucțiunile după cerere și etapa deschisă. Le poți actualiza separat.

- [Imagine](workflows/image-generation/SKILL.md) pentru compoziție, produs și poster.
- [Portret](workflows/character-portrait/SKILL.md) pentru o singură identitate de studio în fiecare imagine.
- [Ținută](workflows/outfit/SKILL.md) pentru haine, pantofi și accesorii fotografiate de sus.
- [Fișă de personaj](workflows/character-sheet/SKILL.md) pentru o singură planșă cu trei vederi.
- [Locație](workflows/location/SKILL.md) pentru cadrul gol.
- [Cadru de referință](workflows/anchor-frame/SKILL.md) pentru integrarea personajului în decor.
- [Seedance Prompt Writer](workflows/seedance-prompt-writer/SKILL.md) pentru regia și continuitatea fiecărei scene.

Fiecare rețetă de producție include [pașii comuni](workflows/production.md).
AI-ul prezintă variantele și așteaptă aprobarea creatorului la fiecare etapă.
Pe [Mac](../desktop/README.md#higgsfield-in-ai-studio), Codex pregătește
propunerea în Brief. Creatorul alege numărul de imagini și aprobă printr-un clic transferul și
bugetul total. Studio afișează automat rezultatele în Brief și le atașează etapei. Blender rulează local.

Un client extern poate folosi [instrumentele MCP](../engine/README.md#production-through-mcp)
pentru verificarea accesului, studii Blender și estimări cu date sintetice.
Pentru propriile propuneri cu plată, clientul folosește conectorul creatorului
după aprobarea materialelor și a bugetului.

### Planșe de identitate

- Pentru fiecare obiect important, Nano Banana 3 la 2K arată același produs din față, la trei sferturi, din profil și în detaliu. Verifică proporțiile și marcajele față de referințe și proba de cameră.
- Pentru un personaj uman fictiv, creatorul alege întâi portretul Soul 2.0. Nano Banana 3 pregătește separat ținuta la 2K. Fișa de personaj la 4K include corpul din față, spatele și un singur prim-plan al feței alese.
- Planșele sunt independente. Când apar și produsul și personajul, ambele cer aprobare. Locația se verifică într-o singură imagine separată.

### Mișcarea și imaginea de start

AI-ul pregătește referințele aprobate, apoi verifică mișcarea în Blender.
Pentru Seedance 2.5 folosește `omni_reference`. Trimite împreună clipul
Blender integral pentru cameră și ritm, planșele pentru identitate, locația
pentru decor și lumină și, dacă e cazul, vocea pentru sincronizare.

Prima generare a fiecărui video este un draft la 480p. Pentru Seedance 2.5
verifică `draft=true` și `resolution="480p"` înainte de lansare. Păstrează ID-ul
și prezintă draftul. O reluare sau finalizarea la rezoluție mai mare are
nevoie de acord și buget propriu.

Imaginea de start este opțională. Dacă o alege creatorul, AI-ul o adaugă
o singură dată în `start_image` și păstrează celelalte referințe. Un cadru
final separat se pregătește doar la cerere. Înainte de încărcare, creatorul
confirmă ce materiale pot ajunge la furnizor. Bugetul se aprobă separat.
După generare, AI-ul compară filmul cu previzul la aceiași timpi, inclusiv
pe parcursul mișcării. Vezi [ambele variante](workflows/production.md#direct-video-with-references).

### Montaj și predare

La [importul MCP](../engine/README.md#import-through-mcp) AI-ul poate asculta
și transcrie direct. Poate cere separat timpii estimați de Whisper pe sursă
sau pe un preview. Doar ruta veche de upload transcrie automat. Pentru [analiza referințelor](workflows/editing.md), clientul separă măsurătorile de modificările solicitate.
În modul motor, `#/editing?project=<project_id>` deschide proiectul MCP în
Editing Room pe aceeași instanță. Folosește ID-ul primit, fără un nou upload.
După aprobarea montajului, creatorul poate cere subtitrări fidele sau text
editorial, ori poate păstra imaginea fără text. AI-ul verifică textul pe
imaginea și vocea montate. Creatorul aprobă și [exportă versiunea aleasă](../engine/README.md#export-the-approved-edit) în Editing Room.

Rețetele sunt scrise pentru GSD pornind de la experiența Doho_Media.
Biblioteca nu include materiale de client, cod de proiect anterior sau credențiale.

## Stiluri pentru primul montaj

Fișierele JSON de la acest nivel respectă `contract/examples/style.json`.
[Original](original.json) păstrează sursa. [UGC produs](ugc-produs-rapid.json)
oferă o primă versiune verticală cu subtitrări și zoom. Site-ul listează aceste
stiluri prin `/api/styles`. Un stil poate fi folosit în mai multe workflow-uri.
