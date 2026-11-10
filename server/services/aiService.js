const axios = require('axios');
const logger = require('../config/logger');

// The URL of the Python Flask/FastAPI microservice
const PYTHON_AI_URL = process.env.PYTHON_AI_URL || 'http://localhost:5001';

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
  const turns = history.slice(-6).map(m => ({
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

exports.getPrediction = async (userData) => {
  try {
    const response = await axios.post(`${PYTHON_AI_URL}/api/predict`, userData, {
      timeout: 60000, // allow a Render free-tier cold start (~30-50s)
      // Shared secret so only this server can use the AI service (unset = open, for local dev)
      headers: process.env.AI_SERVICE_KEY ? { 'X-AI-Key': process.env.AI_SERVICE_KEY } : {}
    });
    return response.data;
  } catch (error) {
    logger.error('Failed to communicate with Python AI Microservice:', error.message);
    
    // Fallback Mock Prediction — same shape as Python response { success, prediction: {...} }
    return {
      success: true,
      prediction: {
        missed_dose_probability: null,
        risk_level: "Unavailable",
        confidence: null, // no model ran, so there is nothing to be confident about
        recommendation: "Prediction is unavailable right now. Keep following your schedule.",
        using_real_ai: false,
        trained_on: null,
        fallback: true // canned estimate: the AI service could not be reached
      }
    };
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
    response: "I'm having trouble connecting to the AI engine right now. Please try again in a moment, or check your medication schedule on the Reminders page."
  };
};
