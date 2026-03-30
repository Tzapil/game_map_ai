# Алгоритм генерации карты (v1)

Документ описывает фактический алгоритм генерации карты, реализованный в проекте. Он разбит по шагам так, чтобы алгоритм можно было повторить или модифицировать.

**Кратко**
1. Нормализация параметров и инициализация детерминированных RNG/шумов.
2. Генерация высот с маской суши (land mask).
3. Вода и побережья.
4. Горы и холмы по процентилям высот.
5. Климатические биомы + лес по влажности.
6. Гидрология (реки и озёра).
7. Поселения.
8. Руины.
9. Дороги (A*).

## 1. Входные параметры и нормализация

Вход — `GenerationParams`. Перед генерацией:
1. `mapSize` приводится к целому и клэмпится в диапазон `128..10000`.
2. Все числовые параметры клэмпятся по своим диапазонам.
3. Если `seed` пустой, генерируется случайный.
4. Параметры `worldType` и остальные значения не изменяются, если пришли корректно.

Примечание: пресеты `worldType` существуют, но применяются отдельно (в генераторе не вызываются автоматически).

## 2. Детерминизм и RNG

Генерация детерминирована по `seed`:
1. `xmur3(seed)` → 32-битный хеш.
2. `sfc32` → поток случайных чисел `0..1`.
3. Для разных подсистем создаются разные RNG с солью: `land`, `rivers`, `settlements`, `ruins`, `roads`, `lakes`.
4. OpenSimplex2S шумы также детерминированы по seed (через RNG для перестановок).

## 3. Подготовка данных

Создаются массивы размером `N*N`:
1. `height: Float32Array`
2. `terrain: Uint8Array`
3. `hydro: Uint8Array`
4. `overlay: Uint8Array`

Инициализируются шумы:
1. `heightNoise` — `OpenSimplex2S(seed + ":height")`
2. `moistureNoise` — `OpenSimplex2S(seed + ":moisture")`
3. `tempNoise` — `OpenSimplex2S(seed + ":temperature")`

## 4. Высоты и land mask

### 4.1. Land blobs

Генерируется набор “блобов” суши, зависящих от `worldType`:
1. `archipelago`: `count=25..45`, `radius=0.04N..0.10N`
2. `balanced`: `count=6..12`, `radius=0.10N..0.20N`
3. `continental`: большие `1..3` с `0.35N..0.55N` + малые `3..6` с `0.08N..0.15N`

### 4.2. Маска суши

Для каждой точки:
1. Для каждого blob вычисляется `value = max(0, 1 - (distance / radius)^2)`.
2. `land_mask = max(value)` по всем блобам.

Вес маски `maskWeight`:
1. `archipelago = 0.25`
2. `balanced = 0.35`
3. `continental = 0.55`

### 4.3. Итоговые высоты

Для каждого тайла:
1. `raw = noise01(octaveNoise2D(heightNoise, x, y, heightOptions))`
2. `height = clamp01(raw * (1 - maskWeight) + land_mask * maskWeight)`

`heightOptions`:
1. `octaves = 5`
2. `lacunarity = 2.0`
3. `persistence = 0.5`
4. `baseScale` по типу мира:
   - `archipelago = N / 8`
   - `balanced = N / 4`
   - `continental = N / 2`

## 5. Вода и побережья

1. `seaLevel = percentile(height, waterPct)`.
2. Классификация:
   - `deep_ocean`: `h < seaLevel - 0.14`
   - `shallow_water`: `seaLevel - 0.14 <= h < seaLevel`
   - иначе `plains`
3. `coast` определяется на суше, если `h < seaLevel + 0.08` и среди 8 соседей есть `deep_ocean` или `shallow_water`.

## 6. Горы и холмы

1. Берутся высоты только суши (исключая `deep_ocean`, `shallow_water`).
2. `mountainThreshold = percentile(landHeights, 100 - mountainPct)`.
3. `hillsPct = clamp(mountainPct * 1.5, 5, 35)`.
4. `hillThreshold = percentile(landHeights, 100 - mountainPct - hillsPct)`.
5. Для тайлов `plains`:
   - `h >= mountainThreshold` → `mountains`
   - `h >= hillThreshold` → `hills`

## 7. Климатические биомы и лес

Для тайлов `plains`:
1. Температура:
   - `temperature = noise01(octaveNoise2D(tempNoise, x, y, tempOptions))`
   - `temperature = clamp01(temperature + (temperatureBias / 100) * 0.25)`
2. Влажность:
   - `moisture = noise01(octaveNoise2D(moistureNoise, x, y, moistureOptions))`
   - `moisture = clamp01(moisture * (humidityPct / 50))`

`tempOptions`:
1. `octaves = 3`
2. `lacunarity = 2.0`
3. `persistence = 0.5`
4. `baseScale = N / 3`

`moistureOptions`:
1. `octaves = 4`
2. `lacunarity = 2.0`
3. `persistence = 0.5`
4. `baseScale = N / 6`

