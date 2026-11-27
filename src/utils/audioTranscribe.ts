import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language } from '../i18n/translations';
import { apiFetch } from './apiClient';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Failed to encode audio recording.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export function useAudioTranscriber(lang: Language) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const cleanupMedia = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      cleanupMedia();
    };
  }, [cleanupMedia]);

  const startRecording = useCallback(async () => {
    setError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError(
        lang === 'ar'
          ? 'التسجيل الصوتي غير مدعوم في هذا المتصفح.'
          : 'Audio recording is not supported in this browser.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg',
      ];
      const supportedType =
        preferredTypes.find((type) => MediaRecorder.isTypeSupported(type)) || '';

      const recorder = supportedType
        ? new MediaRecorder(stream, { mimeType: supportedType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      cleanupMedia();
      setError(
        lang === 'ar'
          ? 'تعذر الوصول إلى الميكروفون. يرجى السماح بصلاحية الميكروفون.'
          : 'Microphone access denied. Please allow microphone permission.'
      );
    }
  }, [cleanupMedia, lang]);

  const stopAndTranscribe = useCallback(async (): Promise<string | null> => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return null;

    setRecording(false);
    setTranscribing(true);
    setError(null);

    try {
      const audioBlob = await new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          const mime = recorder.mimeType || 'audio/webm';
          resolve(new Blob(chunksRef.current, { type: mime }));
        };
        recorder.onerror = () =>
          reject(new Error('Audio recording failed unexpectedly.'));
        recorder.stop();
      });

      cleanupMedia();

      if (audioBlob.size < 100) {
        setError(
          lang === 'ar'
            ? 'التسجيل قصير جداً. يرجى المحاولة مرة أخرى.'
            : 'Recording was too short. Please try again.'
        );
        return null;
      }

      const base64 = await blobToBase64(audioBlob);
      const mimeType = (audioBlob.type || 'audio/webm').split(';')[0];

      const res = await apiFetch('/api/ai/transcribe', {
        method: 'POST',
        body: JSON.stringify({
          audio_base64: base64,
          mime_type: mimeType,
          language: lang,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(
          data.error ||
            (lang === 'ar'
              ? 'تعذر تحويل الصوت إلى نص.'
              : 'Unable to transcribe audio.')
        );
      }

      return data.text?.trim() || '';
    } catch (err) {
      cleanupMedia();
      setError(
        err instanceof Error
          ? err.message
          : lang === 'ar'
            ? 'حدث خطأ أثناء التفريغ الصوتي.'
            : 'Audio transcription error.'
      );
      return null;
    } finally {
      setTranscribing(false);
    }
  }, [cleanupMedia, lang]);

  return {
    recording,
    transcribing,
    error,
    clearError: () => setError(null),
    startRecording,
    stopAndTranscribe,
  };
}
