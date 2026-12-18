# Oliinyk_nosql_1 — аналітична платформа для музичного стрімінгового сервісу

Автор: Mykyta Oliinyk

MongoDB + [Spotify Tracks Dataset](https://www.kaggle.com/datasets/maharshipandya/-spotify-tracks-dataset): завантаження CSV у `tracks_raw`, трансформація в документну схему `tracks` через Aggregation Pipeline, запити частини 2 та індекси частини 3.

Увесь вивід терміналу, на який я посилаюся нижче, збережено в `outputs/`. Його отримано на безкоштовному кластері MongoDB Atlas M0 (AWS, Frankfurt `eu-central-1`, MongoDB 8.0). Час виконання (`executionTimeMillis`) залежить від запуску й навантаження кластера, решта чисел відтворюється на тих самих даних.

## Структура репозиторію

```
.
├── .env.example                # шаблон рядка підключення (.env не комітиться)
├── .gitignore
├── requirements.txt
├── scripts/
│   ├── 01_load_data.py         # CSV → tracks_raw
│   ├── 02_transform.js         # tracks_raw → tracks (Aggregation Pipeline)
│   └── verify_pandas.py        # незалежна перевірка результатів частини 2 у pandas
├── queries/
│   ├── part1_schema.js         # перевірки схеми та приклади до теоретичних питань
│   ├── part2_queries.js        # запити частини 2
│   └── part3_indexes.js        # індекси та explain() частини 3
├── outputs/                    # збережений вивід кожного скрипта
└── README.md
```

## Налаштування оточення з нуля

### 1. MongoDB Atlas

1. Створити безкоштовний кластер M0 (AWS, найближчий регіон).
2. Database Access: користувач із паролем.
3. Network Access: свій IP (або `0.0.0.0/0` на час роботи).
4. Connect → Drivers: скопіювати рядок `mongodb+srv://...`.

### 2. Інструменти

- Python 3.12 (pandas 3.0.3 потребує Python ≥ 3.11).
- `mongosh` (MongoDB Shell), наприклад `brew install mongosh` на macOS.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 3. Файл `.env`

```bash
cp .env.example .env
```

У `.env` один рядок. Лапки потрібні, бо в URI з Atlas є `&`, а цей файл я також підключаю в shell:

```
MONGO_URI="mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority"
```

### 4. Датасет

`dataset.csv` (≈20 МБ) не комітиться. Скрипт `01_load_data.py` читає його з кореня репозиторію.

Через Kaggle CLI (потрібен API-токен у `~/.kaggle/kaggle.json`):

```bash
kaggle datasets download -d maharshipandya/-spotify-tracks-dataset --unzip
```

Без облікового запису Kaggle архів можна завантажити напряму:

```bash
curl -L -o spotify.zip https://www.kaggle.com/api/v1/datasets/download/maharshipandya/-spotify-tracks-dataset
unzip spotify.zip dataset.csv
```

### 5. Порядок запуску

Усі команди з кореня репозиторію. `mongosh` бере URI зі змінної середовища, тому спочатку підключаю `.env`:

```bash
set -a; source .env; set +a

python scripts/01_load_data.py 2>&1 | tee outputs/01_load_data.txt                             # CSV → tracks_raw
mongosh "$MONGO_URI" --quiet --file scripts/02_transform.js | tee outputs/02_transform.txt       # tracks_raw → tracks
mongosh "$MONGO_URI" --quiet --file queries/part1_schema.js  > outputs/part1_schema.txt         # перевірка схеми
mongosh "$MONGO_URI" --quiet --file queries/part2_queries.js > outputs/part2_queries.txt        # частина 2
mongosh "$MONGO_URI" --quiet --file queries/part3_indexes.js > outputs/part3_indexes.txt        # частина 3
python scripts/verify_pandas.py > outputs/verify_pandas.txt                                     # перевірка в pandas
```

Порядок важливий: `02_transform.js` перезаписує `tracks` через `$out`, тому індекси частини 3 після нього зникають. Усі скрипти ідемпотентні: `01` видаляє `tracks_raw`, `02` видаляє `tracks`, `part3_indexes.js` на старті видаляє всі індекси, крім `_id_`.

---

## Частина 1. Завантаження даних і схема

### 1.1. Завантаження (`outputs/01_load_data.txt`)

- У CSV 114000 рядків. Один рядок (`track_id = 1kR4gIb7nGxHPI3D2ifs59`, жанр `k-pop`) не має ні `artists`, ні `album_name`, ні `track_name`, скрипт його відкидає. У `tracks_raw` 113999 документів.
- Перша колонка CSV без назви (`Unnamed: 0`) — це індекс рядка з pandas. Вона потрапляє в `tracks_raw`, але `02_transform.js` її не проєктує, тому в `tracks` її немає.
- Типи: `popularity`, `duration_ms` і `audio_features.key/mode/time_signature` — `int`, решта аудіохарактеристик — `double`, `explicit` — `bool`, `artists` — `array` для всіх 113999 документів (`outputs/part1_schema.txt`, розділ 2).

### 1.2. Трансформація (`outputs/02_transform.txt`)

Після `02_transform.js` у `tracks` 113999 документів. Скрипт я запускав без змін.

### Схема документа в колекції `tracks`

| Поле | Тип | Звідки |
|---|---|---|
| `_id` | ObjectId | новий, створює `$out` |
| `track_id` | string | Spotify ID треку; **не унікальний** у колекції (див. нижче) |
| `track_name`, `album_name` | string | з CSV |
| `artists` | array of string | рядок `artists` розбитий за `;`, кожне ім'я обрізане `$trim` |
| `explicit` | bool | з CSV |
| `popularity` | int, 0–100 | з CSV |
| `duration_ms` | int | з CSV |
| `duration_sec` | double | `duration_ms / 1000`, округлено до 0.1 |
| `popularity_tier` | string | `high` (≥ 70), `medium` (40–69), `low` (< 40) |
| `track_genre` | string | один жанр на документ, 114 жанрів |
| `audio_features` | object | 12 характеристик: `danceability`, `energy`, `loudness`, `speechiness`, `acousticness`, `instrumentalness`, `liveness`, `valence`, `tempo`, `key`, `mode`, `time_signature` |

Приклад документа (перший документ з виводу `02_transform.js`):

```json
{
  "_id": { "$oid": "6b251f05ff4419001601555c" },
  "track_id": "5SuOikwiRyPMVoIQDJUgSV",
  "album_name": "Comedy",
  "track_name": "Comedy",
  "popularity": 73,
  "duration_ms": 230666,
  "explicit": false,
  "track_genre": "acoustic",
  "artists": ["Gen Hoshino"],
  "audio_features": {
    "danceability": 0.676,
    "energy": 0.461,
    "loudness": -6.746,
    "speechiness": 0.143,
    "acousticness": 0.0322,
    "instrumentalness": 0.00000101,
    "liveness": 0.358,
    "valence": 0.715,
    "tempo": 87.917,
    "key": 1,
    "mode": 0,
    "time_signature": 4
  },
  "duration_sec": 230.7,
  "popularity_tier": "high"
}
```

### Особливості даних, які впливають на запити

Числа з `outputs/part1_schema.txt` (розділ 3) і `outputs/verify_pandas.txt`:

- **Один трек — кілька документів.** Датасет зібраний по жанрах, тому той самий `track_id` повторюється в кожному жанрі, куди він потрапив. Унікальних `track_id` 89740 на 113999 документів, 16299 треків є в кількох жанрах, максимум — 9 документів на один трек.
- **Повні дублікати в межах жанру.** 450 рядків повторюють пару (`track_id`, `track_genre`) повністю.
- **Різна популярність у копіях.** У 720 треків `popularity` відрізняється між копіями (імовірно, жанри збирали в різний час).
- **Різні `track_id` для однієї пісні.** Сингл і альбомна версія мають різні ID (наприклад, у Harry Styles два `As It Was`, див. завдання 2).
- **`tempo = 0`** у 157 документах: темп не визначився (`outputs/part2_queries.txt`, завдання 3).

Як ці особливості враховано, описано окремо для кожного запиту в частині 2.

### Теоретичні питання

#### Чому аудіохарактеристики винесені в `audio_features`, а не лежать плоско? Коли це вигідно, а коли створює проблеми?

Я розглядаю документ треку як дві частини: каталожні дані (хто, що, в якому альбомі, жанр, популярність) і акустичний профіль. Ці 12 полів описують звук, мають сенс тільки разом і завжди читаються разом. Spotify Web API теж віддає їх окремим ресурсом (audio features), тож вкладений об'єкт повторює природну межу в даних.

Що це дає в моїх запитах:

1. **Один блок замість дванадцяти полів.** Проєкція `{ track_name: 1, audio_features: 1 }` повертає весь профіль треку (приклад для `Believer` у `outputs/part1_schema.txt`, розділ 4).
2. **Можна обробити всі характеристики разом, не перелічуючи їх.** `$objectToArray: "$audio_features"` + `$unwind` + `$group` рахує середні для будь-якого набору характеристик одним pipeline. У моїх даних так видно, що треки `high` мають найменшу `acousticness` (0.221 проти 0.317 у `low`) і майже не бувають інструментальними (`instrumentalness` 0.037 проти 0.18). З плоскою схемою довелося б перелічувати поля вручну.
3. **Фільтрація та індекси працюють так само, як для плоских полів.** Завдання 1 і 4 фільтрують за `"audio_features.danceability"`, `"audio_features.instrumentalness"` тощо через dot notation, а в частині 3 я будую індекси на цих шляхах. Запит 3.3 ґ навіть покривається індексом із вкладеним полем (`totalDocsExamined: 0`).
4. **Розмір фіксований.** У `audio_features` завжди 12 скалярів, об'єкт не росте, тож ризику ліміту 16 МБ немає.

Вкладення вигідне, коли дані мають зв'язок 1:1 з батьківським документом, читаються разом із ним, мають обмежений розмір і не оновлюються окремо від нього. Усі ці умови тут виконані.

Де це створює проблеми:

- **Порівняння з об'єктом цілком.** `{ audio_features: { danceability: 0.776 } }` повертає 0 документів, бо MongoDB порівнює весь вкладений документ (усі поля в тому ж порядку). Той самий фільтр через `"audio_features.danceability": 0.776` знаходить 182 документи (`outputs/part1_schema.txt`, розділ 4). Помилку легко не помітити: запит синтаксично правильний, просто повертає порожній результат.
- **Довші шляхи в кожному запиті та індексі** (`"audio_features.instrumentalness"`), а помилка в назві мовчки дає 0 результатів, бо схема не перевіряється.
- **Часткове оновлення** вимагає `$set: { "audio_features.tempo": ... }`. Якщо написати `$set: { audio_features: {...} }`, решта полів об'єкта зникне.
- **Дублювання.** У цьому датасеті один трек лежить у кількох документах (до 9), тож `audio_features` теж скопійовані. Якщо характеристики перерахувати новою моделлю, треба оновити всі копії (`updateMany` за `track_id`). Якби профіль оновлювався часто, мав версії або був великим (наприклад, посекундний аналіз), я б виніс його в окрему колекцію з посиланням за `track_id`.
- **Експорт у плоскі формати** (CSV, BI, pandas) потребує розгортання полів назад.

#### Чому виконавці зберігаються як масив, а не як рядок? Які запити стають простішими?

У 30075 документах більше одного виконавця, максимум — 38 в одному треку (`outputs/part1_schema.txt`, розділ 5). У рядку `"Calvin Harris;Dua Lipa"` імена не є окремими значеннями, тому кожен запит мусив би їх розбирати.

Що стає простішим:

1. **Точний пошук за виконавцем.** `{ artists: "Drake" }` порівнює з кожним елементом масиву й знаходить 50 документів. Пошук підрядка в сирому рядку `{ artists: { $regex: "Drake" } }` у `tracks_raw` дає 66, бо захоплює `Nick Drake` і `SLANDER;Ashley Drake`. Для `Queen` різниця ще більша: 9 проти 50 (`Queen Latifah`, `Queens of the Stone Age`, `Ivy Queen` тощо). Щоб regex був правильним, довелося б писати межі на кшталт `(^|;)Queen(;|$)`.
2. **Індекс.** Індекс на `artists` стає multikey: окремий ключ для кожного виконавця. Я перевірив це на тимчасовому індексі `{ artists: 1 }` (кінець `outputs/part1_schema.txt`). Для `{ artists: "Drake" }` план `FETCH ← IXSCAN`, `isMultiKey: true`, межі `["Drake", "Drake"]`, 50 ключів і 50 документів. Для `{ artists: { $regex: "Drake" } }` межі індексу охоплюють усі рядки, тому сервер переглядає 158292 ключі та всі 113999 документів, а знаходить 66 (знову разом із `Nick Drake`).
3. **Агрегація по виконавцях.** `$unwind: "$artists"` дає по документу на кожного виконавця треку. На цьому побудоване завдання 2, і спільний трек зараховується кожному учаснику.
4. **Оператори масивів.** `$all` знаходить спільні треки: `{ artists: { $all: ["Calvin Harris", "Dua Lipa"] } }` повертає 17 документів, 7 унікальних `track_id`. `"artists.1": { $exists: true }` або `$size` відбирають колаборації, а `artists.0` — основного виконавця, бо порядок у масиві зберігається.

Обмеження масиву: ім'я — це рядок, а не ідентифікатор, тому різні артисти з однаковим ім'ям зливаються в одного. Multikey-індекс не може покрити запит (див. 3.3), а складений індекс не може містити два поля-масиви.

---

## Частина 2. Запити (`queries/part2_queries.js`, вивід `outputs/part2_queries.txt`)

### Як я враховую дублікати

Кожен документ `tracks` — це пара «трек × жанр», тому кількість документів не дорівнює кількості треків. Для кожного завдання я вирішив так:

| Завдання | Одиниця підрахунку | Чому |
|---|---|---|
| 1, 4 (пошук треків) | фільтр — по документах; у підсумковому списку один рядок на `track_id`, жанри зібрані в масив | користувачу потрібен список треків, а не той самий трек 5 разів; кількість документів теж виводжу |
| 2 (виконавці) | унікальна пара (виконавець, `track_id`) | «мінімум 3 треки» не може виконатися за рахунок одного треку в трьох жанрах |
| 3 (нетипові треки) | унікальна пара (`track_genre`, `track_id`) | статистика рахується в межах жанру, тож трек у кількох жанрах коректно входить у кожен із них; повні дублі в одному жанрі прибираю, щоб трек не мав подвійної ваги і не з'являвся у списку двічі |

### Завдання 1. Треки для вечірки

```javascript
const partyFilter = {
  "audio_features.danceability": { $gt: 0.7 },
  "audio_features.energy": { $gt: 0.7 },
  duration_ms: { $gte: 180000, $lte: 300000 }
};
db.tracks.find(partyFilter, { _id: 0, track_id: 1, track_name: 1, artists: 1, track_genre: 1, popularity: 1,
  duration_ms: 1, "audio_features.danceability": 1, "audio_features.energy": 1 })
  .sort({ popularity: -1, track_id: 1, track_genre: 1 });
```

- «Вище 0.7» — строгі `$gt` для `danceability` і `energy`. «Від 3 до 5 хвилин (180000–300000 мс)» — включні межі `$gte`/`$lte` за `duration_ms`. Я фільтрую саме за `duration_ms`, а не за `duration_sec`: `duration_sec` округлене до 0.1 с, і трек на 179960 мс отримав би 180.0 с та помилково пройшов би фільтр.
- Результат: **7311 документів, 5328 унікальних треків**. 1128 треків трапляються в кількох жанрах. Тому підсумковий список я будую через `$group` за `track_id` (жанри збираю в `$addToSet`), і його довжина збігається з `distinct("track_id", partyFilter)` — 5328. Для показу й сортування беру найвищу популярність серед копій треку (`$max`); на сам фільтр це не впливає.
- Контроль меж у виводі: мінімальні `danceability` і `energy` у результаті 0.701, тривалість 180000–300000 мс. 17 документів мають рівно 180000 мс і 2 — рівно 300000 мс: вони потрапили в результат тільки завдяки включним межам.
- Перші за популярністю: `Calm Down (with Selena Gomez)` (92), `LOKERA` (91, у жанрах latin і latino), `Party` (90).

### Завдання 2. Виконавці, у яких усі треки популярні

```javascript
db.tracks.aggregate([
  { $unwind: "$artists" },
  { $group: { _id: { artist: "$artists", track_id: "$track_id" }, popularity: { $min: "$popularity" } } },
  { $group: { _id: "$_id.artist", track_count: { $sum: 1 },
              min_popularity: { $min: "$popularity" }, avg_popularity: { $avg: "$popularity" } } },
  { $match: { track_count: { $gte: 3 }, min_popularity: { $gte: 60 } } },
  { $sort: { avg_popularity: -1, min_popularity: -1, track_count: -1, _id: 1 } },
  { $limit: 20 },
  { $project: { _id: 0, artist: "$_id", track_count: "$track_count", min_popularity: "$min_popularity",
                avg_popularity: { $round: ["$avg_popularity", 1] } } }
]);
```

Як працює:

1. `$unwind` розгортає масив `artists`, тож спільний трек зараховується кожному виконавцю.
2. Перший `$group` залишає один запис на пару (виконавець, `track_id`). Це прибирає копії треку в різних жанрах. Якщо в копіях різна популярність, беру мінімальну, бо умова звучить як «усі треки популярні».
3. Другий `$group` рахує кількість унікальних треків, мінімальну та середню популярність.
4. `$match`: щонайменше 3 треки і мінімальна популярність ≥ 60. Popularity у датасеті має шкалу 0–100, тому «60%» — це `popularity ≥ 60`, межа включна.
5. «Топ-20» я визначив як сортування за середньою популярністю (спадання). При рівності далі йдуть мінімальна популярність, кількість треків та ім'я, щоб порядок був детермінованим. Сортую за неокругленим середнім, а округлюю до одного знака тільки в `$project`.

Результат: умову виконують **170 виконавців**. Топ-20:

| # | artist | track_count | min_popularity | avg_popularity |
|---|---|---|---|---|
| 1 | Harry Styles | 3 | 89 | 92.0 |
| 2 | Olivia Rodrigo | 5 | 86 | 87.4 |
| 3 | IVE | 3 | 79 | 84.0 |
| 4 | Morgan Wallen | 3 | 81 | 83.3 |
| 5 | One Direction | 5 | 80 | 83.0 |
| 6 | Lil Nas X | 8 | 77 | 82.8 |
| 7 | Måneskin | 5 | 76 | 82.6 |
| 8 | TV Girl | 3 | 80 | 81.7 |
| 9 | Luke Combs | 3 | 79 | 80.3 |
| 10 | Mora | 6 | 69 | 80.3 |
| 11 | Maroon 5 | 3 | 70 | 79.7 |
| 12 | Mitski | 6 | 75 | 78.3 |
| 13 | Mark Ronson | 3 | 74 | 78.3 |
| 14 | LE SSERAFIM | 4 | 75 | 78.0 |
| 15 | Beach Bunny | 3 | 73 | 78.0 |
| 16 | Shubh | 5 | 69 | 77.8 |
| 17 | SZA | 4 | 65 | 77.8 |
| 18 | Jhay Cortez | 3 | 75 | 77.7 |
| 19 | Mother Mother | 3 | 76 | 77.3 |
| 20 | Tiago PZK | 4 | 72 | 77.0 |

Що я перевірив:

- **Дублікати важливі.** Якби рахувати документи, а не унікальні треки, умову виконали б 334 виконавці, тобто вдвічі більше. Мінімальна популярність в обох підходах однакова, тож різниця тільки в кількості: усі 164 зайві виконавці мають лише 1–2 унікальні треки, які повторюються в кількох жанрах.
- **Рівність середніх.** У Luke Combs і Mora однакове середнє (241/3 = 482/6 = 80.33), вище стоїть Luke Combs через більшу мінімальну популярність. Так само Mitski і Mark Ronson (78.3), LE SSERAFIM і Beach Bunny (78.0).
- **Межа визначення «трека».** Harry Styles має 3 різні `track_id`, але два з них — `As It Was` (popularity 95 і 92, різні релізи). Я рахую трек за `track_id`, бо це ідентифікатор Spotify і окремий реліз. Якщо ж вважати треком назву без урахування регістру, умову виконали б 158 виконавців, і з топ-20 випав би лише Harry Styles. Обидва числа є у виводі.

### Завдання 3. Нетипові треки

```javascript
db.tracks.aggregate([
  { $group: { _id: { genre: "$track_genre", track_id: "$track_id" }, doc_id: { $min: "$_id" },
              track_name: { $first: "$track_name" }, popularity: { $first: "$popularity" },
              artists: { $first: "$artists" }, tempo: { $first: "$audio_features.tempo" } } },
  { $group: { _id: "$_id.genre", avg_tempo: { $avg: "$tempo" }, std_tempo: { $stdDevPop: "$tempo" },
              tracks: { $push: { _id: "$doc_id", track_name: "$track_name", popularity: "$popularity",
                                 artists: "$artists", tempo: "$tempo" } } } },
  { $addFields: { threshold: { $add: ["$avg_tempo", { $multiply: [2, "$std_tempo"] }] } } },
  { $project: { _id: 0, avg_tempo: { $round: ["$avg_tempo", 1] }, genre: "$_id",
                outlier_threshold: { $round: ["$threshold", 1] },
                outlier_tracks: { $map: {
                  input: { $sortArray: {
                    input: { $filter: { input: "$tracks", as: "t", cond: { $gt: ["$$t.tempo", "$threshold"] } } },
                    sortBy: { tempo: -1, track_name: 1, _id: 1 } } },
                  as: "t",
                  in: { _id: "$$t._id", track_name: "$$t.track_name", popularity: "$$t.popularity",
                        artists: "$$t.artists", audio_features: { tempo: "$$t.tempo" } } } } } },
  { $sort: { genre: 1 } }
]);
```

Як працює:

1. Перший `$group` прибирає повні дублі всередині жанру (450 рядків у датасеті), щоб жоден трек не мав подвійної ваги в середньому і не з'являвся у списку двічі. Трек, що є в кількох жанрах, залишається в кожному з них, бо поріг рахується окремо для кожного жанру.
2. Другий `$group` рахує для жанру `$avg` і `$stdDevPop` темпу та збирає треки жанру в масив (113999 документів на 114 жанрів, тобто близько тисячі на жанр, тому масив невеликий).
3. Поріг `mean + 2σ` рахую з неокругленими значеннями. Округлюю до 0.1 тільки поля, які показую.
4. `$filter` залишає треки з `tempo > threshold` (строго, як в умові), `$sortArray` упорядковує їх від найшвидшого, а `$map` формує форму з умови: `_id`, `track_name`, `popularity`, `artists`, `audio_features.tempo`.

Результат: 114 жанрів, у 112 з них є нетипові треки, разом **3493 треки**. Документ для `acoustic` збігається з прикладом в умові: `avg_tempo: 119`, `outlier_threshold: 178.5`, і серед 34 треків є `The Legend of Olog-hai, Pt. 1` (182.379). Повний документ і зведення по всіх жанрах — в `outputs/part2_queries.txt`.

Спостереження з результату:

- Жанри без нетипових треків: `drum-and-bass` (avg 155.3, поріг 218.3, максимальний темп 184.018) і `happy` (avg 152.9, поріг 207.1, максимум 205.029). У drum-and-bass 704 документи мають темп ≥ 160, а 133 — нижче 100. Схоже, що для частини треків детектор визначив половинний темп. Цей «повільний» хвіст роздуває σ, і поріг mean + 2σ піднімається вище за максимальний темп у жанрі. У `happy` картина та сама: 514 документів ≥ 160 і 96 нижче 100.
- 157 документів мають `tempo = 0` (темп не визначено). Вони теж знижують середнє і збільшують σ. Я їх не виключав, бо алгоритм в умові заданий явно, але для продуктового звіту відфільтрував би їх до розрахунку.

Ці треки не завжди «незвично швидкі» на слух. Наприклад, у `Can't Help Falling In Love` в acoustic записано 181.74, хоча це повільна пісня, тож детектор, імовірно, подвоїв темп. Метод знаходить статистичні викиди саме в полі `tempo`, і на якість результату впливає точність цього поля.

### Завдання 4. Треки для фонової роботи

```javascript
const workFilter = {
  "audio_features.loudness": { $lt: -10 },
  "audio_features.speechiness": { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
  explicit: false
};
db.tracks.find(workFilter, { _id: 0, track_id: 1, track_name: 1, artists: 1, track_genre: 1, popularity: 1,
  explicit: 1, "audio_features.loudness": 1, "audio_features.speechiness": 1,
  "audio_features.instrumentalness": 1 }).sort({ popularity: -1, track_id: 1, track_genre: 1 });
```

- Пороги точно як в умові, всі строгі. `explicit: false` перевіряю явною рівністю, а не `$ne: true`: поле є в усіх документах і має тип `bool` (113999 з 113999), а `$ne: true` пропустив би документи без поля, якби такі з'явилися.
- Результат: **9324 документи, 8311 унікальних треків** (793 треки в кількох жанрах). Без умови `explicit: false` з тими самими аудіопорогами додалося б ще 57 explicit-документів, тобто умова справді щось відсікає.
- Найбільше документів із жанрів new-age (753), sleep (697), ambient (688), classical (648), piano (555), що виглядає правдоподібно для фонової музики.
- Обмеження аудіоознак: перший за популярністю — `everything i wanted` Billie Eilish (`instrumentalness` 0.657), хоча в треку є вокал. Аудіоознаки обчислює модель Spotify, вони бувають неточними, і запит повністю залежить від їхньої якості.

### Незалежна перевірка (`scripts/verify_pandas.py`, `outputs/verify_pandas.txt`)

Скрипт читає `dataset.csv` без MongoDB, застосовує ту саму очистку і рахує всі чотири завдання в pandas. Результати збіглися повністю: 7311/5328 (завдання 1); 170 виконавців і той самий топ-20 із тими ж значеннями, 334 при наївному підрахунку, 158 при підрахунку за назвою (завдання 2); 112 жанрів, 3493 нетипові треки, acoustic 119.0 / 178.5 / 34 (завдання 3); 9324/8311 і 57 explicit (завдання 4).

---

## Частина 3. Індекси та оптимізація (`queries/part3_indexes.js`, вивід `outputs/part3_indexes.txt`)

Скрипт виконує кожен `explain("executionStats")` 5 разів: план і лічильники однакові в усіх запусках, а `executionTimeMillis` я беру як медіану, бо одиничні виміри в кілька десятків мілісекунд дуже шумні. Для кожного запиту скрипт друкує такі поля: ланцюжок стадій `winningPlan`, `indexName`, `indexBounds`, `isMultiKey`, наявність `SORT`, `nReturned`, `totalKeysExamined`, `totalDocsExamined`, `executionTimeMillis` і статистику кожної стадії з `executionStages`.

Як я читаю `explain()`:

- `COLLSCAN` — повне сканування колекції, `IXSCAN` — сканування індексу (поруч `indexName`), `FETCH` — читання документів за посиланнями з індексу, `SORT` — блокуюче сортування в пам'яті, `PROJECTION_COVERED` — проєкція тільки з ключів індексу.
- Індекс використовується, якщо у `winningPlan` є `IXSCAN` з потрібним `indexName`, `totalKeysExamined > 0`, а `totalDocsExamined` набагато менше за розмір колекції (113999).
- Ідеал — `totalKeysExamined ≈ totalDocsExamined ≈ nReturned` і жодної стадії `SORT`.

### Завдання 3.1. `find({ track_genre: "pop", "audio_features.danceability": { $gte: 0.7 } }).sort({ popularity: -1 })`

Запит повертає 354 документи. Я порівняв план без індексу і з двома порядками полів у складеному індексі:

| | Без індексу | Варіант A: `{track_genre, danceability, popularity}` | **Обраний: `{track_genre: 1, popularity: -1, "audio_features.danceability": 1}`** |
|---|---|---|---|
| winningPlan | `SORT ← COLLSCAN` | `FETCH ← SORT ← IXSCAN` | `FETCH ← IXSCAN` |
| indexName | — | `track_genre_1_audio_features.danceability_1_popularity_-1` | `track_genre_1_popularity_-1_audio_features.danceability_1` |
| SORT у пам'яті | так, 197854 байти | так, 27966 байт | **ні** |
| nReturned | 354 | 354 | 354 |
| totalKeysExamined | 0 | 354 | 412 |
| totalDocsExamined | 113999 | 354 | 354 |
| executionTimeMillis (медіана з 5) | 90 | 1 | 1 |
| з `.limit(10)`: keys / docs | — | 354 / 10 (+ SORT) | **20 / 10**, план `LIMIT ← FETCH ← IXSCAN` |

**Що змінилося в плані виконання.** Без індексу MongoDB читає всі 113999 документів (`COLLSCAN`, `totalKeysExamined: 0`), відбирає 354 і сортує їх у пам'яті (`SORT`). З обраним індексом план став `FETCH ← IXSCAN`: сервер переходить одразу до ключів `track_genre = "pop"`, читає їх уже в порядку `popularity` за спаданням, перевіряє `danceability ≥ 0.7` прямо в індексі і читає з диска тільки 354 потрібні документи. Стадії `SORT` у плані більше немає. Кількість переглянутих документів упала з 113999 до 354 (приблизно в 322 рази), а медіанний час — з 25 мс до 0 мс (менше за мілісекунду).

**Як зрозуміти, що індекс використовується** (значення з `outputs/part3_indexes.txt`, блок «3.1 ПІСЛЯ»):

```
winningPlan:          FETCH <- IXSCAN
indexName:            track_genre_1_popularity_-1_audio_features.danceability_1
indexBounds:          {"track_genre":["[\"pop\", \"pop\"]"],"popularity":["[MaxKey, MinKey]"],"audio_features.danceability":["[0.7, inf.0]"]}
SORT у плані:         ні
nReturned:            354
totalKeysExamined:    412
totalDocsExamined:    354
```

`IXSCAN` з нашим `indexName`, межі `["pop","pop"]` і `[0.7, inf]` в `indexBounds`, `totalDocsExamined` дорівнює `nReturned`.

**Чому порядок полів не такий, як в умові (правило ESR).** Запит містить рівність (`track_genre`), діапазон (`danceability ≥ 0.7`) і сортування (`popularity`). За правилом Equality → Sort → Range поле сортування має стояти одразу після полів рівності, а діапазон — після сортування:

- В умові поля названі в порядку «рівність, діапазон», і такий індекс (варіант A, E-R-S) здається очевидним. Він точніший за ключами (354 замість 412), але в межах `pop` ключі впорядковані спочатку за `danceability`, тому порядок `popularity` втрачено, і MongoDB додає блокуючу стадію `SORT`. Вона мусить прочитати всі 354 ключі, перш ніж віддати перший документ, і має ліміт пам'яті.
- В ESR-індексі в межах `pop` ключі вже йдуть за `popularity` від більшої до меншої, тож сортування безкоштовне. Ціна — 58 «зайвих» ключів: діапазон за `danceability` стоїть останнім, тож сервер перевіряє його в індексі і перестрибує ключі, що не проходять.
- Різницю добре видно на типовому запиті «топ-N»: з `.limit(10)` варіант A все одно сканує 354 ключі і сортує їх, а ESR-індекс зупиняється після 20 ключів і 10 документів. Чим більший жанр, тим більший цей розрив.
- Той самий індекс обслуговує і запит 3.3 (`track_genre` + діапазон за `popularity`) з точними межами `popularity: [inf, 70]`.

### Завдання 3.2. Індекс для пошуку музики для роботи

Як цільовий запит беру фільтр із завдання 4 частини 2 (`loudness < -10`, `speechiness < 0.1`, `instrumentalness > 0.5`, `explicit: false`). Він повертає 9324 документи.

Селективність умов у моїх даних (вивід скрипта):

| Умова | Документів із 113999 |
|---|---|
| `explicit: false` | 104252 (91%) |
| `instrumentalness > 0.5` | 18850 |
| `speechiness < 0.1` | 90814 |
| `explicit: false` і `instrumentalness > 0.5` | 18382 |
| `explicit: false` і `speechiness < 0.1` | 86342 |

| | Без індексу | A: порядок з умови `{instrumentalness, speechiness, explicit}` | B: `{explicit, speechiness, instrumentalness}` | **Обраний: `{explicit: 1, instrumentalness: 1, speechiness: 1}`** | C: обраний + `loudness` |
|---|---|---|---|---|---|
| winningPlan | `COLLSCAN` | `FETCH ← IXSCAN` | `FETCH ← IXSCAN` | `FETCH ← IXSCAN` | `FETCH ← IXSCAN` |
| totalKeysExamined | 0 | 16844 | 16921 | **16602** | 15417 |
| totalDocsExamined | 113999 | 16141 | 16141 | 16141 | 9324 |
| nReturned | 9324 | 9324 | 9324 | 9324 | 9324 |
| executionTimeMillis (медіана з 5) | 126 | 48 | 48 | 47 | 35 |

`instrumentalness` і `speechiness` у таблиці означають `audio_features.instrumentalness` і `audio_features.speechiness`. Повна назва обраного індексу: `explicit_1_audio_features.instrumentalness_1_audio_features.speechiness_1`.

Індекс використовується: план змінився з `COLLSCAN` на `FETCH ← IXSCAN` з цим `indexName`, в `indexBounds` видно `explicit: [false, false]`, `instrumentalness: (0.5, inf]`, `speechiness: [-inf, 0.1)`, кількість переглянутих документів упала з 113999 до 16141, а медіанний час — з 126 до 47 мс.

Чому саме такий порядок полів:

- **E — `explicit` першим.** Це умова рівності, тому за ESR вона стоїть на початку (в умові вона перелічена останньою). Такий індекс також підходить для запитів тільки за `explicit` (префікс індексу).
- **R — серед діапазонів селективніший першим.** `instrumentalness > 0.5` залишає 18382 документи з `explicit: false`, а `speechiness < 0.1` — 86342. Перший діапазон визначає, яку частину індексу доведеться пройти, тому `instrumentalness` іде раніше.
- **Чесний результат вимірювання: різниця між порядками тут невелика** (16602 проти 16844 і 16921 ключів, а медіанний час 47, 48 і 48 мс — у межах шуму вимірювання). Причини дві: `explicit: false` охоплює 91% колекції, тож рівність майже нічого не відсікає, а MongoDB перевіряє межі всіх полів індексу під час сканування і перестрибує невідповідні ключі, тому навіть невдалий порядок не дає повного проходу діапазону. Головний виграш дає сам індекс (113999 → 16141 документів), а ESR-порядок — найменшу кількість ключів із трьох варіантів.
- **Чому `totalDocsExamined` (16141) більше за `nReturned` (9324).** `loudness` не входить в індекс, тому ця умова перевіряється вже після читання документа (`FETCH` з фільтром). Варіант C із `loudness` четвертим полем це підтверджує: `totalDocsExamined` = `nReturned` = 9324. В умові індекс заданий за трьома полями, тому C я лише виміряв і видалив, але в реальному проєкті додав би `loudness` в індекс.

### Завдання 3.3. Чи є `find({ track_genre: "pop", popularity: { $gte: 70 } })` покривним запитом?

**Ні, у тому вигляді, як він записаний, запит не покривний.** Індекс із 3.1 (`{ track_genre: 1, popularity: -1, "audio_features.danceability": 1 }`) повністю підходить для фільтра: обидва поля утворюють префікс індексу, межі точні (`track_genre: ["pop","pop"]`, `popularity: [inf, 70]`), і сервер переглядає рівно 317 ключів для 317 результатів. Але запит без проєкції повертає документ цілком, а `track_name`, `artists`, `album_name`, `audio_features` (крім `danceability`), `_id` тощо в індексі відсутні. Тому після `IXSCAN` обов'язково йде `FETCH`.

Умови покривного запиту з конспекту: (1) усі поля фільтра в індексі — виконано; (2) усі поля проєкції в індексі — не виконано, проєкції немає; (3) `_id` виключено — не виконано; (4) індексовані поля не масиви — виконано (`isMultiKey: false`).

Перевірка через `explain("executionStats")`:

| Варіант | winningPlan | totalKeysExamined | totalDocsExamined | Покривний? |
|---|---|---|---|---|
| а) як в умові, без проєкції | `FETCH ← IXSCAN` | 317 | 317 | ні |
| б) `{ _id: 0, track_genre: 1, popularity: 1 }` | `PROJECTION_COVERED ← IXSCAN` | 317 | **0** | **так** |
| в) `{ track_genre: 1, popularity: 1 }` (з `_id`) | `PROJECTION_SIMPLE ← FETCH ← IXSCAN` | 317 | 317 | ні, `_id` немає в індексі |
| г) `{ _id: 0, track_name: 1, popularity: 1 }` | `PROJECTION_SIMPLE ← FETCH ← IXSCAN` | 317 | 317 | ні, `track_name` немає в індексі |
| ґ) `{ _id: 0, popularity: 1, "audio_features.danceability": 1 }` | `PROJECTION_DEFAULT ← IXSCAN` | 317 | **0** | так |

