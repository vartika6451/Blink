// utils/gemini.js
// Single place that talks to Gemini. The API key is sent in a header (never in the URL, which
// ends up in logs) and every call has a timeout and an output cap.
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const apiKey = () => process.env.GEMINI_API_KEY || "";

export const isGeminiConfigured = () => Boolean(apiKey());

/**
 * @param {string} systemInstruction trusted instructions
 * @param {string} userText untrusted, user-controlled content (sent as data, not as instructions)
 * @param {{json?: boolean, maxOutputTokens?: number, timeoutMs?: number}} opts
 * @returns {Promise<string|null>} generated text, or null when unavailable
 */
export const generateText = async (systemInstruction, userText, opts = {}) => {
  if (!apiKey()) return null;
  const { json = false, maxOutputTokens = 256, timeoutMs = 8000 } = opts;

  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey() },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: userText }] }],
      generationConfig: {
        maxOutputTokens,
        ...(json ? { responseMimeType: "application/json" } : {}),
      },
    }),
  });

  if (!response.ok) throw new Error(`Gemini API responded with status ${response.status}`);
  const data = await response.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
};