Классификация:
1. `temperature < 0.18` → `snowfield`
2. `temperature < 0.30` → `tundra`
3. `moisture >= 0.78` и `0.30 <= temperature <= 0.75` → `swamp`
4. `temperature >= 0.70` и `moisture < 0.28` → `desert`

Лес:
1. Берутся все оставшиеся `plains`.
2. Для них снова считается `moisture`.
3. `forestThreshold = percentile(moistureValues, 100 - forestPct)`.
4. Если `moisture >= forestThreshold`, тайл становится `forest`.

## 8. Гидрология (реки и озёра)

### 8.1. Количество рек

```
riverCount = floor(riverDensityPer1mTiles * N * N / 50_000)
```

### 8.2. Источники рек

1. Кандидаты — все тайлы `hills` и `mountains`.
2. Кандидаты перемешиваются RNG.
3. Берутся первые `min(riverCount, candidates.length)`.

### 8.3. Трассировка реки

Для каждого источника:
1. Двигаемся по шагам (макс. `N*N`).
2. Смотрим 8 соседей и выбираем минимальную высоту, при равенстве — меньший индекс.
3. Если нет соседа ниже — ставим `lake` и завершаем.
4. Если сосед — вода или уже река — текущий тайл → `river`, завершить.
5. Иначе текущий тайл → `river` и продолжаем со следующим.

### 8.4. Низменные озёра

1. `lowlandCount = floor(N * N / 1_000_000)`.
2. Кандидаты:
   - нет реки/озера
   - не море
   - `seaLevel <= h <= seaLevel + 0.06`
   - нет соседей моря в 8-направлении
3. Кандидаты перемешиваются RNG.
4. Первые `lowlandCount` становятся `lake`.

## 9. Поселения

### 9.1. Количество поселений

Для каждого типа (`city`, `town`, `village`):
```
count = floor(densityPer1mTiles * N * N / 50_000)
```

### 9.2. Кандидаты

1. `hydro == none`
2. `terrain` не `deep_ocean`, не `shallow_water`, не `mountains`

### 9.3. Размещение

1. Кандидаты перемешиваются RNG.
2. Размещение идёт в порядке: `city` → `town` → `village`.
3. Используется spatial grid с `cellSize = max(1, settlementsMinDistance)`.
4. Тайл подходит, если до любых существующих поселений расстояние ≥ `settlementsMinDistance`.
5. При размещении выставляется бит `overlay`.

## 10. Руины

1. `ruinsCount = floor(ruinsDensityPer1mTiles * N * N / 50_000)`.
2. Кандидаты:
   - `hydro == none`
   - `overlay == 0`
   - `terrain` не море и не `mountains`
3. Кандидаты перемешиваются RNG.
4. Применяется дистанция до поселений `ruinsMinDistanceToSettlement` через spatial grid.
5. Если подходит — ставится `overlay.ruins`.

## 11. Дороги

### 11.1. Связи

1. Для каждого поселения выбираются `roadLinksPerSettlement` ближайших соседей по евклидовой дистанции.
2. Ребра симметричны, дубли удаляются.
3. Список ребер перемешивается RNG.

### 11.2. Поиск пути

Используется A* по 8-направлению с `octile` эвристикой.

Стоимость тайла:
1. `mountains`, `deep_ocean`, `lake`, `ruins` → `INF`
2. `shallow_water` → `6.0`
3. `river` → `4.5`
4. Остальные — по таблице:
   - `plains` 1.0
   - `forest` 1.8
   - `desert` 1.6
   - `tundra` 1.7
   - `snowfield` 2.2
   - `swamp` 3.2
   - `hills` 2.6
   - `coast` 2.4
5. Если на тайле уже есть `road`, стоимость = `0.2`.
6. Если на тайле поселение, стоимость = `0.3`.

### 11.3. Отрисовка пути

Для каждого тайла пути:
1. Если `ruins` — пропускается.
2. Добавляется `overlay.road`.
3. Если `terrain == shallow_water` или `hydro == river`, также ставится `overlay.bridge`.

## 12. Выходные данные

Возвращается `MapData`:
1. `size`, `chunkSize`, `seed`, `worldType`, `createdAt`, `params`
2. `terrain`, `hydro`, `overlay`, `height`

## 13. Псевдокод

```text
params = normalizeParams(input)
seed = params.seed or randomSeed()
init arrays: height, terrain, hydro, overlay
init noises, rng streams

height = buildHeightField(params, landMask)
terrain/hydro/overlay = classifyWaterAndCoasts(height)
terrain = classifyMountainsAndHills(height, terrain)
terrain = classifyClimateAndForest(terrain, height)
hydro = generateRiversAndLakes(height, terrain, params)
settlements = placeSettlements(terrain, hydro, params)
placeRuins(terrain, hydro, settlements, params)
placeRoads(terrain, hydro, settlements, params)

return MapData
```

## 14. Что проще всего модифицировать

1. Параметры шумов (`octaves`, `lacunarity`, `persistence`, `baseScale`).
2. Формулы для `seaLevel`, пороги `mountain/hill`.
3. Правила климатических биомов.
4. Плотности и дистанции размещения поселений/руин.
5. Стоимости тайлов в A* для иной структуры дорог.
