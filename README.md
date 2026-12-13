# GSD Media

**[Încearcă proiectul FREQ](https://gsd-media-hackstage.vercel.app/#/demo)** · [Deschide studioul](https://gsd-media-hackstage.vercel.app/) · [Vezi rețeaua](https://gsd-media-hackstage.vercel.app/#/retea)

HackStage 2026 · București · Content & producție · Adrian și Răzvan

Un creator poate trece de la o idee la un montaj aprobat fără să piardă referințele sau versiunile intermediare. Scrie cererea în **Brief**, alege direcția vizuală în **AI Studio** și compară variantele în **Editing Room**. Pe Mac, sursa rămâne intactă, iar exportul folosește versiunea aprobată de creator.

[![Patru unghiuri ale produsului fictiv FREQ, cu un cadru selectat în AI Studio](docs/images/studio.png)](https://gsd-media-hackstage.vercel.app/#/demo)

## Un minut pentru juriu

1. În [AI Studio](https://gsd-media-hackstage.vercel.app/#/demo), alege primul cadru al spotului FREQ. Poți schimba selecția. Apasă **Montează**.
2. Pornește redarea, selectează **Compară** și deplasează cursorul. Urmărește același moment în montajul simplu și în varianta cu mișcare și titluri.
3. Alege v1 sau v2, aprobă versiunea și simulează exportul.
4. În [Rețea și securitate](https://gsd-media-hackstage.vercel.app/#/retea), selectează o zonă, filtrează testele blocate și deschide topologia originală.

| [Acasă](https://gsd-media-hackstage.vercel.app/) | [Comparația montajelor](https://gsd-media-hackstage.vercel.app/#/demo) |
| --- | --- |
| ![Clac și Brief în interfața comună](docs/images/home.png) | ![Versiunile v1 și v2 la același moment](docs/images/compare.png) |

## Ce rulează unde

| Pe site, fără cont | În aplicația pentru Mac |
| --- | --- |
| Exemple sintetice și proiectul demonstrativ FREQ | Proiecte locale, referințe, fișiere și conversații persistente |
| Montaj de șase secunde redat în browser, aprobare și export simulate | Motor Python, FFmpeg, previzualizare la 540p și export la 1080p |
| Fără cereri către servicii AI sau către motorul unui vizitator | Codex, MCP, Blender și opțional Higgsfield, cu acordul creatorului pentru servicii cu cost |

## Rețea și securitate

Răzvan a proiectat pentru o versiune găzduită a GSD Media patru zone separate în Cisco Packet Tracer 9.0.1. Cele zece teste de acces web au dat rezultatele așteptate în simulator. Șase conexiuni au fost permise și patru blocate. De exemplu, proxy-ul poate contacta API-ul, dar accesul său direct la baza de date este blocat.

[![Schema interactivă cu patru VLAN-uri și rezultatele testelor](docs/images/network.png)](https://gsd-media-hackstage.vercel.app/#/retea)

[Documentație și limite](docs/network/README.md) · [Topologia originală](docs/network/topologie.jpg) · [Prezentare Word](docs/network/GSD-Media-Arhitectura-retea.docx)

Această rețea este o simulare separată de Vercel. Fișierul Packet Tracer conține parole de laborator și rămâne în afara depozitului public.

## Rulează local

Pentru site ai nevoie de Node.js 22.12+ și npm. Rulează din rădăcina proiectului.

```sh
npm --prefix web ci
npm --prefix web run build:jury
npm --prefix web run preview -- --outDir dist/jury
```

Deschide adresa locală afișată de Vite și apasă **Încearcă demo-ul**. Pentru aplicația completă, urmează [configurarea motorului](engine/README.md) și [pornirea pe Mac](desktop/README.md). [Verificările](docs/verification.md) descriu testele, datele sintetice și limitele versiunii.

| Componentă | Sursă |
| --- | --- |
| Interfață comună React și TypeScript | [web](web/README.md) |
| Aplicație Electron | [desktop](desktop/README.md) |
| Motor local, randare și MCP | [engine](engine/README.md) |
| Modele de date și exemple | [contract](contract/README.md) |
| Stiluri și fluxuri de producție | [library](library/README.md) |
| Clac și cadrele FREQ | [Model Blender](design-lab/model/Clac.blend) · [GLB](design-lab/model/Clac.glb) · [surse 3D](design-lab/src/) |

## Contribuții și utilizarea AI

Adrian a lucrat la produs, producție video, motorul local, aplicația Mac și integrarea pentru jurizare. Răzvan a contribuit la interfața web și a proiectat și testat arhitectura de rețea. Echipa a folosit Codex și Claude pentru programare, design, verificări și asistență la simulare. Clac și produsul fictiv FREQ au fost realizate în Blender cu asistență AI. Imaginile din această pagină sunt capturi ale site-ului demonstrativ.
