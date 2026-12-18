// queries/part2_queries.js
// Запуск: mongosh "$MONGO_URI" --quiet --file queries/part2_queries.js
// Автор: Mykyta Oliinyk

db = db.getSiblingDB("spotify");

// ---------- допоміжні функції для виводу ----------
function header(title) {
  print("\n" + "=".repeat(78));
  print(title);
  print("=".repeat(78));
}

function cut(value, width) {
  const s = String(value);
  return s.length > width ? s.slice(0, width - 1) + "…" : s.padEnd(width);
}

function printTable(rows, columns) {
  print(columns.map(c => cut(c.title, c.width)).join(" "));
  print(columns.map(c => "-".repeat(c.width)).join(" "));
  rows.forEach(r => print(columns.map(c => cut(c.get(r), c.width)).join(" ")));
}

// Один і той самий track_id може бути в кількох жанрах (окремий документ на кожен жанр).
// Тому для "списку треків" групую документи за track_id, а жанри збираю в масив.
function uniqueTracks(filter, extraFields) {
  const group = {
    _id: "$track_id",
    track_name: { $first: "$track_name" },
    artists: { $first: "$artists" },
    popularity: { $max: "$popularity" },
    genres: { $addToSet: "$track_genre" }
  };
  Object.assign(group, extraFields);
  return db.tracks.aggregate([
    { $match: filter },
    { $group: group },
    { $addFields: { genres: { $sortArray: { input: "$genres", sortBy: 1 } } } },
    { $sort: { popularity: -1, _id: 1 } }
  ]).toArray();
}

// =============================================================================
// Завдання 1. Треки для вечірки
// danceability > 0.7, energy > 0.7, тривалість 180000–300000 мс (межі включно)
// =============================================================================
header("Завдання 1. Треки для вечірки");

const partyFilter = {
  "audio_features.danceability": { $gt: 0.7 },
  "audio_features.energy": { $gt: 0.7 },
  duration_ms: { $gte: 180000, $lte: 300000 }
};

// Основний запит: фільтр за вкладеними полями + проєкція
const partyCursor = db.tracks.find(partyFilter, {
  _id: 0,
  track_id: 1,
  track_name: 1,
  artists: 1,
  track_genre: 1,
  popularity: 1,
  duration_ms: 1,
  "audio_features.danceability": 1,
  "audio_features.energy": 1
}).sort({ popularity: -1, track_id: 1, track_genre: 1 });

const partyDocs = db.tracks.countDocuments(partyFilter);
const partyUnique = uniqueTracks(partyFilter, {
  duration_ms: { $first: "$duration_ms" },
  danceability: { $first: "$audio_features.danceability" },
  energy: { $first: "$audio_features.energy" }
});

print("Документів, що відповідають фільтру:     " + partyDocs);
print("Унікальних треків (distinct track_id):   " + db.tracks.distinct("track_id", partyFilter).length);
print("Унікальних треків (після $group):        " + partyUnique.length);
print("Треків, що трапляються в кількох жанрах: " + partyUnique.filter(t => t.genres.length > 1).length);

print("\nПерші 3 документи з find() (сирий вигляд):");
partyCursor.limit(3).forEach(d => printjson(d));

print("\nТоп-10 унікальних треків за популярністю:");
printTable(partyUnique.slice(0, 10), [
  { title: "track_name", width: 30, get: r => r.track_name },
  { title: "artists", width: 26, get: r => r.artists.join(", ") },
  { title: "pop", width: 4, get: r => r.popularity },
  { title: "dur_ms", width: 7, get: r => r.duration_ms },
  { title: "dance", width: 6, get: r => r.danceability },
  { title: "energy", width: 6, get: r => r.energy },
  { title: "genres", width: 30, get: r => r.genres.join(", ") }
]);

