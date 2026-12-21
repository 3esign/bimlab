# BIMLab (v2 — 3D Teren, Temelji i Izgledi)

Čist, jednostavan 3D web BIM alat koji kreće prirodnim redosledom gradnje od tla naviše:
1. **3D prozor (WebGL2 / lokalni `three.js`)** — svetao 3D prostor sa izohipsama, senkama, OSNAP hvatanjem i direktnim 3D crtanjem pod mišem.
2. **Teren i iskop** — crtanje parcele sa nagibom, dodavanje visinskih tačaka, uvoz `CSV/XYZ`, preuzimanje stvarnog DEM terena po koordinatama (`AWS Terrarium` + `Open-Meteo Copernicus DEM` fallback) i usecanje iskopa sa obračunom kubature (`m³`).
3. **Temelji i osnovna konstrukcija** — temeljna traka, temeljna ploča, temelj samac, plus osnovni **Zid** i **Stub** koji automatski sedaju na nacrtane temelje.
4. **Desni panel sa izgledima** — 4 živa fasadna izgleda (`Jug`, `Sever`, `Istok`, `Zapad`) + pokretni `Presek A-A` sa terenom, šrafurom zemlje, temeljima, zidovima, stubovima i visinskim kotama (`±0.00`).

## Pokretanje

```powershell
npm run serve
```
Otvara lokalni server za:
- Novi BIMLab v2: `http://127.0.0.1:4173/studio/index.html`
- Stara referenca v1 (`F00–F18`): `http://127.0.0.1:4173/referenca-v1/studio/index.html`

## Testovi

```powershell
npm test
```

## Stara verzija (`v1`) kao živa referenca
Celokupan raniji rad (`F00–F18`, 179 testova) sačuvan je netaknut u folderu `referenca-v1/` i na git grani `v1-f18-referenca`.
