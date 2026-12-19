"""Compare projection options against sklearn reference implementations."""
import json

import numpy as np
from sklearn.decomposition import PCA
from sklearn.manifold import TSNE
from sklearn.metrics.pairwise import euclidean_distances

FEATS = ["tact", "strat", "decspace", "info", "history", "res", "spatial", "random",
         "prog", "conflict", "coop", "social", "construct", "explore", "goals",
         "react", "motor", "precision", "dynamic", "variety", "continuous", "timepressure"]

data = json.load(open("data/games.json", encoding="utf-8"))
ids = [g["id"] for g in data["games"]]
# В агрегате features — массив чисел в порядке FEATS (featureOrder).
X = np.array([g["features"] for g in data["games"]], dtype=float)
n = X.shape[0]
D22 = euclidean_distances(X) ** 2
idx = {g: i for i, g in enumerate(ids)}

PAIRS = [
    ("dota-2", "league-of-legends", 3),
    ("dark-souls", "sekiro", 4),
    ("chess", "go", 8),
    ("starcraft-2", "age-of-empires-2", 4),
    ("hearthstone", "mtg", 4),
    ("civ6", "eu4", 5),
    ("botw", "minecraft", 6),
    ("animal-crossing", "stardew-valley", 4),
    ("rocket-league", "fifa-23", 6),
    ("factorio", "rimworld", 8),
    ("overcooked-2", "left-4-dead-2", 12),
    ("disco-elysium", "papers-please", 12),
    ("portal-2", "the-witness", 10),
    ("pokemon-red", "slay-the-spire", 12),
    ("mafia", "among-us", 6),
    ("tetris", "celeste", 12),
]


def knn_order(D, k):
    return np.argsort(D, axis=1, kind="stable")[:, 1:k + 1]


def trustworthiness(D2D, Dsrc, k):
    src = knn_order(Dsrc, k)
    dst = knn_order(D2D, k)
    rank = np.argsort(np.argsort(Dsrc, axis=1, kind="stable"), axis=1)
    total = 0.0
    for i in range(n):
        for j in dst[i]:
            if j not in src[i]:
                total += max(rank[i, j] - k, 0)
    return 1.0 - (2.0 / (n * k * (2 * n - 3 * k - 1))) * total


def report(Y, name, verbose=False):
    D = euclidean_distances(Y) ** 2
    order = np.argsort(D, axis=1, kind="stable")
    print(f"== {name}  T5={trustworthiness(D, D22, 5):.4f}  T10={trustworthiness(D, D22, 10):.4f}")
    ok = 0
    for a, b, topn in PAIRS:
        ia, ib = idx[a], idx[b]
        rank = int(np.where(order[ia] == ib)[0][0])
        good = rank < topn
        ok += good
        if verbose or not good:
            print(f"   {'OK ' if good else 'BAD'} {a:22s} {b:22s} rank={rank + 1:3d} (want <{topn})")
    print(f"   sanity score {ok}/{len(PAIRS)}")
    return ok


pca = PCA(n_components=2, random_state=0).fit(X)
Ypca = pca.transform(X)
print("PCA explained variance ratio:", pca.explained_variance_ratio_.round(4))
report(Ypca, "PCA")

for method in ("exact", "barnes_hut"):
    for perp in (5, 10, 15, 20, 30):
        Y = TSNE(n_components=2, perplexity=perp, init="pca", learning_rate="auto",
                 method=method, random_state=0, max_iter=1000).fit_transform(X)
        report(Y, f"tSNE {method} perp={perp}")