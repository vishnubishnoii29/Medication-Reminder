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


def test_rejects_bad_input():
    c = app.test_client()
    for body in (
        {'past_adherence_rates': 'abc'},
        {'past_adherence_rates': [0.9, 'x']},
        {'past_adherence_rates': [1.5]},
        {'past_adherence_rates': [True]},
        {'past_adherence_rates': []},
        {'past_adherence_rates': [0.5] * 13},
        {'past_adherence_rates': [0.9], 'hour': 24},
        {'past_adherence_rates': [0.9], 'day_of_week': 7},
        {'past_adherence_rates': [0.9], 'hour': 'noon'},
    ):
        assert c.post('/api/predict', json=body).status_code == 400, body
    assert c.post('/api/predict', data='not json', content_type='application/json').status_code == 400
    assert c.post('/api/predict', json=[1, 2]).status_code == 400


def test_uses_the_hour_and_day_sent_by_the_caller():
    r = app.test_client().post('/api/predict', json={
        'past_adherence_rates': [0.9, 0.9, 0.9], 'hour': 3, 'day_of_week': 6})
    used = r.get_json()['prediction']['features_used']
    assert used['hour'] == 3 and used['day_of_week'] == 6


def test_confidence_comes_from_the_model_not_a_constant():
    c = app.test_client()
    p1 = c.post('/api/predict', json={'past_adherence_rates': [0.95, 0.95, 0.95], 'hour': 10, 'day_of_week': 2}).get_json()['prediction']
    p2 = c.post('/api/predict', json={'past_adherence_rates': [0.5, 0.5, 0.5], 'hour': 23, 'day_of_week': 6}).get_json()['prediction']
    for p in (p1, p2):
        assert p['using_real_ai'] and 0.5 <= p['confidence'] <= 1
        assert p['trained_on'] in ('real', 'synthetic')
    assert p1['confidence'] != 0.85 or p2['confidence'] != 0.85


def test_api_key_is_required_only_when_configured(monkeypatch):
    import app as module
    c = module.app.test_client()
    monkeypatch.setattr(module, 'AI_SERVICE_KEY', 'secret-key')
    body = {'past_adherence_rates': [0.9]}
    assert c.post('/api/predict', json=body).status_code == 401
    assert c.post('/api/predict', json=body, headers={'X-AI-Key': 'wrong'}).status_code == 401
    assert c.post('/api/predict', json=body, headers={'X-AI-Key': 'secret-key'}).status_code == 200
    assert c.get('/health').status_code == 200  # health check stays open


def test_no_cors_header_by_default():
    r = app.test_client().get('/health', headers={'Origin': 'https://evil.example'})
    assert 'Access-Control-Allow-Origin' not in r.headers
