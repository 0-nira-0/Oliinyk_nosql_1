// queries/part1_schema.js
// Перевірки схеми та приклади до теоретичних питань частини 1
// Запуск: mongosh "$MONGO_URI" --quiet --file queries/part1_schema.js
// Автор: Mykyta Oliinyk

db = db.getSiblingDB("spotify");

function header(title) {
  print("\n" + "=".repeat(78));
  print(title);
  print("=".repeat(78));
}

// -----------------------------------------------------------------------------
header("1. Колекції після завантаження та трансформації");
print("tracks_raw: " + db.tracks_raw.countDocuments());
print("tracks:     " + db.tracks.countDocuments());
print("Поля tracks_raw: " + Object.keys(db.tracks_raw.findOne()).join(", "));
print("Поля tracks:     " + Object.keys(db.tracks.findOne()).join(", "));
print("Поля audio_features: " + Object.keys(db.tracks.findOne().audio_features).join(", "));

// -----------------------------------------------------------------------------
header("2. Типи полів у tracks ($type по всій колекції)");
const audioFields = Object.keys(db.tracks.findOne().audio_features).map(k => "audio_features." + k);
["track_id", "track_name", "album_name", "popularity", "duration_ms", "explicit", "track_genre", "artists",
 "duration_sec", "popularity_tier", "audio_features"].concat(audioFields).forEach(f => {
  const types = db.tracks.aggregate([
    { $group: { _id: { $type: "$" + f }, n: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray().map(t => t._id + ":" + t.n).join(", ");
  print("  " + f.padEnd(32) + types);
});

print("\nРозподіл popularity_tier:");
db.tracks.aggregate([
  { $group: { _id: "$popularity_tier", n: { $sum: 1 }, min_p: { $min: "$popularity" }, max_p: { $max: "$popularity" } } },
  { $sort: { min_p: -1 } }
]).forEach(t => print("  " + t._id.padEnd(8) + " docs=" + t.n + "  popularity " + t.min_p + "–" + t.max_p));

// -----------------------------------------------------------------------------
header("3. Дублікати треків між жанрами");
const dup = db.tracks.aggregate([
  { $group: { _id: "$track_id", docs: { $sum: 1 }, genres: { $addToSet: "$track_genre" } } },
  { $group: {
      _id: null,
      unique_tracks: { $sum: 1 },
      in_several_genres: { $sum: { $cond: [{ $gt: [{ $size: "$genres" }, 1] }, 1, 0] } },
      same_genre_repeats: { $sum: { $subtract: ["$docs", { $size: "$genres" }] } },
      max_docs_per_track: { $max: "$docs" }
  } },
  { $project: { _id: 0 } }
]).toArray()[0];
printjson(dup);

// -----------------------------------------------------------------------------
header("4. audio_features як вкладений об'єкт");

// Перевага: одна проєкція повертає весь блок характеристик
print("Проєкція { track_name: 1, audio_features: 1 }:");
printjson(db.tracks.findOne({ track_name: "Believer", track_genre: "rock" }, { _id: 0, track_name: 1, audio_features: 1 }));

// Перевага: можна обробити всі характеристики узагальнено, не перелічуючи їх
print("\nСередні значення всіх audio_features за popularity_tier (через $objectToArray):");
db.tracks.aggregate([
  { $project: { popularity_tier: 1, f: { $objectToArray: "$audio_features" } } },
  { $unwind: "$f" },
  { $match: { "f.k": { $in: ["danceability", "energy", "valence", "acousticness", "instrumentalness"] } } },
  { $group: { _id: { tier: "$popularity_tier", feature: "$f.k" }, avg: { $avg: "$f.v" } } },
  { $group: { _id: "$_id.tier", features: { $push: { k: "$_id.feature", v: { $round: ["$avg", 3] } } } } },
  { $project: { _id: 0, tier: "$_id", features: { $arrayToObject: { $sortArray: { input: "$features", sortBy: { k: 1 } } } } } },
  { $sort: { tier: 1 } }
]).forEach(d => printjson(d));

// Проблема: порівняння з вкладеним документом цілком вимагає точного збігу всього об'єкта
const sample = db.tracks.findOne({ track_name: "Believer", track_genre: "rock" });
print("\nПошук за частиною вкладеного документа { audio_features: { danceability: " + sample.audio_features.danceability + " } }: " +
  db.tracks.countDocuments({ audio_features: { danceability: sample.audio_features.danceability } }));
print("Пошук через dot notation { 'audio_features.danceability': " + sample.audio_features.danceability + " }: " +
  db.tracks.countDocuments({ "audio_features.danceability": sample.audio_features.danceability }));

// -----------------------------------------------------------------------------
header("5. artists як масив");
print("Документів зі спільними треками (2+ виконавці): " + db.tracks.countDocuments({ "artists.1": { $exists: true } }));
print("Максимум виконавців в одному треку: " +
  db.tracks.aggregate([{ $group: { _id: null, m: { $max: { $size: "$artists" } } } }]).toArray()[0].m);

["Drake", "Queen"].forEach(name => {
  const regexCount = db.tracks_raw.countDocuments({ artists: { $regex: name } });
  const arrayCount = db.tracks.countDocuments({ artists: name });
  const extra = db.tracks_raw.distinct("artists", { artists: { $regex: name } })
    .filter(a => !a.split(";").includes(name));
  print("\n'" + name + "': regex по рядку в tracks_raw = " + regexCount + ", { artists: '" + name + "' } у tracks = " + arrayCount);
  print("  зайві збіги regex: " + extra.join(" | "));
});

print("\nСпільні треки Calvin Harris і Dua Lipa ($all):");
const duo = { artists: { $all: ["Calvin Harris", "Dua Lipa"] } };
print("  документів: " + db.tracks.countDocuments(duo) +
  ", унікальних track_id: " + db.tracks.distinct("track_id", duo).length);
db.tracks.distinct("track_name", duo).sort().forEach(n => print("  " + n));

// Індекс на масиві artists стає multikey; regex без якоря не дає точних меж індексу.
// Індекс тимчасовий: частина 3 працює з власним набором індексів.
db.tracks.createIndex({ artists: 1 });
function brief(exp) {
  const s = exp.executionStats;
  let st = exp.queryPlanner.winningPlan;
  st = st.queryPlan || st;
  const stages = [];
  let ix = null;
  while (st) { stages.push(st.stage); if (st.stage === "IXSCAN") ix = st; st = st.inputStage; }
  return stages.join(" <- ") + (ix ? "  isMultiKey=" + ix.isMultiKey + "  indexBounds=" + JSON.stringify(ix.indexBounds.artists) : "") +
    "  nReturned=" + s.nReturned + "  totalKeysExamined=" + s.totalKeysExamined + "  totalDocsExamined=" + s.totalDocsExamined;
}
print("\nexplain з тимчасовим індексом { artists: 1 }:");
print("  { artists: 'Drake' }:            " + brief(db.tracks.find({ artists: "Drake" }).explain("executionStats")));
print("  { artists: { $regex: 'Drake' } }: " + brief(db.tracks.find({ artists: { $regex: "Drake" } }).explain("executionStats")));
db.tracks.dropIndex({ artists: 1 });
