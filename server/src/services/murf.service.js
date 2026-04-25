const MURF_STREAM_URL = 'https://global.api.murf.ai/v1/speech/stream';
// Murf serves the non-streaming generate endpoint from api.murf.ai.
const MURF_GENERATE_URL = 'https://api.murf.ai/v1/speech/generate';
const MURF_VOICE_ID = 'en-US-natalie';
const MURF_LOCALE = 'en-US';
const MURF_TIMEOUT_MS = 20000;

const createTimeoutController = (timeoutMs) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  return {
    controller,
    clear: () => clearTimeout(timeoutId),
  };
};

export const streamAudio = async (text, res) => {
  let clearTimeoutGuard = () => {};
  try {
    const payload = {
      text: text,
      voiceId: MURF_VOICE_ID,
      model: 'FALCON',
      multiNativeLocale: MURF_LOCALE,
      sampleRate: 24000,
      format: 'MP3',
    };

    const headers = {
      'Content-Type': 'application/json',
      'api-key': process.env.MURF_API_KEY,
    };

    const { controller, clear } = createTimeoutController(MURF_TIMEOUT_MS);
    clearTimeoutGuard = clear;

    const response = await fetch(MURF_STREAM_URL, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Murf API Error:', errorText);
      throw new Error(`Murf API failed with status ${response.status}`);
    }

    res.setHeader('Content-Type', 'text/plain');
    res.setHeader('Transfer-Encoding', 'chunked');

    const reader = response.body.getReader();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const base64Chunk = Buffer.from(value).toString('base64');
      res.write(base64Chunk + '\n');
    }

    res.end();
    clearTimeoutGuard();
  } catch (error) {
    clearTimeoutGuard();
    const message =
      error.name === 'AbortError'
        ? `Murf request timed out after ${MURF_TIMEOUT_MS}ms`
        : error.message;
    console.error('Murf Service Error:', message);
    if (res.headersSent) {
      res.end();
      return;
    }
    throw new Error('Voice generation service is currently unavailable.');
  }
};

export const generateAudio = async (text) => {
  let clearTimeoutGuard = () => {};
  try {
    const payload = {
      text: `[pause 1s] ${text}`,
      voiceId: MURF_VOICE_ID,
      locale: MURF_LOCALE,
      sampleRate: 24000,
      format: 'MP3',
      modelVersion: 'GEN2',
      encodeAsBase64: true,
    };

    const headers = {
      'Content-Type': 'application/json',
      'api-key': process.env.MURF_API_KEY,
    };

    const { controller, clear } = createTimeoutController(MURF_TIMEOUT_MS);
    clearTimeoutGuard = clear;

    // Use the non-streaming generate endpoint for interview playback so we get
    // a complete audio asset instead of waiting on a long-lived stream.
    const response = await fetch(MURF_GENERATE_URL, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Murf API Error:', errorText);
      throw new Error(`Murf API failed with status ${response.status}`);
    }

    const data = await response.json();
    clearTimeoutGuard();

    if (data.encodedAudio) {
      return data.encodedAudio;
    }

    if (data.audioFile) {
      const audioResponse = await fetch(data.audioFile);
      if (!audioResponse.ok) {
        throw new Error(`Murf audio download failed with status ${audioResponse.status}`);
      }

      const arrayBuffer = await audioResponse.arrayBuffer();
      return Buffer.from(arrayBuffer).toString('base64');
    }

    throw new Error('Murf generate response did not include audio data');
  } catch (error) {
    clearTimeoutGuard();
    const message =
      error.name === 'AbortError'
        ? `Murf request timed out after ${MURF_TIMEOUT_MS}ms`
        : error.message;
    console.error('Murf Generate Audio Error:', message);
    throw new Error('Voice generation service is currently unavailable.');
  }
};
