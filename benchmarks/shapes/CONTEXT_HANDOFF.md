# Kontekst pracy: M3 Expressive Shapes (#4984) — benchmark + native shape-view

> Podsumowanie do wznowienia pracy w nowym wątku. Data: 2026-08-07.
> Autor kontekstu: Szymon Zalarski (Callstack), nowy w zespole react-native-paper.

## Cel główny

Szymon jest przypisany do **#4985 (LoadingIndicator)**, ale ten komponent zależy od
**#4984 (M3 Expressive Shapes** — ~35 kształtów Material 3 z morphingiem między nimi).
Zanim ruszy z właściwą implementacją w `react-native-paper`, zespół (Marcin Omelan,
Satyajit) zbudował **osobne repo-benchmark** (`rn-paper-shapes-bench`, fork
`rozPierog/react-native-paper@rozpierog/shapes-bench`), żeby empirycznie porównać
podejścia do renderowania kształtów, zanim ktokolwiek napisze docelowy kod w monorepo.

Cała praca w tej i poprzednich sesjach dotyczyła **wyłącznie tego benchmarku**
(`/Users/szymon/Desktop/projects/rn-paper-shapes-bench/benchmarks/shapes`), NIE
właściwego repo `react-native-paper`. Docelowy plan portu do monorepo istnieje
(`~/.claude/plans/powiedz-mi-co-mam-sprightly-river.md`, Fazy 0–4) i jest zatwierdzony,
ale prace nad Fazą 3/4 (port pakietu, przykład w `example/`, dokumentacja) **jeszcze się
nie zaczęły** — cała aktywność do tej pory to Faza 2a (rozbudowa benchmarku) i naprawa
błędu w morphingu, który Faza 2a odsłoniła.

## Architektura i technologia

**6 podejść renderingowych** porównywanych w benchmarku:
| Approach | Gdzie liczy się geometria | Gdzie liczy się interpolacja |
|---|---|---|
| `skia` / `skia-single` | JS (`geometry.ts`) | JS, `SkPath.interpolate` |
| `svg` / `svg-single` | JS (`geometry.ts`) | JS, ręczny lerp tablicy liczb → `d` string |
| `custom` (v1) | JS (`geometry.ts`, te same funkcje co Skia/SVG) | natywnie (Kotlin/ObjC++), ale dane wejściowe (`fromPathData`/`toPathData`) budowane w JS |
| `custom-v2` | natywnie, C++ (`ShapeGeometry.cpp`) | natywnie, C++ (`lerpInto`) lub `CABasicAnimation`/`ValueAnimator` gdy `morphDurationMs` |

`custom-v2` to zwycięzca benchmarku Marcina (56–60fps przy `count=100`, gdzie Skia/SVG
per-instancja spadają do 5–21fps) i rekomendowane podejście do wysyłki w #4984
(`custom-v2`'s ~3× narzut na mount pozostaje niewyjaśniony i celowo odłożony jako
follow-up, poza scope tego PR-a).

**Kluczowe pliki:**
- `src/shared/geometry.ts` — generator syntetycznych kształtów (`SHAPE_SCENARIOS.simple`/`.complex`,
  **celowo nie port realnego katalogu MD3** — otwarta kwestia licencyjna Apache-2.0/AndroidX),
  `roundedPolygonCubics`, `resampleCubicsForMorph`, **nowe:** `alignCubicsForMorph`.
