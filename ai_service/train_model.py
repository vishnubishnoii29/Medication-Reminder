import argparse
import csv
import json
import numpy as np
from sklearn.ensemble import RandomForestClassifier
import pickle
import os
from datetime import datetime

MIN_REAL_ROWS = 200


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
    # Generate 1000 samples
    np.random.seed(42)
    n_samples = 1000
    
    # Feature 1: Average past adherence rate (0.5 to 1.0)
    past_rates = np.random.uniform(0.5, 1.0, n_samples)
    
    # Feature 2: Hour of the day (0 to 23)
    hours = np.random.randint(0, 24, n_samples)
    
    # Feature 3: Day of the week (0 to 6)
    days = np.random.randint(0, 7, n_samples)
    
    # Target: Missed dose (0 = No, 1 = Yes)
    missed_dose = []
    for i in range(n_samples):
        # Base probability depends on past rate
        prob = 1 - past_rates[i]
        
        # Increase probability if it's late night (22:00 to 04:00)
        if hours[i] >= 22 or hours[i] <= 4:
            prob += 0.2
            
        # Increase probability slightly on weekends (5 = Sat, 6 = Sun)
        if days[i] >= 5:
            prob += 0.1
            
        # Clip probability between 0 and 1
        prob = np.clip(prob, 0, 1)
        
        # Generate label
        missed_dose.append(np.random.choice([0, 1], p=[1-prob, prob]))
        
    missed_dose = np.array(missed_dose)
    
    # Stack features into X
    X = np.column_stack((past_rates, hours, days))
    return X, missed_dose


def train_and_save_model(csv_path=None):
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
    model = RandomForestClassifier(n_estimators=100, random_state=42)
    model.fit(X, y)
    
    # Save the model
    model_path = os.path.join(os.path.dirname(__file__), 'model.pkl')
    with open(model_path, 'wb') as f:
        pickle.dump(model, f)
        
    with open(os.path.join(os.path.dirname(__file__), 'model_meta.json'), 'w') as f:
        json.dump({"trained_on": trained_on, "trained_at": datetime.now().isoformat(), "rows": int(len(y))}, f)

    print(f"Model saved successfully to {model_path} (trained_on={trained_on})")
    print("Model accuracy on training data:", model.score(X, y))

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--csv', help='adherence.csv from server/scripts/export-adherence.js')
    train_and_save_model(parser.parse_args().csv)
