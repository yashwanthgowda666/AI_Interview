const CANCELLED_PLAYBACK = 'cancelled-playback';
const RETRYABLE_ERRORS = new Set(['interrupted', 'canceled', 'audio-busy']);

const delay = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

const createController = () => {
  let activeSessionId = 0;
  let currentUtterance = null;
  let selectedVoice = null;
  let voicesPromise = null;

  const cancelCurrentUtterance = () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    currentUtterance = null;
  };

  const pickVoice = (voices) => {
    if (!voices || voices.length === 0) return null;

    const englishVoices = voices.filter((voice) =>
      (voice.lang || '').toLowerCase().startsWith('en')
    );
    const candidates = englishVoices.length > 0 ? englishVoices : voices;

    return (
      candidates.find((voice) =>
        /(female|zira|aria|samantha|victoria|karen|natasha|moira|libby|jenny|emma|olivia)/i.test(
          voice.name
        )
      ) ||
      candidates.find((voice) => (voice.lang || '').toLowerCase() === 'en-us') ||
      candidates[0] ||
      null
    );
  };

  const ensureVoice = async () => {
    if (!('speechSynthesis' in window)) return null;
    if (selectedVoice) return selectedVoice;
    if (voicesPromise) return voicesPromise;

    voicesPromise = new Promise((resolve) => {
      const synth = window.speechSynthesis;
      const resolveVoice = () => {
        const voice = pickVoice(synth.getVoices());
        if (voice) {
          selectedVoice = voice;
        }
        resolve(selectedVoice);
      };

      if (synth.getVoices().length > 0) {
        resolveVoice();
        return;
      }

      const timeoutId = window.setTimeout(() => {
        synth.removeEventListener('voiceschanged', handleVoicesChanged);
        resolveVoice();
      }, 1500);

      const handleVoicesChanged = () => {
        window.clearTimeout(timeoutId);
        synth.removeEventListener('voiceschanged', handleVoicesChanged);
        resolveVoice();
      };

      synth.addEventListener('voiceschanged', handleVoicesChanged);
    }).finally(() => {
      voicesPromise = null;
    });

    return voicesPromise;
  };

  const speakSegment = async (sessionId, text, attempt = 0) => {
    if (!text || !text.trim()) return;
    if (!('speechSynthesis' in window)) {
      throw new Error('Speech synthesis is not supported in this browser.');
    }

    const synth = window.speechSynthesis;
    const voice = await ensureVoice();

    if (sessionId !== activeSessionId) {
      throw new Error(CANCELLED_PLAYBACK);
    }

    cancelCurrentUtterance();
    await delay(25);

    return new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice?.lang || 'en-US';
      utterance.rate = 1;
      utterance.pitch = 1;

      utterance.onend = () => {
        if (currentUtterance === utterance) {
          currentUtterance = null;
        }
        resolve();
      };

      utterance.onerror = async (event) => {
        if (currentUtterance === utterance) {
          currentUtterance = null;
        }

        const errorCode = event?.error || 'speech-failed';
        if (
          sessionId === activeSessionId &&
          attempt < 1 &&
          RETRYABLE_ERRORS.has(errorCode)
        ) {
          try {
            await delay(100);
            await speakSegment(sessionId, text, attempt + 1);
            resolve();
            return;
          } catch (error) {
            reject(error);
            return;
          }
        }

        reject(new Error(errorCode));
      };

      currentUtterance = utterance;

      try {
        synth.speak(utterance);
      } catch (error) {
        currentUtterance = null;
        reject(error);
      }
    });
  };

  return {
    async playSequence(segments = []) {
      activeSessionId += 1;
      const sessionId = activeSessionId;
      cancelCurrentUtterance();

      for (const segment of segments.filter(Boolean)) {
        if (sessionId !== activeSessionId) {
          throw new Error(CANCELLED_PLAYBACK);
        }

        await speakSegment(sessionId, segment);
      }
    },
    cancel() {
      activeSessionId += 1;
      cancelCurrentUtterance();
    },
    isCancelledError(error) {
      return error?.message === CANCELLED_PLAYBACK;
    },
    isTransientError(error) {
      return RETRYABLE_ERRORS.has(error?.message);
    },
  };
};

const ttsController =
  typeof window !== 'undefined' ? createController() : null;

export default ttsController;
