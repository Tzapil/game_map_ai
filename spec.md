# MVP ТЗ — Изометрический генератор карт (God Sim Strategy)

## 1. Цель и объем
MVP делает только генерацию, просмотр, навигацию, сохранение и загрузку карты. Нет геймплея, редактора и экспорта изображений.

## 2. Платформа и стек
- Desktop Chrome.
- TypeScript + PixiJS, сборка Vite + npm.
- Полностью клиентский, без бэкенда.

## 3. Карта и рендер
- Изометрическая квадратная сетка (ромбы).
- Тайл 64x32 px.
- Координаты X,Y целые, 0,0 в левом верхнем углу.
- Размер N x N, N любое целое 128..10000.
- Мир с жесткими границами.
- Камеру можно увести в пустоту не дальше ширины и высоты экрана.

## 4. Слои тайла
- terrain: базовый биом.
- hydro: none/river/lake.
- overlay битовая маска: road, bridge, village, town, city, ruins.
- Разрешенные комбинации:
  - road может сочетаться с village/town/city и bridge.
  - Другие overlay взаимоисключающие.
  - bridge только вместе с road и только на river или shallow_water.

## 5. Список terrain
deep_ocean, shallow_water, coast, plains, forest, swamp, hills, mountains, desert, tundra, snowfield.

## 6. Параметры генерации (min / default / max)

| Параметр | min | default | max | Примечание |
|---|---:|---:|---:|---|
| seed | string | random | string | только строка |
| map_size (N) | 128 | 2048 | 10000 | целое |
| world_type | archipelago | balanced | continental | выбор типа мира |
| water_pct | 5 | 35 | 80 | % всех тайлов |
| forest_pct | 0 | 30 | 75 | % среди подходящей суши |
| mountain_pct | 0 | 18 | 55 | % суши |
| river_density_per_1m_tiles | 0 | 2 | 12 | на 1 млн тайлов |
| village_density_per_1m_tiles | 0 | 10 | 60 | на 1 млн |
| town_density_per_1m_tiles | 0 | 3 | 20 | на 1 млн |
| city_density_per_1m_tiles | 0 | 1 | 8 | на 1 млн |
| ruins_density_per_1m_tiles | 0 | 4 | 25 | на 1 млн |
| temperature_bias | -100 | 0 | 100 | смещение температуры |
| humidity_pct | 0 | 50 | 100 | влажность |
| road_links_per_settlement | 1 | 2 | 4 | ближайших связей |
| settlements_min_distance | 3 | 12 | 80 | тайлы |
| ruins_min_distance_to_settlement | 0 | 10 | 60 | тайлы |

Формула количества по плотности:
count = floor(density_per_1m_tiles * N * N / 1_000_000).

## 7. Пресеты world_type
При выборе типа мира параметры подставляются и дальше доступны для ручной правки.

| Тип мира | water_pct | mountain_pct | forest_pct |
|---|---:|---:|---:|
| archipelago | 65 | 12 | 28 |
| balanced | 35 | 18 | 30 |
| continental | 20 | 25 | 35 |

## 8. Детерминизм
- seed хешируется xmur3 в uint32, RNG sfc32.
- В генерации запрещен Math.random.
- Результат детерминирован в Chrome.
- Чанк-детерминизм: шумы зависят только от seed и координаты; генерация не зависит от порядка и параллельности.

## 9. Шумы (OpenSimplex2S)
- Нормализация: v01 = (v + 1) / 2.
- height: octaves=5, lacunarity=2.0, persistence=0.5.
  - baseScale по типу мира:
    - archipelago = N/8
    - balanced = N/4
    - continental = N/2
- moisture: octaves=4, lacunarity=2.0, persistence=0.5, baseScale=N/6.
- temperature: octaves=3, lacunarity=2.0, persistence=0.5, baseScale=N/3.
- Сдвиги:
  - temperature = clamp01(temperature + (temperature_bias/100) * 0.25)
  - moisture = clamp01(moisture * (humidity_pct / 50))

