import { useEffect, useRef } from 'react';

const createAudioUrl = (audioBase64) => {
  const binaryString = atob(audioBase64);
  const bytes = new Uint8Array(binaryString.length);

  for (let index = 0; index < binaryString.length; index += 1) {
    bytes[index] = binaryString.charCodeAt(index);
  }

  const audioBlob = new Blob([bytes], { type: 'audio/mp3' });
  return URL.createObjectURL(audioBlob);
};

function AudioPlayer({
  audioBase64,
  fallbackText,
  autoPlay,
  playbackKey,
  onPlaybackStart,
  onEnded,
  onPlaybackError,
}) {
  const audioRef = useRef(null);
  const objectUrlRef = useRef(null);
  const utteranceRef = useRef(null);
  const callbacksRef = useRef({
    onPlaybackStart,
    onEnded,
    onPlaybackError,
  });

  useEffect(() => {
    callbacksRef.current = {
      onPlaybackStart,
      onEnded,
      onPlaybackError,
    };
  }, [onPlaybackStart, onEnded, onPlaybackError]);

  useEffect(() => {
    if (!autoPlay) return undefined;

    const cleanup = () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }

      if (utteranceRef.current && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        utteranceRef.current = null;
      }
    };

    const finishPlayback = () => {
      utteranceRef.current = null;
      callbacksRef.current.onEnded?.();
    };

    const playSpeechSynthesis = () => {
      if (!fallbackText || !('speechSynthesis' in window)) {
        callbacksRef.current.onPlaybackError?.(
          new Error('No voice playback method available.')
        );
        finishPlayback();
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(fallbackText);
      utterance.rate = 1;
      utterance.pitch = 1;
      utterance.onstart = () => callbacksRef.current.onPlaybackStart?.();
      utterance.onend = finishPlayback;
      utterance.onerror = () => {
        callbacksRef.current.onPlaybackError?.(
          new Error('Speech synthesis playback failed.')
        );
        finishPlayback();
      };
      utteranceRef.current = utterance;
      window.speechSynthesis.speak(utterance);
    };

    cleanup();

    if (audioBase64) {
      objectUrlRef.current = createAudioUrl(audioBase64);
      const audio = new Audio(objectUrlRef.current);
      audioRef.current = audio;
      audio.onplay = () => callbacksRef.current.onPlaybackStart?.();
      audio.onended = finishPlayback;
      audio.onerror = () => {
        callbacksRef.current.onPlaybackError?.(new Error('Audio playback failed.'));
        playSpeechSynthesis();
      };

      audio.play().catch((error) => {
        callbacksRef.current.onPlaybackError?.(error);
        playSpeechSynthesis();
      });
    } else {
      playSpeechSynthesis();
    }

    return cleanup;
  }, [audioBase64, fallbackText, autoPlay, playbackKey]);

  return null;
}

export default AudioPlayer;