// Контроль меж: жоден результат не виходить за умову
const partyCheck = db.tracks.aggregate([
  { $match: partyFilter },
  { $group: {
      _id: null,
      min_dance: { $min: "$audio_features.danceability" },
      min_energy: { $min: "$audio_features.energy" },
      min_dur: { $min: "$duration_ms" },
      max_dur: { $max: "$duration_ms" },
      at_180000: { $sum: { $cond: [{ $eq: ["$duration_ms", 180000] }, 1, 0] } },
      at_300000: { $sum: { $cond: [{ $eq: ["$duration_ms", 300000] }, 1, 0] } }
  } },
  { $project: { _id: 0 } }
]).toArray()[0];
print("\nКонтроль меж у результаті:");
printjson(partyCheck);

// =============================================================================
// Завдання 2. Виконавці, у яких усі треки популярні
// мінімум 3 унікальні треки і мінімальна популярність >= 60
// =============================================================================
header("Завдання 2. Виконавці, у яких усі треки популярні");

const artistsPipeline = [
  // Масив виконавців → окремий документ на кожного виконавця треку
  { $unwind: "$artists" },
  // Один запис на пару (виконавець, трек): прибираю дублі того самого треку в різних жанрах.
  // Якщо популярність дубля відрізняється, беру мінімальну (умова "усі треки популярні").
  { $group: {
      _id: { artist: "$artists", track_id: "$track_id" },
      popularity: { $min: "$popularity" }
  } },
  // Агрегати по виконавцю
  { $group: {
      _id: "$_id.artist",
      track_count: { $sum: 1 },
      min_popularity: { $min: "$popularity" },
      avg_popularity: { $avg: "$popularity" }
  } },
  { $match: { track_count: { $gte: 3 }, min_popularity: { $gte: 60 } } },
  // Топ: за середньою популярністю, далі мінімальна, кількість треків, ім'я
  { $sort: { avg_popularity: -1, min_popularity: -1, track_count: -1, _id: 1 } }
];

const allPopularArtists = db.tracks.aggregate(artistsPipeline).toArray();
print("Виконавців, що відповідають умові: " + allPopularArtists.length);

const top20 = db.tracks.aggregate(artistsPipeline.concat([
  { $limit: 20 },
  { $project: {
      _id: 0,
      artist: "$_id",
      track_count: "$track_count",
      min_popularity: "$min_popularity",
      avg_popularity: { $round: ["$avg_popularity", 1] }
  } }
])).toArray();

print("\nТоп-20 виконавців:");
printTable(top20.map((r, i) => Object.assign({ rank: i + 1 }, r)), [
  { title: "#", width: 3, get: r => r.rank },
  { title: "artist", width: 28, get: r => r.artist },
  { title: "track_count", width: 11, get: r => r.track_count },
  { title: "min_popularity", width: 14, get: r => r.min_popularity },
  { title: "avg_popularity", width: 14, get: r => r.avg_popularity.toFixed(1) }
]);
print("\nПерший документ результату (як його повертає pipeline):");
printjson(top20[0]);

// Перевірка на прикладі лідера: скільки документів і скільки унікальних треків
const leader = top20[0].artist;
print("\nТреки виконавця " + leader + " (документи згруповано за track_id):");
db.tracks.aggregate([
  { $match: { artists: leader } },
  { $group: {
      _id: "$track_id",
      track_name: { $first: "$track_name" },
      popularity: { $min: "$popularity" },
      docs: { $sum: 1 },
      genres: { $addToSet: "$track_genre" }
  } },
  { $sort: { popularity: -1, _id: 1 } }
]).forEach(t => print("  " + t.track_name.padEnd(26) + " popularity=" + t.popularity +
  "  документів=" + t.docs + "  жанри=" + t.genres.sort().join(", ")));

// Для порівняння: наївний підрахунок без прибирання дублів між жанрами
const naiveCount = db.tracks.aggregate([
  { $unwind: "$artists" },
  { $group: { _id: "$artists", n: { $sum: 1 }, min_p: { $min: "$popularity" } } },
  { $match: { n: { $gte: 3 }, min_p: { $gte: 60 } } },
  { $count: "artists" }
]).toArray()[0].artists;
print("\nДля порівняння: якщо рахувати документи, а не унікальні треки, виконавців було б " + naiveCount);

