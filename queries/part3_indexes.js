// queries/part3_indexes.js
// Запуск: mongosh "$MONGO_URI" --quiet --file queries/part3_indexes.js
// Автор: Mykyta Oliinyk

db = db.getSiblingDB("spotify");

// ---------- допоміжні функції ----------
function header(title) {
  print("\n" + "=".repeat(78));
  print(title);
  print("=".repeat(78));
}

// План з explain() у класичному форматі (у нових версіях може бути вкладений у queryPlan)
function rootPlan(plan) {
  return plan.queryPlan ? plan.queryPlan : plan;
}

// Ланцюжок стадій від кореня до листа: FETCH <- IXSCAN
function stageChain(node) {
  const parts = [];
  let cur = node;
  while (cur) {
    parts.push(cur.stage);
    cur = cur.inputStage || (cur.inputStages ? cur.inputStages[0] : null);
  }
  return parts.join(" <- ");
}

function findStage(node, name) {
  let cur = node;
  while (cur) {
    if (cur.stage === name) return cur;
    cur = cur.inputStage || (cur.inputStages ? cur.inputStages[0] : null);
  }
  return null;
}

// Ключові поля explain("executionStats").
// Запит виконую RUNS разів: плани й лічильники однакові, а час беру як медіану,
// бо одиничні виміри в межах десятків мілісекунд дуже шумні.
const RUNS = 5;
function report(title, explainFn) {
  const times = [];
  let exp;
  for (let i = 0; i < RUNS; i++) {
    exp = explainFn();
    times.push(exp.executionStats.executionTimeMillis);
  }
  const median = times.slice().sort((a, b) => a - b)[Math.floor(RUNS / 2)];
  const plan = rootPlan(exp.queryPlanner.winningPlan);
  const s = exp.executionStats;
  const ix = findStage(plan, "IXSCAN");
  print("\n--- " + title + " ---");
  print("winningPlan:          " + stageChain(plan));
  print("indexName:            " + (ix ? ix.indexName : "-"));
  if (ix) {
    print("keyPattern:           " + JSON.stringify(ix.keyPattern));
    print("indexBounds:          " + JSON.stringify(ix.indexBounds));
    print("isMultiKey:           " + ix.isMultiKey);
  }
  print("SORT у плані:         " + (findStage(plan, "SORT") ? "так (сортування в пам'яті)" : "ні"));
  print("rejectedPlans:        " + exp.queryPlanner.rejectedPlans.length);
  print("nReturned:            " + s.nReturned);
  print("totalKeysExamined:    " + s.totalKeysExamined);
  print("totalDocsExamined:    " + s.totalDocsExamined);
  print("executionTimeMillis:  " + median + "  (медіана з " + RUNS + " запусків: " + times.join(", ") + ")");
  print("executionStages:");
  let cur = s.executionStages;
  let depth = 0;
  while (cur) {
    const extra = [];
    if (cur.keysExamined !== undefined) extra.push("keysExamined=" + cur.keysExamined);
    if (cur.docsExamined !== undefined) extra.push("docsExamined=" + cur.docsExamined);
    if (cur.totalDataSizeSorted !== undefined) extra.push("totalDataSizeSorted=" + cur.totalDataSizeSorted);
    if (cur.usedDisk !== undefined) extra.push("usedDisk=" + cur.usedDisk);
    print("  " + " ".repeat(depth * 2) + cur.stage + "  nReturned=" + cur.nReturned + (extra.length ? "  " + extra.join("  ") : ""));
    cur = cur.inputStage || (cur.inputStages ? cur.inputStages[0] : null);
    depth++;
  }
}

function listIndexes() {
  print("Індекси колекції tracks: " + JSON.stringify(db.tracks.getIndexes().map(i => i.name)));
}

// Ідемпотентний старт: прибираю всі індекси, крім _id
db.tracks.dropIndexes();
print("Документів у tracks: " + db.tracks.countDocuments());
listIndexes();

// =============================================================================
// Завдання 3.1. Аналіз запиту та індексація
// =============================================================================
header("Завдання 3.1. find({track_genre: 'pop', danceability >= 0.7}).sort({popularity: -1})");

const q1 = { track_genre: "pop", "audio_features.danceability": { $gte: 0.7 } };
const s1 = { popularity: -1 };

print("Документів у результаті: " + db.tracks.find(q1).sort(s1).toArray().length);

// 1) Без індексів
report("3.1 ДО: без індексу", () => db.tracks.find(q1).sort(s1).explain("executionStats"));

// 2) Порядок полів як в умові запиту (рівність, діапазон, сортування) — для порівняння
db.tracks.createIndex({ track_genre: 1, "audio_features.danceability": 1, popularity: -1 });
report("3.1 Варіант A: {track_genre, danceability, popularity} (E-R-S)",
  () => db.tracks.find(q1).sort(s1).explain("executionStats"));
// Типовий сценарій "топ-N": з limit різниця між порядками полів стає помітною
report("3.1 Варіант A + limit(10)",
  () => db.tracks.find(q1).sort(s1).limit(10).explain("executionStats"));
db.tracks.dropIndex({ track_genre: 1, "audio_features.danceability": 1, popularity: -1 });

// 3) Правило ESR: Equality → Sort → Range. Цей індекс залишаю
db.tracks.createIndex({ track_genre: 1, popularity: -1, "audio_features.danceability": 1 });
report("3.1 ПІСЛЯ: {track_genre, popularity, danceability} (E-S-R)",
  () => db.tracks.find(q1).sort(s1).explain("executionStats"));
