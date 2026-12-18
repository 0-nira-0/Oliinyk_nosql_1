# scripts/verify_pandas.py
# Незалежна перевірка результатів частини 2 засобами pandas (без MongoDB).
# Запуск: python scripts/verify_pandas.py
# Автор: Mykyta Oliinyk
import pandas as pd

CSV_PATH = "dataset.csv"

df = pd.read_csv(CSV_PATH)
print(f"Рядків у CSV: {len(df)}; перша колонка: {df.columns[0]!r}")

# Та сама очистка, що й у 01_load_data.py
missing = df["artists"].isna() | df["track_name"].isna()
print(f"Рядків без artists або track_name: {missing.sum()}")
print(df.loc[missing, ["track_id", "artists", "album_name", "track_name", "track_genre"]].to_string())
d = df[~missing].copy()
d["artists_list"] = d["artists"].str.split(";").apply(lambda xs: [x.strip() for x in xs])

print(f"Документів після очистки: {len(d)}")
print(f"Унікальних track_id: {d['track_id'].nunique()}")
print(f"track_id у кількох жанрах: {(d.groupby('track_id')['track_genre'].nunique() > 1).sum()}")
print(f"Повних дублів (track_id, track_genre): {d.duplicated(['track_id', 'track_genre']).sum()}")
print(f"track_id з різною popularity в різних рядках: {(d.groupby('track_id')['popularity'].nunique() > 1).sum()}")

# ---------- Завдання 1 ----------
print("\n== Завдання 1. Треки для вечірки ==")
t1 = d[(d["danceability"] > 0.7) & (d["energy"] > 0.7)
       & (d["duration_ms"] >= 180000) & (d["duration_ms"] <= 300000)]
print(f"Документів: {len(t1)}; унікальних треків: {t1['track_id'].nunique()}")
top1 = (t1.groupby("track_id").agg(track_name=("track_name", "first"), popularity=("popularity", "max"))
          .reset_index().sort_values(["popularity", "track_id"], ascending=[False, True]).head(10))
for r in top1.itertuples():
    print(f"  {r.popularity:>3}  {r.track_name}")

# ---------- Завдання 2 ----------
print("\n== Завдання 2. Виконавці, у яких усі треки популярні ==")
e = d.explode("artists_list")
per_track = e.groupby(["artists_list", "track_id"])["popularity"].min().reset_index()
a = per_track.groupby("artists_list")["popularity"].agg(track_count="count", min_popularity="min", avg_popularity="mean")
a = a[(a["track_count"] >= 3) & (a["min_popularity"] >= 60)].reset_index()
a = a.sort_values(["avg_popularity", "min_popularity", "track_count", "artists_list"],
                  ascending=[False, False, False, True])
print(f"Виконавців, що відповідають умові: {len(a)}")
naive = e.groupby("artists_list")["popularity"].agg(["count", "min"])
print(f"Наївно (за документами): {((naive['count'] >= 3) & (naive['min'] >= 60)).sum()}")
e["name_key"] = e["track_name"].str.lower()
by_name = e.groupby(["artists_list", "name_key"])["popularity"].min().groupby("artists_list").agg(["count", "min"])
print(f"Якщо трек = назва без урахування регістру: {((by_name['count'] >= 3) & (by_name['min'] >= 60)).sum()}")
for i, r in enumerate(a.head(20).itertuples(), 1):
    print(f"  {i:>2}. {r.artists_list:<28} {r.track_count:>3} {r.min_popularity:>3} {round(r.avg_popularity, 1):>6}")

# ---------- Завдання 3 ----------
print("\n== Завдання 3. Нетипові треки ==")
g = d.drop_duplicates(["track_genre", "track_id"])
stats = g.groupby("track_genre")["tempo"].agg(avg="mean", std=lambda s: s.std(ddof=0))
stats["threshold"] = stats["avg"] + 2 * stats["std"]
m = g.merge(stats, left_on="track_genre", right_index=True)
out = m[m["tempo"] > m["threshold"]]
print(f"Жанрів: {len(stats)}; жанрів із нетиповими треками: {out['track_genre'].nunique()}")
print(f"Жанри без нетипових треків: {', '.join(sorted(set(stats.index) - set(out['track_genre'])))}")
print(f"Нетипових треків усього: {len(out)}")
ac = stats.loc["acoustic"]
print(f"acoustic: avg_tempo={round(ac['avg'], 1)} outlier_threshold={round(ac['threshold'], 1)} "
      f"outliers={(out['track_genre'] == 'acoustic').sum()}")
print("Перші 5 жанрів за алфавітом:")
for genre in sorted(out["track_genre"].unique())[:5]:
    s = stats.loc[genre]
    print(f"  {genre:<14} avg={round(s['avg'], 1):>6} thr={round(s['threshold'], 1):>6} n={(out['track_genre'] == genre).sum()}")

# ---------- Завдання 4 ----------
print("\n== Завдання 4. Треки для фонової роботи ==")
t4 = d[(d["loudness"] < -10) & (d["speechiness"] < 0.1)
       & (d["instrumentalness"] > 0.5) & (~d["explicit"])]
print(f"Документів: {len(t4)}; унікальних треків: {t4['track_id'].nunique()}")
print(f"Explicit-документів з тими самими аудіоумовами: "
      f"{((d['loudness'] < -10) & (d['speechiness'] < 0.1) & (d['instrumentalness'] > 0.5) & d['explicit']).sum()}")
