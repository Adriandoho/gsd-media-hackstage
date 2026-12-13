# GSD Media · rețeaua țintă, simulată în Cisco Packet Tracer

![Topologia din Cisco Packet Tracer](topologie.jpg)

Proiectul de rețea pentru versiunea găzduită a GSD Media: patru zone separate, în care tot ce nu e permis explicit e blocat. Construit și testat în Cisco Packet Tracer 9.0.1 pe 12–13 decembrie 2026, la HackStage.

**Simulare Cisco Packet Tracer 9.0.1.** Răzvan a proiectat rețeaua pentru o versiune găzduită. [Pagina interactivă de rețea](https://gsd-media-hackstage.vercel.app/#/retea) prezintă rezultatele raportate în simulator. Site-ul public folosește exemple în browser, iar motorul real rulează pe Mac. Fișierul de configurare Packet Tracer se păstrează separat deoarece conține parole de laborator.

| Fișier | Ce este |
| --- | --- |
| [topologie.jpg](topologie.jpg) | Captura de mai sus |
| [GSD-Media-Arhitectura-retea.docx](GSD-Media-Arhitectura-retea.docx) | Prezentarea scurtă pentru juriu |

## Ce protejează

- Materialul brut al creatorilor, proiectele, versiunile și aprobările: stau în zona de date.
- Cheile serviciilor plătite (modelele AI): stau în seiful de secrete și sunt folosite doar de pe server.
- API-ul și workerii de randare: nu se ajunge la ei direct din internet.

## Cele patru zone

| Zonă | Adrese | Ce conține | Cine are voie să intre | Iese la internet |
| --- | --- | --- | --- | --- |
| VLAN 10 · DMZ | 10.10.10.0/24 | PROXY 1, PROXY 2 | Doar CDN-ul (WAF), pe HTTPS | Nu |
| VLAN 20 · Aplicație | 10.10.20.0/24 | API 1, WORKER 1, DNS INT, BASTION | Proxy-urile, pe HTTPS spre API. Administrarea, prin SSH spre bastion | Doar pe HTTPS |
| VLAN 30 · Date | 10.10.30.0/24 | DB-SUPABASE, VAULT API | Doar VLAN 20 | Nu |
| VLAN 40 · Administrare | 10.10.40.0/24 | Laptopul ADMIN, administrarea switchurilor | Nimeni | Doar pe HTTPS |

Zona „Internet” din schemă (192.0.2.0/24) simulează lumea din afară: un vizitator (CLIENT), CDN-ul cu WAF, un DNS public și un furnizor extern (API-EXT). Adresele publice sunt din intervalele rezervate pentru documentație (RFC 5737), deci nu se ciocnesc cu adrese reale.

## Ce e construit și de ce

| Ce | La ce folosește |
| --- | --- |
| VLAN-uri 10, 20, 30, 40 | Împart serverele pe roluri. Un server compromis într-o zonă nu vede celelalte zone |
| Trunk 802.1Q și subinterfețe pe router | Tot traficul dintre zone trece prin router, unde stau regulile |
| Șase ACL-uri extinse | Regulile propriu-zise: cine, către cine, pe ce port. Fiecare listă se termină cu „refuză tot restul” |
| HSRP | R1 și R2 împart adresa de gateway `.1` din fiecare VLAN. R1 e activ (prioritate 110), R2 e în așteptare |
| OSPF, aria 0 | Routerele își anunță singure rețelele pe legătura dintre ele (10.0.0.0/30) |
| EtherChannel LACP | Legăturile dintre SW1 și SW2 (Fa0/23–24) lucrează ca una singură, Po1 |
| NAT static și PAT | Proxy-urile au adrese publice fixe. VLAN 20 și VLAN 40 ies sub adresa routerului. VLAN 30 nu are traducere |
| DNS public și DNS intern | `www.gsdmedia.ro` duce la CDN. Numele interne (`api.gsd.local`, `db.gsd.local`, `vault.gsd.local`) nu se văd din afară |
| Bastion și SSH v2 | Administrarea serverelor trece printr-un singur server, doar prin SSH. Routerele și switchurile acceptă SSH doar din VLAN 40 |
| VLAN nativ 99, VLAN de parcare 999 | Porturile nefolosite sunt oprite și izolate. Trunkurile duc doar VLAN-urile 10, 20, 30 și 40 |

## Reguli de acces

Listele stau pe R1 și pe R2, identice. Ping-ul între zone e blocat intenționat.

| Listă | Unde | Ce lasă să treacă |
| --- | --- | --- |
| `WAN-IN` | G0/0, intrare | CDN-ul (192.0.2.10) spre cele două proxy-uri pe 443 și răspunsurile la conexiunile HTTPS pornite dinăuntru |
| `VLAN10-IN` | G0/1.10, intrare | Proxy-urile spre API (10.10.20.10) pe 443 și spre DNS-ul intern. Nimic spre VLAN 30 |
| `VLAN20-IN` | G0/1.20, intrare | API-ul și workerii spre baza de date (5432, 443) și spre seif (8200, 443). Bastionul spre SSH pe servere. Internetul doar pe 443 |
| `VLAN30-IN` | G0/1.30, intrare | Doar răspunsuri către VLAN 20 |
| `VLAN30-OUT` | G0/1.30, ieșire | Doar VLAN 20, pe porturile de mai sus, și bastionul pe 22 |
| `VLAN40-IN` | G0/1.40, intrare | SSH spre bastion și spre routere, DNS-ul intern, internetul doar pe 443 |

## Adrese

| Echipament | Adresă | Rol |
| --- | --- | --- |
| R1 | G0/0 198.51.100.2/30, G0/2 10.0.0.1/30, G0/1.N 10.10.N.2 | Router activ, NAT, ACL-uri |
| R2 | G0/0 198.51.100.6/30, G0/2 10.0.0.2/30, G0/1.N 10.10.N.3 | Router în așteptare, aceleași reguli |
| Gateway comun (HSRP) | 10.10.N.1 | Adresa pe care o folosesc serverele |
| ISP | 198.51.100.1, 198.51.100.5, 192.0.2.1 | Simulează furnizorul de internet |
| PROXY 1, PROXY 2 | 10.10.10.10, 10.10.10.11 | Publice ca 203.0.113.10 și 203.0.113.11 |
| API 1, WORKER 1 | 10.10.20.10, 10.10.20.11 | Aplicația și randarea |
| BASTION, DNS INT | 10.10.20.22, 10.10.20.53 | Server de salt, DNS intern |
| DB-SUPABASE, VAULT API | 10.10.30.10, 10.10.30.20 | Baza de date, seiful de secrete |
| ADMIN | 10.10.40.10 | Laptopul echipei |
| CLIENT, CDN WAF, API-EXT, DNS public | 192.0.2.100, .10, .20, .53 | Lumea din afară, simulată |

## Teste

Rulate pe 13 decembrie 2026 din Web Browser, pe fiecare stație din simulator. Toate zece au ieșit cum era de așteptat.

| De la | Către | Așteptat | Rezultat |
| --- | --- | --- | --- |
| CDN WAF | `https://203.0.113.10` (PROXY 1) | Permis | Merge |
| CDN WAF | `https://203.0.113.11` (PROXY 2) | Permis | Merge |
| CLIENT | `https://203.0.113.10`, ocolind CDN-ul | Blocat | Blocat |
| CLIENT | `http://www.gsdmedia.ro` | Permis, ajunge la CDN | Merge |
| PROXY 1 | `https://10.10.20.10` (API) | Permis | Merge |
| PROXY 1 | `https://10.10.30.10` (baza de date) | Blocat | Blocat |
| API 1 | `https://10.10.30.10` (baza de date) | Permis | Merge |
| API 1 | `https://api.anthropic.com` (furnizor extern simulat) | Permis | Merge |
| DB-SUPABASE | `https://192.0.2.20` (internet) | Blocat | Blocat |
| ADMIN | `https://10.10.30.10` (baza de date) | Blocat | Blocat |

Tot atunci, pe R1: HSRP activ pe toate cele patru VLAN-uri cu R2 în așteptare, vecinătatea OSPF cu R2 în starea FULL și traducerile NAT pentru proxy-uri și pentru ieșirea API-ului.

## Pe echipamente și în cloud

Configurațiile sunt comenzi Cisco IOS, scrise pentru routere 2911 și switchuri 2960. Nu au fost încă puse pe echipamente reale. Aceleași zone și reguli se transpun în cloud.

| În schemă | Pe echipamente fizice | În cloud |
| --- | --- | --- |
| Patru VLAN-uri | Aceleași VLAN-uri pe switchuri | Patru subrețele într-o rețea virtuală privată |
| ACL-uri pe router | Aceleași ACL-uri sau un firewall | Grupuri de securitate și ACL-uri de rețea |
| Două routere cu HSRP, două switchuri cu EtherChannel | Echipamente dublate | Zone de disponibilitate și gateway gestionat |
| NAT static pentru proxy, PAT pentru ieșire | La fel | Load balancer public și NAT gateway |
| CDN cu WAF | Serviciu CDN în fața rețelei | Vercel pentru site, CDN cu WAF în fața API-ului |
| Bastion și SSH | La fel, cu chei SSH și VPN | Bastion gestionat sau VPN |
| DNS intern, seif de secrete | Servere proprii | DNS privat și serviciu de secrete |

## Netestat și limite

- Preluarea de către R2 când cade R1 și ruperea unei legături din EtherChannel.
- SSH de la ADMIN prin bastion și spre routere. Simulatorul nu are autentificare cu cheie: pe echipamente reale se folosesc chei SSH și VPN.
- Porturile 5432 și 8200: serverele din simulator răspund doar pe HTTP și HTTPS.
- Ieșirea prin R2 (NAT și ACL) cu R1 oprit.
- Văzut o dată: portul G0/1 de pe SW1 a rămas în învățare spanning tree doar pe VLAN 20. `shutdown` și `no shutdown` pe port l-au deblocat.

## Cum a fost făcută

Zonele și cerințele de izolare au fost stabilite de Răzvan. Scripturile de configurare, cablarea în simulator și testele au fost făcute cu asistența unui model AI (Claude).
