# Формат .gmap (v1)

Документ описывает фактический бинарный формат `.gmap`, который используется для сохранения и загрузки карт в проекте. Описание соответствует текущей реализации `encodeGmap`/`decodeGmap`.

**Кратко**
1. Данные хранятся бинарно, little-endian.
2. Файл состоит из заголовка, таблицы чанков, данных чанков и финального CRC32.
3. В файле сохраняются `terrain`, `hydro`, `overlay`, а также seed/параметры генерации; поле высот (`height`) не хранится и пересчитывается при загрузке.

**Схема файла**
1. Header (переменной длины).
2. Chunk table (фиксированные записи по 16 байт).
3. Chunk data (последовательность сжатых чанков).
4. File CRC32 (4 байта, little-endian).

## 1. Header

Поля заголовка идут строго в следующем порядке:
1. `magic` — 4 байта ASCII, значение `GMAP`.
2. `file_version` — `uint16`, текущее значение `1`.
3. `generator_version` — `uint16`, текущее значение `1` (пока не используется при чтении).
4. `endianness` — `uint8`, значение `1` (little-endian, пока не используется при чтении).
5. `created_at` — `uint64`, Unix timestamp в миллисекундах.
6. `map_size` — `uint32`, размер карты N (карта N×N).
7. `chunk_size` — `uint16`, размер чанка.
8. `world_type` — `uint8`, код типа мира.
9. `seed_len` — `uint16`, длина seed.
10. `seed_utf8` — `seed_len` байт, UTF-8.
11. `params[13]` — 13 значений `float32`, порядок фиксирован.
12. `chunk_count_x` — `uint16`, число чанков по X.
13. `chunk_count_y` — `uint16`, число чанков по Y.

### 1.1. `world_type` (uint8)
1. `0` — `archipelago`
2. `1` — `balanced`
3. `2` — `continental`

Если значение нераспознано, загрузчик использует `balanced`.

### 1.2. Порядок `params[13]` (float32)
1. `waterPct`
2. `forestPct`
3. `mountainPct`
4. `riverDensityPer1mTiles`
5. `villageDensityPer1mTiles`
6. `townDensityPer1mTiles`
7. `cityDensityPer1mTiles`
8. `ruinsDensityPer1mTiles`
9. `temperatureBias`
10. `humidityPct`
11. `roadLinksPerSettlement`
12. `settlementsMinDistance`
13. `ruinsMinDistanceToSettlement`

## 2. Chunk table

Размер таблицы: `chunk_count_x * chunk_count_y * 16` байт. Записи идут в порядке row-major по чанкам: сначала `cy = 0..Y-1`, внутри — `cx = 0..X-1`. Индекс чанка: `index = cy * chunk_count_x + cx`.

Каждая запись (16 байт):
1. `offset` — `uint32`, смещение относительно начала области `chunk_data`.
2. `compressed_size` — `uint32`, размер сжатого чанка.
3. `uncompressed_size` — `uint32`, размер сырого чанка.
4. `crc32` — `uint32`, CRC32 от сырого чанка (до сжатия).

## 3. Chunk data

`chunk_data` — конкатенация сжатых чанков в том же порядке, что и таблица. Сжатие — gzip при наличии `CompressionStream`. Если gzip недоступен, чанк записывается без сжатия, и `compressed_size == uncompressed_size`.

### 3.1. Сырые данные чанка

Сырые данные одного чанка — это `chunk_size * chunk_size * 3` байта:
1. `terrain_id` — 1 байт.
2. `hydro_id` — 1 байт.
3. `overlay_mask` — 1 байт.

Порядок тайлов внутри чанка: row-major по `y`, затем `x`. Индекс байта: `(localY * chunk_size + localX) * 3`.

Для чанков на краях карты, когда `map_size` не кратен `chunk_size`, сырые данные всё равно имеют полный размер `chunk_size * chunk_size * 3`. Ячейки вне карты остаются нулевыми и при загрузке игнорируются.

### 3.2. Значения `terrain_id`

| id | terrain |
|---:|---|
| 0 | deep_ocean |
| 1 | shallow_water |
| 2 | coast |
| 3 | plains |
| 4 | forest |
| 5 | swamp |
| 6 | hills |
| 7 | mountains |
| 8 | desert |
| 9 | tundra |
| 10 | snowfield |

### 3.3. Значения `hydro_id`

| id | hydro |
|---:|---|
| 0 | none |
| 1 | river |
| 2 | lake |

### 3.4. `overlay_mask` (битовая маска)

| bit | value | overlay |
|---:|---:|---|
| 0 | 1 | road |
| 1 | 2 | bridge |
| 2 | 4 | village |
| 3 | 8 | town |
| 4 | 16 | city |
| 5 | 32 | ruins |

Можно комбинировать несколько флагов в одном байте.

## 4. CRC32

1. Для каждого чанка хранится CRC32 сырого (несжатого) массива байт.
2. В конце файла записывается `file_crc32` (`uint32`, little-endian), рассчитанный по всем байтам файла до этого поля: `header + chunk_table + chunk_data`.

При загрузке сначала проверяется `file_crc32`, затем CRC32 каждого чанка.

## 5. Что не хранится в файле

1. `height` не сохраняется. При загрузке он пересчитывается из `seed`, `world_type` и `params`.
2. `moisture` и `temperature` также не хранятся.

Это значит, что `.gmap` содержит:
1. Метаданные и параметры генерации.
2. Итоговые слои `terrain`, `hydro`, `overlay`.
3. Контрольные суммы для валидации.
