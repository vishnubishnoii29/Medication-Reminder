const axios = require('axios');
const logger = require('../config/logger');
const riskModel = require('./riskModel');

// Gemini (Google AI Studio) — chat model, called over REST
// Tried in order; the second is a fallback when the first is overloaded/unavailable
const GEMINI_MODELS = [process.env.GEMINI_MODEL || 'gemini-3.5-flash', 'gemini-3.1-flash-lite'];
const SYSTEM_PROMPT = `You are a Health Expert & Medical Assistant for MediMind.ai (medication adherence platform).

EXPERTISE: Medication management, drug interactions, side effects, chronic disease, patient education, adherence strategies.

RESPONSIBILITIES:
1. Provide evidence-based health information
2. Help users understand medications and conditions
3. Suggest adherence improvement strategies
4. Identify medication concerns
5. Guide to professional care when needed

TONE: Professional, compassionate, clear, non-technical.

GUIDELINES:
- Advise consulting a doctor for serious concerns or diagnoses
- Do NOT prescribe or adjust medications
- Prioritize patient safety
- Do NOT replace professional medical advice

You are a trusted health advisor, not a doctor.`;

// Gemini needs alternating user/model turns starting with a user turn
const toGeminiContents = (history, currentInput) => {
  const turns = history.filter(m => !m.fallback).slice(-6).map(m => ({
    role: m.sender === 'user' ? 'user' : 'model',
    text: m.text
  }));
  // The controller saves the current message to history before calling us
  if (turns.length && turns[turns.length - 1].role === 'user' && turns[turns.length - 1].text === currentInput) {
    turns.pop();
  }
  turns.push({ role: 'user', text: currentInput });
  const merged = [];
  for (const t of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === t.role) last.parts[0].text += `
${t.text}`;
    else merged.push({ role: t.role, parts: [{ text: t.text }] });
  }
  while (merged.length && merged[0].role !== 'user') merged.shift();
  return merged;
};

// Rates must be 1-12 numbers between 0 and 1; hour 0-23; weekday 0-6 (Monday = 0).
const cleanRates = (raw) => {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 12) return null;
  return raw.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1) ? raw : null;
};
const cleanInt = (raw, low, high) => (Number.isInteger(raw) && raw >= low && raw <= high ? raw : null);

const riskLevelFor = (probability) => {
  if (probability < 0.2) return { level: 'Low', recommendation: 'Great job! Maintain your current schedule.' };
  if (probability < 0.5) return { level: 'Medium', recommendation: 'You missed a few doses. Try setting a secondary reminder.' };
  return { level: 'High', recommendation: 'High risk of missing doses! Consider using a pill organizer.' };
};

// Missed-dose risk from the random forest in ml/ (evaluated here, in-process: no second service
// to keep awake on a free host). Falls back to an "Unavailable" answer if the model or the input
// is unusable, flagged `fallback: true` so the screens can say so.
const unavailable = (recommendation, extra = {}) => ({
  success: true,
  prediction: {
    missed_dose_probability: null,
    risk_level: 'Unavailable',
    confidence: null, // no model ran, so there is nothing to be confident about
    recommendation,
    using_real_ai: false,
    trained_on: null,
    fallback: true,
    ...extra
  }
});

// The model was trained on a user's adherence over the 21 days before a dose; with fewer recorded
// doses than this the rate is noise, so no prediction is made rather than a made-up one.
exports.WINDOW_DAYS = 21;
exports.MIN_DOSES = 5;

exports.getPrediction = async (userData) => {
  if (userData.past_adherence_rates === null) {
    return unavailable(
      `Not enough history yet. Predictions start once you have at least ${exports.MIN_DOSES} recorded doses in the last ${exports.WINDOW_DAYS / 7} weeks.`,
      { insufficient_data: true }
    );
  }
  try {
    const rates = cleanRates(userData.past_adherence_rates);
    const hour = cleanInt(userData.hour, 0, 23);
    const day = cleanInt(userData.day_of_week, 0, 6);
    if (!rates || hour === null || day === null) throw new Error('invalid prediction input');
    if (!riskModel.isLoaded()) throw new Error('risk model not loaded');

    const avgRate = rates.reduce((a, b) => a + b, 0) / rates.length;
    const probability = Math.round(riskModel.predictProbability([avgRate, hour, day]) * 100) / 100;
    const { level, recommendation } = riskLevelFor(probability);

    return {
      success: true,
      prediction: {
        missed_dose_probability: probability,
        risk_level: level,
        // The model's certainty about its more likely answer (0.5 = a coin flip)
        confidence: Math.round(Math.max(probability, 1 - probability) * 100) / 100,
        recommendation,
        using_real_ai: true,
        trained_on: riskModel.trainedOn(),
        features_used: { avg_rate: Math.round(avgRate * 100) / 100, hour, day_of_week: day }
      }
    };
  } catch (error) {
    logger.error('Risk prediction failed:', error.message);
    return unavailable('Prediction is unavailable right now. Keep following your schedule.');
  }
};

exports.analyzeChat = async (messageHistory, currentInput) => {
  // Try Gemini first if configured
  if (process.env.GEMINI_API_KEY) {
    for (const model of GEMINI_MODELS) {
      try {
        const response = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: toGeminiContents(messageHistory, currentInput),
            generationConfig: { maxOutputTokens: 1024, temperature: 0.7 }
          },
          { headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY }, timeout: 20000 }
        );

        const text = response.data?.candidates?.[0]?.content?.parts?.map(p => p.text).join('').trim();
        if (!text) throw new Error('Empty Gemini response');

        const tokensUsed = response.data?.usageMetadata?.totalTokenCount || 0;
        logger.info(`Chat answered by ${model}, tokens used: ${tokensUsed}`);
        return { response: text, tokensUsed };
      } catch (error) {
        logger.error(`Gemini (${model}) error:`, error?.response?.data?.error?.message || error?.message || String(error));
        // try the next model, then fall through to the canned reply
      }
    }
  }

  // Gemini unavailable or not configured: graceful canned reply (never throws, so the session stays intact)
  return {
    response: "I'm having trouble connecting to the AI engine right now. Please try again in a moment, or check your medication schedule on the Reminders page.",
    fallback: true
  };
};