## 10. Формирование суши по типу мира
Создается land_mask из гауссовых "блобов". Для блоба:
value = max(0, 1 - (distance / radius)^2)
land_mask = max по всем блобам.
Комбинация с высотой:
height = clamp01(height * (1 - mask_weight) + land_mask * mask_weight)

Параметры блобов:
- archipelago: count=25..45, radius=0.04N..0.10N, mask_weight=0.25
- balanced: count=6..12, radius=0.10N..0.20N, mask_weight=0.35
- continental:
  - count_big=1..3, radius_big=0.35N..0.55N
  - count_small=3..6, radius_small=0.08N..0.15N
  - mask_weight=0.55

## 11. Вода и побережья
- sea_level выбирается так, чтобы доля воды совпала с water_pct.
- deep_ocean: h < sea_level - 0.14
- shallow_water: sea_level - 0.14 <= h < sea_level
- coast: sea_level <= h < sea_level + 0.08 и есть сосед воды (8-neighborhood).

## 12. Горы и холмы
- mountain_threshold вычисляется как (100 - mountain_pct) перцентиль высот суши.
- hills_pct = clamp(mountain_pct * 1.5, 5, 35)
- hill_threshold = (100 - mountain_pct - hills_pct) перцентиль высот суши.
- mountains: h >= mountain_threshold
- hills: hill_threshold <= h < mountain_threshold

## 13. Biome Rules v1
Порядок применения: вода и побережье -> горы/холмы -> климатические -> лес -> равнины.

| Terrain/Hydro | Условие |
|---|---|
| deep_ocean | h < sea_level - 0.14 |
| shallow_water | sea_level - 0.14 <= h < sea_level |
| coast | sea_level <= h < sea_level + 0.08 и сосед воды |
| mountains | h >= mountain_threshold |
| hills | hill_threshold <= h < mountain_threshold |
| snowfield | суша, t < 0.18 |
| tundra | суша, 0.18 <= t < 0.30 |
| swamp | суша, m >= 0.78 и 0.30 <= t <= 0.75 |
| desert | суша, t >= 0.70 и m < 0.28 |
| forest | суша, выбирается по forest_pct среди оставшихся |
| plains | любая оставшаяся суша |
| river (hydro) | алгоритмически |
| lake (hydro) | алгоритмически |

## 14. Леса по forest_pct
После классификации воды, гор/холмов и климатических биомов берется оставшаяся суша.
forest_threshold = перцентиль влажности, чтобы покрыть forest_pct этой области.
forest если m >= forest_threshold.

## 15. Реки и озера (гидрология)
- river_count по плотности.
- Истоки рек выбираются на hills/mountains.
- Трассировка: на каждом шаге выбирается сосед с минимальной высотой (8-neighborhood).
- Если достигнута вода или существующая река, река завершается.
- Если нет соседа ниже текущего, создается lake в точке остановки и река завершается.
- Дополнительно 1 небольшое озеро на 1 млн тайлов в низинах: h in [sea_level, sea_level + 0.06], не рядом с морем.

## 16. Поселения
- Разрешены на любой суше, кроме воды и mountains.
- Распределение равномерное по суше.
- Применяется settlements_min_distance между любыми village/town/city.
- Количество по плотностям: village/town/city.

## 17. Руины
- Только на суше.
- Минимальная дистанция до любого поселения = ruins_min_distance_to_settlement.
- Количество по ruins_density_per_1m_tiles.

## 18. Дороги и мосты
- Каждое поселение соединяется дорогой с road_links_per_settlement ближайшими поселениями (евклидово расстояние).
- Для каждого соединения строится путь A* по стоимости тайлов.
- Движение по диагонали разрешено.
- Эвристика octile distance, диагональ множитель 1.414.
- Мосты разрешены только на river или shallow_water, только вместе с road.

## 19. Стоимость для A*
Базовая стоимость по terrain/hydro, затем применяется override по overlay.

