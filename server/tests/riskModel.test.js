const riskModel = require('../services/riskModel');
const aiService = require('../services/aiService');
const fixtures = require('./fixtures/model-parity.json');

describe('risk model parity with scikit-learn', () => {
  test('the exported forest loaded', () => {
    expect(riskModel.isLoaded()).toBe(true);
    expect(['real', 'synthetic']).toContain(riskModel.trainedOn());
  });

  test('matches scikit-learn predict_proba on every fixture case', () => {
    expect(fixtures.cases.length).toBeGreaterThan(100);
    for (const { x, p } of fixtures.cases) {
      expect(riskModel.predictProbability(x)).toBeCloseTo(p, 9);
    }
  });
});

describe('getPrediction', () => {
  const ask = (extra) => aiService.getPrediction({ past_adherence_rates: [0.9, 0.9, 0.9], hour: 10, day_of_week: 2, ...extra });

  test('risk rises as past adherence falls', async () => {
    const good = (await ask({ past_adherence_rates: [0.98, 0.98, 0.98] })).prediction.missed_dose_probability;
    const poor = (await ask({ past_adherence_rates: [0.5, 0.5, 0.5] })).prediction.missed_dose_probability;
    expect(poor).toBeGreaterThan(good);
  });

  test('levels follow the thresholds and confidence is derived from the probability', async () => {
    const { prediction: p } = await ask({ past_adherence_rates: [0.5, 0.5, 0.5], hour: 23, day_of_week: 6 });
    expect(p.confidence).toBeCloseTo(Math.max(p.missed_dose_probability, 1 - p.missed_dose_probability), 2);
    const expected = p.missed_dose_probability < 0.2 ? 'Low' : p.missed_dose_probability < 0.5 ? 'Medium' : 'High';
    expect(p.risk_level).toBe(expected);
  });

  test('bad input gives the Unavailable fallback instead of a crash', async () => {
    for (const bad of [
      { past_adherence_rates: 'abc' },
      { past_adherence_rates: [] },
      { past_adherence_rates: [1.5] },
      { past_adherence_rates: [0.5, 'x'] },
      { past_adherence_rates: Array(13).fill(0.5) },
      { hour: 24 },
      { hour: 'noon' },
      { day_of_week: 7 },
      { hour: undefined }
    ]) {
      const res = await ask(bad);
      expect(res.prediction.fallback).toBe(true);
    }
  });
});
