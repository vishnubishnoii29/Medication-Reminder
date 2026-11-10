import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from app import app


def test_health():
    r = app.test_client().get('/health')
    assert r.status_code == 200 and r.get_json()['status'] == 'ok'


def test_predict_shape():
    r = app.test_client().post('/api/predict', json={'past_adherence_rates': [0.9, 0.8]})
    body = r.get_json()
    assert r.status_code == 200 and body['success']
    p = body['prediction']
    assert 0 <= p['missed_dose_probability'] <= 1
    assert p['risk_level'] in ('Low', 'Medium', 'High')


def test_health_reports_trained_on():
    body = app.test_client().get('/health').get_json()
    assert body['trained_on'] in ('real', 'synthetic')


def test_removed_stub_endpoints_404():
    c = app.test_client()
    assert c.post('/api/chat', json={}).status_code == 404
    assert c.get('/api/analytics').status_code == 404