| Условие тайла | Стоимость |
|---|---:|
| plains | 1.0 |
| forest | 1.8 |
| desert | 1.6 |
| tundra | 1.7 |
| snowfield | 2.2 |
| swamp | 3.2 |
| hills | 2.6 |
| mountains | INF |
| coast | 2.4 |
| shallow_water | 6.0 только если ставится bridge+road, иначе INF |
| river | 4.5 только если ставится bridge+road, иначе INF |
| deep_ocean | INF |
| lake | INF |

Override по overlay:
- если на тайле есть road, стоимость = 0.2
- если есть village/town/city, стоимость = 0.3
- если есть и road, и поселение, берется 0.2

## 20. Автотайлинг
- Обязателен для coast, river, road и стыков биомов.
- Для биомов используется масочный подход:
  - каждый тайл получает переходную маску к одному доминирующему соседнему биому.
  - доминирующий биом определяется как наиболее частый среди 8 соседей; при равенстве применяется приоритет:
    water > mountains > hills > desert > swamp > forest > tundra > snowfield > plains.
- coast и биомные переходы используют 8-neighborhood.
- river и road используют 4-neighborhood.

## 21. Порядок рендера
1. Базовый terrain
2. Переходы биомов
3. lake/river
4. road
5. bridge
6. village/town/city
7. ruins

## 22. Чанки и производительность
- Размер чанка 256x256.
- Хранение и рендер только видимой области.
- При панорамировании чанки подгружаются по мере необходимости.
- Генерация запускается в Web Worker, UI не блокируется.
- Прогресс в процентах + этапы.
- Отмена Cancel делает полный откат без частичной карты.
- Генерация любой карты должна укладываться в <= 60 сек.

## 23. UI/UX
- Один экран.
- Левый сворачиваемый сайдбар: seed, map_size, world_type, параметры, Generate, Cancel, Save, Load.
- Центр: карта.
- Правый нижний блок: миникарта + координаты камеры.
- Навигация: drag мышью, WASD и стрелки, колесо зума.
- Zoom: 50% / 100% / 200%.
- Миникарта: упрощенные цвета биомов, рамка текущего экрана, клик и drag центрируют камеру.
- Язык интерфейса: русский.

## 24. Логи и инспектор
- Панель логов показывает этапы генерации, длительность этапов, ошибки.
- Инспектор тайла: tooltip у курсора при клике.
  - X,Y, terrain/hydro/overlay, height/moisture/temperature.

## 25. Сохранение и загрузка
- Формат файла .gmap.
- Сохранение и загрузка через File System Access API (Chrome).
- В файле сохраняются seed, параметры, тип мира, дата создания.
- При загрузке проверяется CRC32, при ошибке загрузка отменяется.

## 26. Автосейв
- IndexedDB хранит один слот last_map.
- При запуске показывается кнопка Восстановить последнюю карту.

## 27. Формат .gmap (предложение v1)
- magic: GMAP
- file_version: uint16
- generator_version: uint16
- endianness: little-endian
- created_at: uint64 (unix ms)
- map_size: uint32
- chunk_size: uint16
- world_type: uint8
- seed_len + seed_utf8
- Параметры генерации в явном виде (float32/int32)
- chunk_count_x, chunk_count_y
- chunk_table: для каждого чанка offset, compressed_size, uncompressed_size, crc32
- chunk_data: каждый чанк отдельно сжат deflate/gzip
- file_crc32 на весь payload
- Данные чанка: row-major, на тайл 3 байта: terrain_id, hydro_id, overlay_mask

## 28. Автотесты
- Детерминизм генерации по seed и параметрам.
- Save/Load без потерь.
- CRC32 корректно ловит повреждения.
- Cancel всегда дает полный откат.

## 29. Вне рамок MVP
- Геймплей, экономика, агенты, редактор.
- Мобильная поддержка, мультиплеер.
- Финальный арт и сложные эффекты.