// Альтернативне визначення "трека": однакова назва в одного виконавця = один трек
// (сингл і альбомна версія мають різні track_id)
const byName = db.tracks.aggregate([
  { $unwind: "$artists" },
  { $group: { _id: { artist: "$artists", name: { $toLower: "$track_name" } }, popularity: { $min: "$popularity" } } },
  { $group: { _id: "$_id.artist", n: { $sum: 1 }, min_p: { $min: "$popularity" }, avg_p: { $avg: "$popularity" } } },
  { $match: { n: { $gte: 3 }, min_p: { $gte: 60 } } },
  { $sort: { avg_p: -1, min_p: -1, n: -1, _id: 1 } }
]).toArray();
const byNameSet = new Set(byName.map(a => a._id));
print("Якщо вважати треком назву (без урахування регістру), виконавців було б " + byName.length +
  "; з поточного топ-20 випали б: " + top20.filter(a => !byNameSet.has(a.artist)).map(a => a.artist).join(", "));

// =============================================================================
// Завдання 3. Нетипові треки (tempo > avg + 2 * stdDevPop у межах жанру)
// =============================================================================
header("Завдання 3. Нетипові треки");

const outliers = db.tracks.aggregate([
  // 1. Один запис на пару (жанр, трек): у сирих даних є повністю однакові рядки в тому самому жанрі
  { $group: {
      _id: { genre: "$track_genre", track_id: "$track_id" },
      doc_id: { $min: "$_id" },
      track_name: { $first: "$track_name" },
      popularity: { $first: "$popularity" },
      artists: { $first: "$artists" },
      tempo: { $first: "$audio_features.tempo" }
  } },
  // 2. Статистика по жанру + всі треки жанру в масиві
  { $group: {
      _id: "$_id.genre",
      avg_tempo: { $avg: "$tempo" },
      std_tempo: { $stdDevPop: "$tempo" },
      tracks: { $push: {
        _id: "$doc_id",
        track_name: "$track_name",
        popularity: "$popularity",
        artists: "$artists",
        tempo: "$tempo"
      } }
  } },
  // 3. Поріг рахую з неокругленими значеннями
  { $addFields: { threshold: { $add: ["$avg_tempo", { $multiply: [2, "$std_tempo"] }] } } },
  // 4. Залишаю тільки треки вище порогу, формую вихідний документ
  { $project: {
      _id: 0,
      avg_tempo: { $round: ["$avg_tempo", 1] },
      genre: "$_id",
      outlier_threshold: { $round: ["$threshold", 1] },
      outlier_tracks: {
        $map: {
          input: {
            $sortArray: {
              input: { $filter: { input: "$tracks", as: "t", cond: { $gt: ["$$t.tempo", "$threshold"] } } },
              sortBy: { tempo: -1, track_name: 1, _id: 1 }
            }
          },
          as: "t",
          in: {
            _id: "$$t._id",
            track_name: "$$t.track_name",
            popularity: "$$t.popularity",
            artists: "$$t.artists",
            audio_features: { tempo: "$$t.tempo" }
          }
        }
      }
  } },
  { $sort: { genre: 1 } }
]).toArray();

const withOutliers = outliers.filter(g => g.outlier_tracks.length > 0);
const totalOutliers = withOutliers.reduce((s, g) => s + g.outlier_tracks.length, 0);
print("Жанрів усього:                 " + outliers.length);
print("Жанрів із нетиповими треками:  " + withOutliers.length);
print("Жанри без нетипових треків:    " + outliers.filter(g => g.outlier_tracks.length === 0).map(g => g.genre).join(", "));
print("Нетипових треків усього:       " + totalOutliers);