report("3.1 ПІСЛЯ + limit(10)",
  () => db.tracks.find(q1).sort(s1).limit(10).explain("executionStats"));
listIndexes();

// =============================================================================
// Завдання 3.2. Індекс для пошуку музики для роботи
// =============================================================================
header("Завдання 3.2. Індекс за instrumentalness, speechiness, explicit");

// Запит із завдання 4 частини 2
const q2 = {
  "audio_features.loudness": { $lt: -10 },
  "audio_features.speechiness": { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
  explicit: false
};

// Селективність окремих умов — від неї залежить порядок діапазонних полів в індексі
print("Селективність умов (документів із " + db.tracks.countDocuments() + "):");
print("  explicit: false                            " + db.tracks.countDocuments({ explicit: false }));
print("  instrumentalness > 0.5                     " + db.tracks.countDocuments({ "audio_features.instrumentalness": { $gt: 0.5 } }));
print("  speechiness < 0.1                          " + db.tracks.countDocuments({ "audio_features.speechiness": { $lt: 0.1 } }));
print("  explicit: false AND instrumentalness > 0.5 " + db.tracks.countDocuments({ explicit: false, "audio_features.instrumentalness": { $gt: 0.5 } }));
print("  explicit: false AND speechiness < 0.1      " + db.tracks.countDocuments({ explicit: false, "audio_features.speechiness": { $lt: 0.1 } }));
print("Документів у результаті: " + db.tracks.countDocuments(q2));

report("3.2 ДО: без індексу на ці поля", () => db.tracks.find(q2).explain("executionStats"));

// Порядок полів, як він перелічений в умові, — для порівняння
db.tracks.createIndex({ "audio_features.instrumentalness": 1, "audio_features.speechiness": 1, explicit: 1 });
report("3.2 Варіант A: {instrumentalness, speechiness, explicit}",
  () => db.tracks.find(q2).explain("executionStats"));
db.tracks.dropIndex({ "audio_features.instrumentalness": 1, "audio_features.speechiness": 1, explicit: 1 });

// Рівність першою, але менш селективний діапазон (speechiness) перед селективнішим
db.tracks.createIndex({ explicit: 1, "audio_features.speechiness": 1, "audio_features.instrumentalness": 1 });
report("3.2 Варіант B: {explicit, speechiness, instrumentalness}",
  () => db.tracks.find(q2).explain("executionStats"));
db.tracks.dropIndex({ explicit: 1, "audio_features.speechiness": 1, "audio_features.instrumentalness": 1 });

// Додатковий експеримент: loudness четвертим полем (в умові його немає, тому індекс не залишаю)
db.tracks.createIndex({ explicit: 1, "audio_features.instrumentalness": 1, "audio_features.speechiness": 1, "audio_features.loudness": 1 });
report("3.2 Варіант C: {explicit, instrumentalness, speechiness, loudness}",
  () => db.tracks.find(q2).explain("executionStats"));
db.tracks.dropIndex({ explicit: 1, "audio_features.instrumentalness": 1, "audio_features.speechiness": 1, "audio_features.loudness": 1 });

// ESR: спочатку рівність (explicit), далі діапазони — селективніший першим. Цей індекс залишаю
db.tracks.createIndex({ explicit: 1, "audio_features.instrumentalness": 1, "audio_features.speechiness": 1 });
report("3.2 ПІСЛЯ: {explicit, instrumentalness, speechiness}",
  () => db.tracks.find(q2).explain("executionStats"));
listIndexes();

// =============================================================================
// Завдання 3.3. Покривний запит (covered query)
// Індекс із завдання 3.1: { track_genre: 1, popularity: -1, "audio_features.danceability": 1 }
// =============================================================================
header("Завдання 3.3. find({track_genre: 'pop', popularity: {$gte: 70}})");

const q3 = { track_genre: "pop", popularity: { $gte: 70 } };
print("Документів у результаті: " + db.tracks.countDocuments(q3));

// а) Запит з умови: без проєкції повертаються цілі документи
report("3.3 а) без проєкції (як в умові)", () => db.tracks.find(q3).explain("executionStats"));

// б) Проєкція лише індексованих полів, _id виключено
report("3.3 б) проєкція { _id: 0, track_genre: 1, popularity: 1 }",
  () => db.tracks.find(q3, { _id: 0, track_genre: 1, popularity: 1 }).explain("executionStats"));

// в) Ті самі поля, але _id не виключено
report("3.3 в) проєкція { track_genre: 1, popularity: 1 } (з _id)",
  () => db.tracks.find(q3, { track_genre: 1, popularity: 1 }).explain("executionStats"));

// г) Поле поза індексом у проєкції
report("3.3 г) проєкція { _id: 0, track_name: 1, popularity: 1 }",
  () => db.tracks.find(q3, { _id: 0, track_name: 1, popularity: 1 }).explain("executionStats"));

// ґ) Вкладене поле, яке є в індексі
report("3.3 ґ) проєкція { _id: 0, popularity: 1, 'audio_features.danceability': 1 }",
  () => db.tracks.find(q3, { _id: 0, popularity: 1, "audio_features.danceability": 1 }).explain("executionStats"));

print("\nПриклад результату покривного запиту б):");
db.tracks.find(q3, { _id: 0, track_genre: 1, popularity: 1 }).limit(3).forEach(d => printjson(d));

print("");
listIndexes();
