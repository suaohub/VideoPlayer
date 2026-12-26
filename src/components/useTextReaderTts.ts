import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Para, ZhConverterFn } from './textReaderUtils';

export const TTS_RATES = [0.8, 1, 1.25, 1.5, 2] as const;
export const TTS_SLEEP_OPTIONS = [0, 15, 30, 60] as const;

export type TtsStatus = 'idle' | 'playing' | 'paused';

export interface TtsVoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
}

interface UseTextReaderTtsOptions {
  paras: Para[];
  zhConverter: ZhConverterFn | null;
  bookKey: string;
  getCurrentOffset: () => number;
  onFollowOffset: (offset: number) => void;
}

function findParaIndexForOffset(paras: Para[], offset: number): number {
  if (paras.length === 0) return -1;
  let lo = 0;
  let hi = paras.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (paras[mid].offset <= offset) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function sortVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  return [...voices].sort((a, b) => {
    const aZh = /^zh/i.test(a.lang) ? 0 : 1;
    const bZh = /^zh/i.test(b.lang) ? 0 : 1;
    if (aZh !== bZh) return aZh - bZh;
    const aLocal = a.localService ? 0 : 1;
    const bLocal = b.localService ? 0 : 1;
    if (aLocal !== bLocal) return aLocal - bLocal;
    return a.name.localeCompare(b.name);
  });
}

