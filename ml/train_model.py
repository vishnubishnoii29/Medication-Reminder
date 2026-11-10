"""Train the missed-dose risk model and export it for the Node server.

The model is a small random forest over three features: mean past adherence rate, hour of day
(user's local time) and weekday (Monday = 0). It is trained here, in Python, and exported as plain
JSON (`server/ml/missed_dose_model.json`). The Node server evaluates the trees itself, so no
Python service has to run in production.

    python ml/train_model.py                     # synthetic data
    python ml/train_model.py --csv adherence.csv # real logs from server/scripts/export-adherence.js
    python ml/train_model.py --write-fixtures    # also refresh the parity fixtures used by Jest
"""
import argparse
import csv
import json
import os
from datetime import datetime

import numpy as np
from sklearn.ensemble import RandomForestClassifier

MIN_REAL_ROWS = 200
FEATURES = ['avg_rate', 'hour', 'weekday']

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_MODEL_PATH = os.path.join(ROOT, 'server', 'ml', 'missed_dose_model.json')
DEFAULT_FIXTURE_PATH = os.path.join(ROOT, 'server', 'tests', 'fixtures', 'model-parity.json')

# Small on purpose: the exported JSON stays around 100 kB and the Node server can evaluate it
# in microseconds. Shallow trees also give smoother probabilities on noisy labels.
FOREST = dict(n_estimators=25, max_depth=6, min_samples_leaf=10, random_state=42)


def load_csv(path):
    with open(path, newline='') as f:
        rows = [(float(r['avg_rate']), int(r['hour']), int(r['weekday']), int(r['missed']))
                for r in csv.DictReader(f)]
    if not rows:
        return None
    a = np.array(rows)
    return a[:, :3], a[:, 3].astype(int)


def synthetic_data():
    print("Generating synthetic data for training...")
    rng = np.random.RandomState(42)
    n_samples = 1000

    past_rates = rng.uniform(0.5, 1.0, n_samples)   # mean past adherence
    hours = rng.randint(0, 24, n_samples)           # hour of day
    days = rng.randint(0, 7, n_samples)             # 0 = Monday ... 6 = Sunday

    # Made-up rule the labels follow: misses grow as adherence falls, at night and on weekends
    prob = 1 - past_rates
    prob = prob + np.where((hours >= 22) | (hours <= 4), 0.2, 0.0)
    prob = prob + np.where(days >= 5, 0.1, 0.0)
    prob = np.clip(prob, 0, 1)
    missed = (rng.uniform(0, 1, n_samples) < prob).astype(int)

    return np.column_stack((past_rates, hours, days)), missed


def export_forest(model, meta):
    """Plain-data copy of the fitted forest: what the Node evaluator needs and nothing else."""
    trees = []
    for estimator in model.estimators_:
        t = estimator.tree_
        counts = t.value[:, 0, :]                    # per node: [class 0, class 1]
        totals = counts.sum(axis=1)
        trees.append({
            'left': t.children_left.tolist(),        # -1 marks a leaf
            'right': t.children_right.tolist(),
            'feature': t.feature.tolist(),
            'threshold': [float(x) for x in t.threshold],
            # share of class 1 (a missed dose) at each node
            'p1': [float(c[1] / s) if s else 0.0 for c, s in zip(counts, totals)],
        })
    return {'features': FEATURES, 'meta': meta, 'trees': trees}


def write_json(obj, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f:
        json.dump(obj, f, separators=(',', ':'))


def parity_fixtures(model, n=300):
    """Random inputs with scikit-learn's answers, so Jest can prove the JS evaluator agrees."""
    rng = np.random.RandomState(7)
    X = np.column_stack((rng.uniform(0, 1, n), rng.randint(0, 24, n), rng.randint(0, 7, n)))
    # edge values worth testing explicitly
    X = np.vstack((X, [[0, 0, 0], [1, 23, 6], [0.5, 12, 3], [0.9, 22, 5]]))
    proba = model.predict_proba(X)[:, 1]
    return {'cases': [{'x': [float(a) for a in row], 'p': float(p)} for row, p in zip(X, proba)]}


def train(csv_path=None):
    X = y = None
    trained_on = 'synthetic'
    if csv_path:
        data = load_csv(csv_path)
        if data is not None and len(data[1]) >= MIN_REAL_ROWS and len(set(data[1])) > 1:
            X, y = data
            trained_on = 'real'
            print(f"Training on {len(y)} real rows from {csv_path}")
        else:
            n = 0 if data is None else len(data[1])
            print(f"WARNING: {csv_path} has {n} usable rows (need >= {MIN_REAL_ROWS} with both classes); using synthetic data.")
    if X is None:
        X, y = synthetic_data()

    print("Training RandomForestClassifier...")
    model = RandomForestClassifier(**FOREST)
    model.fit(X, y)
    meta = {'trained_on': trained_on, 'trained_at': datetime.now().isoformat(timespec='seconds'), 'rows': int(len(y))}
    return model, meta, X, y


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--csv', help='adherence.csv from server/scripts/export-adherence.js')
    parser.add_argument('--out', default=DEFAULT_MODEL_PATH, help='where to write the model JSON')
    parser.add_argument('--write-fixtures', action='store_true', help='also write the Jest parity fixtures')
    args = parser.parse_args()

    model, meta, X, y = train(args.csv)
    write_json(export_forest(model, meta), args.out)
    print(f"Model saved to {args.out} (trained_on={meta['trained_on']})")
    print("Accuracy on training data:", round(model.score(X, y), 3))

    if args.write_fixtures:
        write_json(parity_fixtures(model), DEFAULT_FIXTURE_PATH)
        print(f"Parity fixtures saved to {DEFAULT_FIXTURE_PATH}")


if __name__ == '__main__':
    main()