Висновки:

- Запит стає покривним лише з проєкцією, у якій є тільки поля індексу і явно виключено `_id` (варіант б). Тоді `totalDocsExamined: 0` і стадія `PROJECTION_COVERED`: результат збирається з ключів індексу, документи не читаються.
- Варіант в показує, що достатньо забути `_id: 0`: `_id` повертається за замовчуванням, його немає в індексі, і з'являється `FETCH` на всі 317 документів.
- Варіант ґ я перевірив окремо: вкладене поле `audio_features.danceability` теж може покрити запит (`totalDocsExamined: 0`), бо індекс побудований саме на цьому шляху і не є multikey. У конспекті сказано, що запит не повинен звертатися до вбудованих документів безпосередньо. Я розумію це як заборону на звернення до об'єкта `audio_features` цілком (такий об'єкт індекс відновити не може), а не до окремого проіндексованого поля в ньому. Стадія тут `PROJECTION_DEFAULT`, а не `PROJECTION_COVERED`, тож надійна ознака покриття — саме `totalDocsExamined: 0` і відсутність `FETCH`.
- Якби в індексі було поле-масив (наприклад, `artists`), індекс став би multikey, і покриття було б неможливим.

---

## Відхилення від умови

1. **`scripts/01_load_data.py`: два пробіли в f-рядках.** В умові (і в HTML-коді сторінки) рядки мають вигляд `f"Завантажуємо{len(df)} треків..."` і `f"Завантажено документів:{...}"`, через що вивід склеювався: `Завантажуємо114000`. Я додав по одному пробілу. Логіка скрипта не змінилася; невикористаний `import ast` залишив, як в умові.
2. **Додаткові файли, яких немає в структурі з умови:** `queries/part1_schema.js` (перевірки типів і приклади, на які спираються відповіді частини 1), `scripts/verify_pandas.py` (незалежна перевірка частини 2), `outputs/` (збережений вивід), `.env.example` (шаблон без секретів).
3. **Частина 3: додаткові індекси для порівняння.** Крім індексів, які вимагає умова, скрипт тимчасово створює альтернативні варіанти (A, B, C), знімає для них `explain()` і одразу видаляє. Після завершення в колекції залишаються тільки `_id_`, індекс 3.1 і індекс 3.2.
4. **Інтерпретація «треку» в частині 2.** Умова не уточнює, як рахувати трек, що є в кількох жанрах. Мої рішення та їх вплив на числа описані в розділі «Як я враховую дублікати» і в кожному завданні.