export function useTextReaderTts({
  paras,
  zhConverter,
  bookKey,
  getCurrentOffset,
  onFollowOffset,
}: UseTextReaderTtsOptions) {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  const [status, setStatus] = useState<TtsStatus>('idle');
  const [speakingParaIdx, setSpeakingParaIdx] = useState<number | null>(null);
  const [rate, setRate] = useState<number>(1);
  const [voices, setVoices] = useState<TtsVoiceOption[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');
  const [sleepMinutes, setSleepMinutes] = useState<number>(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);

  const parasRef = useRef(paras);
  parasRef.current = paras;
  const zhConverterRef = useRef(zhConverter);
  zhConverterRef.current = zhConverter;
  const onFollowOffsetRef = useRef(onFollowOffset);
  onFollowOffsetRef.current = onFollowOffset;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const voiceUriRef = useRef(selectedVoiceUri);
  voiceUriRef.current = selectedVoiceUri;
  const sessionIdRef = useRef(0);
  const currentIdxRef = useRef<number | null>(null);
  const statusRef = useRef<TtsStatus>('idle');
  statusRef.current = status;
  const sleepDeadlineRef = useRef<number | null>(null);

  // Load saved TTS rate & voice preference
  useEffect(() => {
    let active = true;
    void Promise.all([
      api.getSetting('readerTtsRate'),
      api.getSetting('readerTtsVoice'),
    ]).then(([savedRate, savedVoice]) => {
      if (!active) return;
      const parsed = savedRate ? Number(savedRate) : 1;
      if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2.5) {
        setRate(parsed);
        rateRef.current = parsed;
      }
      if (savedVoice) {
        setSelectedVoiceUri(savedVoice);
        voiceUriRef.current = savedVoice;
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Enumerate local Windows / browser speech voices
  useEffect(() => {
    if (!supported) return;
    const synth = window.speechSynthesis;
    const refresh = () => {
      const list = sortVoices(synth.getVoices());
      setVoices(list.map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang })));
      if (!voiceUriRef.current && list.length > 0) {
        setSelectedVoiceUri(list[0].voiceURI);
        voiceUriRef.current = list[0].voiceURI;
      }
    };
    refresh();
    synth.addEventListener?.('voiceschanged', refresh);
    return () => {
      synth.removeEventListener?.('voiceschanged', refresh);
    };
  }, [supported]);

  const stop = useCallback(() => {
    sessionIdRef.current += 1;
    currentIdxRef.current = null;
    sleepDeadlineRef.current = null;
    setSleepMinutes(0);
    setSleepRemainingSec(0);
    setStatus('idle');
    setSpeakingParaIdx(null);
    if (supported) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
  }, [supported]);

  // Cancel speech cleanly on book switch or unmount
  useEffect(() => {
    stop();
  }, [bookKey, stop]);

  useEffect(() => () => {
    sessionIdRef.current += 1;
    if (supported) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
  }, [supported]);

  const speakParagraph = useCallback((index: number) => {
    if (!supported) return;
    const list = parasRef.current;
    if (index < 0 || index >= list.length) {
      stop();
      return;
    }

    const sessionId = ++sessionIdRef.current;
    currentIdxRef.current = index;
    setSpeakingParaIdx(index);
    setStatus('playing');
    onFollowOffsetRef.current(list[index].offset);

    const rawText = list[index].text;
    const spokenText = (zhConverterRef.current ? zhConverterRef.current(rawText) : rawText).trim();
    if (!spokenText) {
      window.setTimeout(() => {
        if (sessionIdRef.current === sessionId) speakParagraph(index + 1);
      }, 30);
      return;
    }

    const synth = window.speechSynthesis;
    try { synth.cancel(); } catch { /* ignore */ }

    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.rate = rateRef.current;
    utterance.lang = 'zh-CN';
    const availableVoices = synth.getVoices();
    const matched = availableVoices.find((v) => v.voiceURI === voiceUriRef.current)
      ?? sortVoices(availableVoices)[0];
    if (matched) {
      utterance.voice = matched;
      utterance.lang = matched.lang || 'zh-CN';
    }

    utterance.onend = () => {
      if (sessionIdRef.current !== sessionId) return;
      if (index + 1 < parasRef.current.length) {
        speakParagraph(index + 1);
      } else {
        stop();
      }
    };
    utterance.onerror = (event) => {
      if (sessionIdRef.current !== sessionId) return;
      if (event.error === 'canceled' || event.error === 'interrupted') return;
      if (index + 1 < parasRef.current.length) {
        speakParagraph(index + 1);
      } else {
        stop();
      }
    };

    synth.speak(utterance);
  }, [supported, stop]);

  const startFromCurrentPosition = useCallback(() => {
    if (!supported || parasRef.current.length === 0) return;
    const idx = findParaIndexForOffset(parasRef.current, getCurrentOffset());
    if (idx >= 0) speakParagraph(idx);
  }, [supported, getCurrentOffset, speakParagraph]);

  const togglePlayPause = useCallback(() => {
    if (!supported) return;
    if (statusRef.current === 'playing') {
      sessionIdRef.current += 1;
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
      setStatus('paused');
      return;
    }
    if (statusRef.current === 'paused' && currentIdxRef.current != null) {
      speakParagraph(currentIdxRef.current);
      return;
    }
    startFromCurrentPosition();
  }, [supported, speakParagraph, startFromCurrentPosition]);

  const stepParagraph = useCallback((delta: -1 | 1) => {
    const base = currentIdxRef.current ?? findParaIndexForOffset(parasRef.current, getCurrentOffset());
    const next = Math.max(0, Math.min(parasRef.current.length - 1, base + delta));
    speakParagraph(next);
  }, [getCurrentOffset, speakParagraph]);

  const changeRate = useCallback((nextRate: number) => {
    setRate(nextRate);
    rateRef.current = nextRate;
    void api.setSetting('readerTtsRate', String(nextRate));
    if (statusRef.current === 'playing' && currentIdxRef.current != null) {
      speakParagraph(currentIdxRef.current);
    }
  }, [speakParagraph]);

  const changeVoice = useCallback((voiceURI: string) => {
    setSelectedVoiceUri(voiceURI);
    voiceUriRef.current = voiceURI;
    void api.setSetting('readerTtsVoice', voiceURI);
    if (statusRef.current === 'playing' && currentIdxRef.current != null) {
      speakParagraph(currentIdxRef.current);
    }
  }, [speakParagraph]);

  const changeSleepMinutes = useCallback((minutes: number) => {
    setSleepMinutes(minutes);
    if (minutes <= 0) {
      sleepDeadlineRef.current = null;
      setSleepRemainingSec(0);
    } else {
      sleepDeadlineRef.current = Date.now() + minutes * 60_000;
      setSleepRemainingSec(minutes * 60);
    }
  }, []);

  useEffect(() => {
    if (sleepMinutes <= 0) return;
    const timer = window.setInterval(() => {
      const deadline = sleepDeadlineRef.current;
      if (!deadline) return;
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSleepRemainingSec(remaining);
      if (remaining === 0) {
        stop();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sleepMinutes, stop]);

  return {
    supported,
    status,
    speakingParaIdx,
    rate,
    voices,
    selectedVoiceUri,
    sleepMinutes,
    sleepRemainingSec,
    togglePlayPause,
    stop,
    stepParagraph,
    changeRate,
    changeVoice,
    changeSleepMinutes,
  };
}
