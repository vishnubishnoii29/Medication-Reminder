from flask import Flask, request, jsonify
from flask_cors import CORS
import hmac
import os

import json
import pickle
from datetime import datetime

app = Flask(__name__)

# Only the Node server calls this service, so browsers get no CORS access unless an origin is
# named explicitly (ALLOWED_ORIGIN).
_allowed_origin = os.environ.get('ALLOWED_ORIGIN')
if _allowed_origin:
    CORS(app, origins=[_allowed_origin])

# Shared secret: the Node server sends it as the X-AI-Key header. Unset means open (local dev).
AI_SERVICE_KEY = os.environ.get('AI_SERVICE_KEY')

# Load the trained ML model
model_path = os.path.join(os.path.dirname(__file__), 'model.pkl')
model = None
if os.path.exists(model_path):
    try:
        with open(model_path, 'rb') as f:
            model = pickle.load(f)
        print("[OK] ML Model loaded successfully.")
    except Exception as e:
        print(f"[ERROR] Failed to load model: {e}")

# Sidecar metadata written by train_model.py ('real' or 'synthetic')
trained_on = 'synthetic'
meta_path = os.path.join(os.path.dirname(__file__), 'model_meta.json')
if os.path.exists(meta_path):
    try:
        with open(meta_path) as f:
            trained_on = 'real' if json.load(f).get('trained_on') == 'real' else 'synthetic'
    except Exception as e:
        print(f"[ERROR] Failed to read model metadata: {e}")


def _bad_request(message):
    return jsonify({"success": False, "error": message}), 400


def _clean_rates(raw):
    """Return a list of 1-12 adherence rates in 0..1, or None when the input is unusable."""
    if raw is None:
        return [0.9, 0.85, 0.95]
    if not isinstance(raw, list) or not 1 <= len(raw) <= 12:
        return None
    rates = []
    for value in raw:
        # bool is a subclass of int in Python; a rate of True is not a number we want
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
            return None
        rates.append(float(value))
    return rates


def _clean_int(raw, low, high, default):
    if raw is None:
        return default
    if isinstance(raw, bool) or not isinstance(raw, int) or not low <= raw <= high:
        return None
    return raw


@app.before_request
def require_key():
    # /health stays open so the host's health check works
    if request.path == '/health' or not AI_SERVICE_KEY:
        return None
    sent = request.headers.get('X-AI-Key', '')
    if not hmac.compare_digest(sent.encode(), AI_SERVICE_KEY.encode()):
        return jsonify({"success": False, "error": "Unauthorized"}), 401
    return None


@app.route('/health')
def health():
    return jsonify({"status": "ok", "model_loaded": model is not None, "trained_on": trained_on})


@app.route('/api/predict', methods=['POST'])
def predict():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _bad_request("Send a JSON object.")

    rates = _clean_rates(data.get('past_adherence_rates'))
    if rates is None:
        return _bad_request("past_adherence_rates must be a list of 1 to 12 numbers between 0 and 1.")
    avg_rate = sum(rates) / len(rates)

    # The caller sends the hour and weekday in the USER's timezone; this server runs in UTC, so
    # its own clock is only a last resort.
    now = datetime.now()
    hour = _clean_int(data.get('hour'), 0, 23, now.hour)
    day = _clean_int(data.get('day_of_week'), 0, 6, now.weekday())  # 0 = Monday, 6 = Sunday
    if hour is None or day is None:
        return _bad_request("hour must be 0-23 and day_of_week 0-6 (Monday = 0).")

    is_real_ai = False
    confidence = None
    if model:
        try:
            # Features: past_rate, hour, day_of_week
            # predict_proba returns [prob_class_0, prob_class_1]
            risk_prob = round(float(model.predict_proba([[avg_rate, hour, day]])[0][1]), 2)
            is_real_ai = True
            # The model's own certainty about its more likely class (0.5 = a coin flip)
            confidence = round(max(risk_prob, 1 - risk_prob), 2)
        except Exception as e:
            print(f"Prediction error: {e}")
            risk_prob = round(1 - avg_rate, 2)
    else:
        # No model: a plain estimate from past adherence only
        risk_prob = round(1 - avg_rate, 2)

    # Determine risk level and recommendation
    if risk_prob < 0.2:
        risk_level = "Low"
        recommendation = "Great job! Maintain your current schedule."
    elif risk_prob < 0.5:
        risk_level = "Medium"
        recommendation = "You missed a few doses. Try setting a secondary reminder."
    else:
        risk_level = "High"
        recommendation = "High risk of missing doses! Consider using a pill organizer."

    return jsonify({
        "success": True,
        "prediction": {
            "missed_dose_probability": risk_prob,
            "risk_level": risk_level,
            "confidence": confidence,
            "recommendation": recommendation,
            "using_real_ai": is_real_ai,
            "trained_on": trained_on if is_real_ai else None,
            "features_used": {
                "avg_rate": round(avg_rate, 2),
                "hour": hour,
                "day_of_week": day
            }
        }
    })


if __name__ == '__main__':
    debug_mode = os.environ.get('FLASK_DEBUG', 'false').lower() == 'true'
    port = int(os.environ.get('PORT', 5001))
    app.run(port=port, debug=debug_mode)
