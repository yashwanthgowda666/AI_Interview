import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

// We switched away from the heavier model because quota pressure was causing
// frequent 429 errors. A lighter model gives the project a better chance of
// completing interview generation before hitting limits again.
// If this is changed back to a more quota-hungry model, the fallback paths
// will be triggered more often.
const MODEL_NAME = "gemini-2.5-flash-lite";

// Earlier, if Gemini stalled instead of returning an error, the request
// stayed open and the frontend waited forever. This cap turns "stuck" into
// a normal failure path the app can recover from.
const GEMINI_TIMEOUT_MS = 15000;

const withTimeout = (promise, timeoutMs, message) =>
  Promise.race([
    promise,
    new Promise((_, reject) => {
      // Promise.race lets the request finish with whichever happens first:
      // a real Gemini response or this timeout rejection.
      // Without this helper, a hanging model call would never resolve.
      setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]);

const generateContent = async (prompt) => {
  try {
    // The request flow is:
    // backend asks Gemini -> Gemini responds OR timeout rejects -> caller
    // moves into try/catch and can either use real AI output or a fallback.
    // This is what prevents infinite "loading" style behavior on the frontend.
    const response = await withTimeout(
      ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
      }),
      GEMINI_TIMEOUT_MS,
      `Gemini request timed out after ${GEMINI_TIMEOUT_MS}ms`
    );

    return response.text;
  } catch (error) {
    console.error("Gemini API Error:", error.message);
    throw new Error(`Gemini API failed: ${error.message}`);
  }
};

export { generateContent };