// Чому в деяких жанрах немає нетипових треків: максимальний темп не перевищує поріг
outliers.filter(g => g.outlier_tracks.length === 0).forEach(g => {
  const maxTempo = db.tracks.find({ track_genre: g.genre }, { _id: 0, "audio_features.tempo": 1 })
    .sort({ "audio_features.tempo": -1 }).limit(1).toArray()[0].audio_features.tempo;
  const slow = db.tracks.countDocuments({ track_genre: g.genre, "audio_features.tempo": { $gt: 0, $lt: 100 } });
  const fast = db.tracks.countDocuments({ track_genre: g.genre, "audio_features.tempo": { $gte: 160 } });
  print("  " + g.genre + ": avg_tempo=" + g.avg_tempo + ", outlier_threshold=" + g.outlier_threshold + ", max tempo=" + maxTempo +
    ", документів із tempo < 100: " + slow + ", із tempo >= 160: " + fast);
});
print("Документів із tempo = 0 (темп не визначено): " + db.tracks.countDocuments({ "audio_features.tempo": 0 }));

print("\nПриклад результату для жанру acoustic (повний документ):");
print(EJSON.stringify(withOutliers.find(g => g.genre === "acoustic"), null, 2, { relaxed: true }));

print("\nЗведення по всіх жанрах із нетиповими треками:");
printTable(withOutliers, [
  { title: "genre", width: 18, get: r => r.genre },
  { title: "avg_tempo", width: 9, get: r => r.avg_tempo },
  { title: "threshold", width: 9, get: r => r.outlier_threshold },
  { title: "outliers", width: 8, get: r => r.outlier_tracks.length },
  { title: "max_tempo", width: 9, get: r => r.outlier_tracks[0].audio_features.tempo },
  { title: "fastest_track", width: 30, get: r => r.outlier_tracks[0].track_name }
]);

// =============================================================================
// Завдання 4. Треки для фонової роботи
// loudness < -10, speechiness < 0.1, instrumentalness > 0.5, explicit = false
// =============================================================================
header("Завдання 4. Треки для фонової роботи");

const workFilter = {
  "audio_features.loudness": { $lt: -10 },
  "audio_features.speechiness": { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
  explicit: false
};

const workCursor = db.tracks.find(workFilter, {
  _id: 0,
  track_id: 1,
  track_name: 1,
  artists: 1,
  track_genre: 1,
  popularity: 1,
  explicit: 1,
  "audio_features.loudness": 1,
  "audio_features.speechiness": 1,
  "audio_features.instrumentalness": 1
}).sort({ popularity: -1, track_id: 1, track_genre: 1 });

const workDocs = db.tracks.countDocuments(workFilter);
const workUnique = uniqueTracks(workFilter, {
  loudness: { $first: "$audio_features.loudness" },
  speechiness: { $first: "$audio_features.speechiness" },
  instrumentalness: { $first: "$audio_features.instrumentalness" }
});

print("Документів, що відповідають фільтру:     " + workDocs);
print("Унікальних треків (distinct track_id):   " + db.tracks.distinct("track_id", workFilter).length);
print("Унікальних треків (після $group):        " + workUnique.length);
print("Треків, що трапляються в кількох жанрах: " + workUnique.filter(t => t.genres.length > 1).length);
print("Explicit-треків серед документів з тими самими аудіоумовами: " +
  db.tracks.countDocuments(Object.assign({}, workFilter, { explicit: true })));

print("\nПерші 3 документи з find() (сирий вигляд):");
workCursor.limit(3).forEach(d => printjson(d));

print("\nТоп-10 унікальних треків за популярністю:");
printTable(workUnique.slice(0, 10), [
  { title: "track_name", width: 30, get: r => r.track_name },
  { title: "artists", width: 24, get: r => r.artists.join(", ") },
  { title: "pop", width: 4, get: r => r.popularity },
  { title: "loud", width: 7, get: r => r.loudness },
  { title: "speech", width: 6, get: r => r.speechiness },
  { title: "instr", width: 6, get: r => r.instrumentalness },
  { title: "genres", width: 28, get: r => r.genres.join(", ") }
]);

print("\nРозподіл документів за жанрами (топ-10):");
db.tracks.aggregate([
  { $match: workFilter },
  { $group: { _id: "$track_genre", docs: { $sum: 1 } } },
  { $sort: { docs: -1, _id: 1 } },
  { $limit: 10 }
]).forEach(g => print("  " + g._id.padEnd(18) + g.docs));
