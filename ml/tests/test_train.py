import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import train_model as tm  # noqa: E402


def walk(tree, x):
    node = 0
    x32 = np.float32(x)
    while tree['left'][node] != -1:
        node = tree['left'][node] if x32[tree['feature'][node]] <= tree['threshold'][node] else tree['right'][node]
    return tree['p1'][node]


def test_export_matches_sklearn():
    model, meta, X, _ = tm.train()
    exported = tm.export_forest(model, meta)
    assert exported['features'] == ['avg_rate', 'hour', 'weekday']
    assert len(exported['trees']) == tm.FOREST['n_estimators']
    for row in X[:100]:
        ours = sum(walk(t, row) for t in exported['trees']) / len(exported['trees'])
        assert abs(ours - model.predict_proba([row])[0][1]) < 1e-9


def test_synthetic_data_follows_the_documented_rule():
    X, y = tm.synthetic_data()
    rate, hour, day = X[:, 0], X[:, 1], X[:, 2]
    assert 0.5 <= rate.min() and rate.max() <= 1.0
    assert hour.min() >= 0 and hour.max() <= 23 and day.min() >= 0 and day.max() <= 6
    # worse adherence means more misses
    assert y[rate < 0.65].mean() > y[rate > 0.85].mean()


def test_training_is_reproducible():
    a = tm.export_forest(tm.train()[0], {})
    b = tm.export_forest(tm.train()[0], {})
    assert a == b


def test_committed_model_file_is_valid():
    with open(tm.DEFAULT_MODEL_PATH) as f:
        committed = json.load(f)
    assert committed['features'] == tm.FEATURES
    assert committed['meta']['trained_on'] in ('real', 'synthetic')
    assert len(committed['trees']) == tm.FOREST['n_estimators']
    for tree in committed['trees']:
        n = len(tree['left'])
        assert n == len(tree['right']) == len(tree['feature']) == len(tree['threshold']) == len(tree['p1'])
        assert all(0.0 <= p <= 1.0 for p in tree['p1'])


def test_csv_with_too_few_rows_falls_back_to_synthetic(tmp_path):
    path = tmp_path / 'few.csv'
    path.write_text('avg_rate,hour,weekday,missed\n0.9,8,1,0\n0.8,9,2,1\n')
    _, meta, _, _ = tm.train(str(path))
    assert meta['trained_on'] == 'synthetic'
