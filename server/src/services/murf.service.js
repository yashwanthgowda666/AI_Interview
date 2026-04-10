const MURF_STREAM_URL = 'https://global.api.murf.ai/v1/speech/stream';
// Earlier we used the wrong Murf host for generated audio. Murf returned 400,
// so the interviewer text appeared but no voice ever played.
// Using the correct host restores the "generate full audio file" flow.
const MURF_GENERATE_URL = 'https://api.murf.ai/v1/speech/generate';
const MURF_VOICE_ID = 'en-US-natalie';
const MURF_LOCALE = 'en-US';
// Audio generation is slower than normal JSON APIs, so we allow more time here.
// We still keep a timeout because without one, a slow Murf request could leave
// the UI thinking the interviewer is still speaking forever.
const MURF_TIMEOUT_MS = 20000;

const createTimeoutController = (timeoutMs) => {
  const controller = new AbortController();
  // AbortController gives fetch a hard stop. Without it, fetch may continue
  // waiting even after the UI should have moved on to an error/fallback path.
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

    // Stream mode is still correct for the endpoint that writes chunks directly
    // into the HTTP response. This is different from generateAudio below,
    // which needs a complete audio asset before returning.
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

    // Before this fix, generateAudio used Murf's streaming endpoint and then
    // tried to read it like a finished file. That mismatch caused hangs/timeouts
    // and silent interviewer playback.
    // The request flow is now:
    // backend asks Murf generate endpoint -> Murf returns full audio metadata
    // -> we convert that into base64 -> frontend AudioPlayer can play it.
    // If this change is removed, later questions will often show text only.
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

    // Some Murf responses already include base64 audio. This is the fastest path
    // because the frontend can play it immediately without another download.
    if (data.encodedAudio) {
      return data.encodedAudio;
    }

    // Some Murf responses give a file URL instead. We download it and convert
    // it to base64 because the current frontend AudioPlayer expects base64 input.
    // Without this branch, valid Murf responses could still look like failures.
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