- `src/shared/realShapes.ts` — `REAL_SHAPES` (34 kształty: 3 ręcznie przeportowane z AndroidX
  dokładnie — `circle`/`flower`/`sunny` — + 31 z eksportu Figma przez `svgToShape/`),
  `REAL_SHAPES_ORDER` (stabilna kolejność, świadomie >32 żeby wymusić eviction w cache'u).
- `svgToShape/svg-to-shape.js` — Node script: SVG `d` → N punktów próbkowanych po długości
  łuku → znormalizowane do `[0,1]×[0,1]` → płaski `{vertices:number[], cornerRadii:number[]}`.
  **Nie normalizuje punktu startowego ani kierunku nawijania** (patrz sekcja błędów niżej).
- `packages/react-native-paper-shape-view/` — właściwy natywny pakiet pod testem:
  `common/cpp/ShapeGeometry.{h,cpp}` (współdzielony rdzeń geometrii, port `geometry.ts`),
  `android/` (Kotlin + JNI), `ios/` (Obj-C++ Fabric component), `src/ShapeView.tsx` (JS wrapper).
  Golden test parytetu C++/JS: `common/cpp/__tests__/golden_test.cpp` +
  `run_golden_test.sh` (kompiluje samodzielnie, bez cmake/RN headers).
- `src/App.tsx` — ekran benchmarku: pickery `Approach`/`Scenario`/`Count`/`Mode`, przycisk
  "Run mount benchmark"/"Record frames", pętla `runFullSuite`, oraz menu do ekranów demo.
- `src/variants/{skia,svg,custom}/ShapeScreen*.tsx` — 6 wariantów + `ShapeScreenCustom.web.tsx`
  (fallback web dla `custom`, Canvas 2D API).
- `src/variants/custom/{FabFlowerDemo,LoadingIndicatorDemo,ResponsiveShapeDemo,FlexShapeDemo,
  FabRotatingShapeDemo,ShapePickerDemo}.tsx` (+ ich odpowiedniki `*V1.tsx` poza `ShapePickerDemo`) —
  ekrany demo poza mierzoną siatką, każdy pokazuje jeden konkretny przypadek użycia API.

**Trzeci, ortogonalny scenariusz `catalog`** (dodany w Fazie 2a): zamiast powtarzać
1–2 syntetyczne kształty `count` razy, każda komórka siatki dostaje inny z 34 realnych
kształtów (`REAL_SHAPES_ORDER[i % 34]`). **Mount-only z założenia** — Mode/Record frames
są wyłączone w UI dla tego scenariusza, bo morph zawsze i tak morphuje `simple`↔`complex`
niezależnie od wybranego scenariusza (to świadoma decyzja architektoniczna, nie bug —
patrz sekcja błędów).

## Stan obecny

### Zrobione i (na ile dało się to zweryfikować bez kompilacji) poprawne:
1. **Faza 2a — katalog 34 kształtów wpięty w benchmark**: `REAL_SHAPES`/`REAL_SHAPES_ORDER`,
   `ShapeScenarioName` rozszerzony o `'catalog'`, wszystkie 6 wariantów + `App.tsx` +
   `report.ts` + `README.md` zaktualizowane. `ShapeScreenCustom.web.tsx` był pominięty w tej
   turze i **naprawiony dopiero teraz** (patrz błędy niżej).
2. **`LoadingIndicatorDemo`/`LoadingIndicatorDemoV1`**: były zahardkodowane na 3 kształty
   (`circle`/`flower`/`sunny`) mimo że mechanizm pętli już generycznie wspierał dowolną
   liczbę — naprawione na `REAL_SHAPES_ORDER.map(...)`, teraz cyklują przez wszystkie 34.
3. **Bug „page flip" / 2.5D w morphingu — zdiagnozowany i naprawiony**: patrz szczegóły
   w sekcji błędów. Nowe funkcje `alignForMorph` (C++, `ShapeGeometry.cpp` + JNI + Kotlin +
   ObjC++) i `alignCubicsForMorph` (`geometry.ts`), wpięte we wszystkie miejsca lerpu:
   `ShapeView.tsx` (v2, przez natywny commit path), `ShapeViewV1.tsx`, oraz
   `ShapeScreenSkia(Single)/Svg(Single)/Custom(.tsx/.web.tsx)`.
4. **Nowe demo `ShapePickerDemo.tsx`**: kształt 150×150 na górze (domyślnie pierwszy z
   `REAL_SHAPES_ORDER`), siatka wszystkich 34 kształtów poniżej, tap → morph z obecnego do
   wybranego (custom-v2). Wpięte do menu w `App.tsx` jako „Shape picker demo". Zbudowane
   właśnie po to, żeby ręcznie przetestować fix z punktu 3 na dowolnych parach kształtów.
5. Golden-test C++ (`golden_test.cpp`) rozszerzony o `checkAlignForMorph()` — 3 przypadki
   (czyste przesunięcie cykliczne, czyste odwrócenie nawijania, no-op) sprawdzone **ręcznie
   na papierze** (patrz blokada niżej), logika się zgadza.

### Zablokowane / wymaga działania:
- **Bash classifier niedostępny przez całą sesję** — nie dało się odpalić ani
  `yarn tsc --noEmit`, ani `bash packages/react-native-paper-shape-view/common/cpp/__tests__/run_golden_test.sh`,
  ani `clang++`. Wszystkie zmiany zweryfikowane wyłącznie przez ręczne czytanie kodu i
  ręczne prześledzenie logiki na papierze — **żadna zmiana z tej i poprzedniej tury nie
  została faktycznie skompilowana ani uruchomiona**. To pierwsza rzecz do zrobienia w nowym
  wątku/sesji: `yarn tsc --noEmit` w `benchmarks/shapes` + `run_golden_test.sh`.
- Nie uruchomiono jeszcze samego benchmarku na urządzeniu z nowym scenariuszem `catalog`
  ani z fixem morphingu — zero realnych liczb/wizualnej weryfikacji na symulatorze/urządzeniu.
- Faza 3 (port `react-native-paper-shape-view` do monorepo `react-native-paper`, konwencje
  tokenów, prawdziwy katalog ~35 kształtów MD3 z realnej geometrii spec) — **nieruszona**.
- Faza 4 (przykład w `example/` + dokumentacja) — **nieruszona**, i tak wyklucza #4985.
- **Sign-off architektury** z Satyajitem/maintainerami (custom Fabric zamiast "Skia na
  native, CSS clip-path na web" z oryginalnego opisu #4984) — nieruszone, priorytet #1
  przed jakimkolwiek większym PR-em wg planu.
- **Licencja/pochodzenie 31 kształtów z Figmy** — niezweryfikowana. Zanim liczby z
  `catalog` trafią do #4984 albo PR-a, potwierdź z osobą, która dostarczyła pliki Figma.
- iOS mierzony tylko na symulatorze — brak przebiegu na realnym urządzeniu.

## Wnioski i unikanie błędów (czego NIE robić ponownie)

- **`'complex'` ≠ katalog.** `'complex'` to jeden z dwóch *syntetycznych* scenariuszy
  (stała para `simple`↔`complex`, celowo używana do porównywalnego pomiaru FPS między
  wszystkimi 6 podejściami — zmiana tego złamałaby porównywalność z historycznymi
  wynikami). `'catalog'` to osobny, ortogonalny scenariusz do testowania cache'u na 34
  realnych kształtach, celowo **mount-only** (bez morphu) w UI. Nie zakładaj, że są
  tożsame — to była realna pomyłka użytkownika w tej sesji, wyjaśniona przez
  `AskUserQuestion` zamiast zgadywania.
- **Korespondencja punktów przy morphingu między niezależnie autorowanymi kształtami
  musi być wyrównana przed lerpem.** `resampleForMorph`/`resampleCubicsForMorph` resampluje
  `from` i `to` **niezależnie**, każdy zaczynając od własnego wierzchołka 0 — a wierzchołek 0
  i kierunek nawijania kształtów z Figmy są przypadkowe (zależą od tego, gdzie zaczynał się
  `d` w SVG). Zwykły lerp punkt-po-punkcie bez wyrównania koresponduje punkty po
  przeciwnych stronach kształtu, co wygląda jak przewracanie się strony (2.5D) zamiast
  płaskiego morphu 2D. Naprawione przez `alignForMorph`/`alignCubicsForMorph` — szuka
  przesunięcia cyklicznego i/lub odwrócenia nawijania minimalizującego sumaryczną odległość
  punkt-do-punktu. **Ten problem nie ujawnia się w głównej siatce benchmarku** (syntetyczne
  `simple`/`complex` mają tę samą formułę kąta startowego i ten sam kierunek z konstrukcji),
  tylko tam, gdzie morphuje się między dwoma niezależnymi kształtami z katalogu
  (`LoadingIndicatorDemo`, teraz też `ShapePickerDemo`) — **każdy przyszły kod morphujący
  dowolne dwa kształty z `REAL_SHAPES` musi przechodzić przez tę funkcję**, nie tylko przez
  `resampleCubicsForMorph`/`resampleForMorph`.
- **Nie zapominaj o wszystkich call site'ów przy rozszerzaniu wspólnej logiki.**
  `ShapeScreenCustom.web.tsx` (fallback webowy dla `custom`) został pominięty przy
  wpinaniu scenariusza `catalog` w poprzedniej turze — indeksował `SHAPE_SCENARIOS[scenario]`
  gdzie `scenario` mogło być `'catalog'`, co jest błędem typów (i realnym crashem w
  runtime). Naprawione teraz przy okazji fixu morphingu. **Zawsze grepuj wszystkie call
  site'y funkcji współdzielonej (`resampleCubicsForMorph`, `SHAPE_SCENARIOS`, etc.) przed
  uznaniem zmiany za kompletną** — 6 „głównych" wariantów to nie zawsze cała lista (web
  fallback to 7. plik, łatwo przeoczyć).
- **Self-caught bug**: w `ShapeScreenSkiaSingle.tsx` scalona zmienna `path` (używana i dla
  static, i dla morph) omal nie zaczęła podstawiać `catalogPaths[i]` też w trybie morph —
  złapane i naprawione przed zgłoszeniem przez użytkownika, warunkiem
  `mode === 'static' && catalogPaths`.
- **Bash classifier bywa niedostępny na dłuższy czas w tej sesji** (nie tylko chwilowo) —
  nie blokuj całej pracy czekając na niego; rób co się da bez niego (czytanie/edycja
  kodu, ręczna weryfikacja logiki), ale **zawsze jawnie zgłoś użytkownikowi**, że dana
  zmiana nie została skompilowana/uruchomiona, zamiast domniemywać sukces.
- **Nie zgaduj intencji przy niejasnych żądaniach dotyczących zakresu** (np. „czy fix ma
  dotyczyć tylko katalogu, czy też simple/complex") — użyj `AskUserQuestion`, kiedy decyzja
  wpływa na porównywalność historycznych wyników benchmarku.

## Ocena benchmarku — co już jest dobre, co poprawić

**Już pokryte / mocne strony:**
- Golden-test parytetu C++ ↔ JS (`run_golden_test.sh` + `golden.json`) łapie dryf między
  natywnym portem a oryginałem w `geometry.ts` — rozszerzony teraz o `alignForMorph`.
- Scenariusz `catalog` (34 realne kształty MD3-złożoności) w mierzonej siatce (mount +
  memory) na wszystkich 6 podejściach, celowo >32 żeby wymusić eviction w
  `LruCache`/`NSCache`, czego 2 syntetyczne scenariusze nigdy by nie wywołały.
- Świeżo naprawiony błąd korespondencji punktów w morphingu — bez tego jakakolwiek
  jakościowa ocena "czy custom-v2 wygląda płynnie" na realnych kształtach byłaby
  nierzetelna (część przejść wyglądałaby na zepsutą niezależnie od FPS).

**Do poprawy (zidentyfikowane wcześniej, wciąż aktualne):**
- **Asymetria cache warm/cold**: `custom`/`custom-v2` mają trwały `LruCache`/`NSCache`
  między remountami, `Skia`/`SVG` przebudowują geometrię przy każdym remouncie
  (`useMemo` per-instancja) — to strukturalna przewaga native'a w pomiarach pamięci/mount
  przy powtórnych przebiegach, nie tylko różnica w samym rendering stacku.
- **Pomiar pamięci tylko przez Hermes JS heap** (`js_heapSize`) nie widzi natywnych
  alokacji (`SkPath`, `android.graphics.Path`, `CGPath`) — zaniża realne zużycie pamięci
  podejść, które trzymają duże natywne struktury.
- **iOS tylko na symulatorze** — brak przebiegu na realnym urządzeniu.
- **Jedna próbka na komórkę** — brak powtórzeń/wariancji w pomiarach.
- **Stała, nielosowa kolejność testowania podejść** — ryzyko throttlingu termicznego jako
  czynnika zakłócającego (późniejsze podejścia w kolejności mogą wypadać gorzej nie z
  własnej winy).
- **Niepotwierdzony fix crasha SVG na Androidzie** — wymieniony jako naprawiony, ale bez
  weryfikacji że rzeczywiście się nie odtwarza.
- **`custom-v2`'s ~3× narzut na mount** pozostaje niewyjaśniony — świadomie odłożone jako
  follow-up, nie blokuje merge'a v1.
- **Licencja 31 kształtów z Figmy** — nie do rozwiązania kodem, wymaga potwierdzenia od
  osoby, która je dostarczyła, zanim liczby trafią do #4984/PR-a.

## Rekomendowana kolejność następnych kroków

1. Odpal `yarn tsc --noEmit` i `run_golden_test.sh` — zamknij lukę weryfikacyjną z tej sesji.
2. Odpal appkę (dev wystarczy na start) i sprawdź wizualnie `ShapePickerDemo` oraz
   `LoadingIndicatorDemo` — czy fix morphingu faktycznie usunął efekt „przewracania strony".
3. Zbierz realne liczby na `catalog` (count=100, custom v1 i v2) i porównaj z `simple`/`complex`.
4. Zdobądź sign-off architektury (custom Fabric vs. oryginalny opis #4984) — priorytet przed
   jakimkolwiek portem do monorepo.
5. Potwierdź licencję kształtów z Figmy przed cytowaniem wyników publicznie.
6. Dopiero potem: Faza 3 (port pakietu do `react-native-paper`) i Faza 4 (przykład + docs).
