'use client';

import { Mic, Pause, Play, User } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

type ChatVoiceNoteProps = {
  src?: string | null | undefined;
  /** Browser TTS script when there is no recorded audio file. */
  ttsText?: string | null;
  durationMs?: number;
  pending?: boolean;
  /** Incoming = left bubble; outgoing = right (sent) bubble. */
  incoming?: boolean;
  avatarUrl?: string | null;
  avatarLetter?: string;
};

const BAR_COUNT = 42;
const SPEEDS = [1, 1.5, 2] as const;
type PlaybackSpeed = (typeof SPEEDS)[number];

function formatDuration(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatSpeed(speed: PlaybackSpeed) {
  return speed === 1 ? '1×' : speed === 1.5 ? '1.5×' : '2×';
}

/** Deterministic fake waveform heights (0.18–1) from a seed. */
function waveformBars(seed: string, count: number): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    h = (h * 1664525 + 1013904223) >>> 0;
    const n = (h % 1000) / 1000;
    // Slight envelope so ends are shorter like WhatsApp waveforms.
    const edge = Math.min(1, Math.min(i, count - 1 - i) / 4);
    out.push((0.18 + n * 0.82) * (0.55 + 0.45 * edge));
  }
  return out;
}

function pickSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => /^es(-|_|$)/i.test(v.lang) && /venezuela|mexico|us|españa|spain/i.test(v.name + v.lang)) ||
    voices.find((v) => /^es(-|_|$)/i.test(v.lang)) ||
    null
  );
}

function nextSpeed(current: PlaybackSpeed): PlaybackSpeed {
  const i = SPEEDS.indexOf(current);
  return SPEEDS[(i + 1) % SPEEDS.length]!;
}

export function ChatVoiceNote({
  src = null,
  ttsText = null,
  durationMs = 0,
  pending = false,
  incoming = false,
  avatarUrl = null,
  avatarLetter: _avatarLetter = '?',
}: ChatVoiceNoteProps) {
  void _avatarLetter;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [knownDurationMs, setKnownDurationMs] = useState(durationMs);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const ttsTimerRef = useRef<number | null>(null);
  const ttsStartedAtRef = useRef(0);
  const canPlay = Boolean(src) || Boolean((ttsText || '').trim());

  const bars = useMemo(
    () => waveformBars(src || ttsText || String(durationMs), BAR_COUNT),
    [src, ttsText, durationMs],
  );

  useEffect(() => {
    setKnownDurationMs(durationMs > 0 ? durationMs : 0);
  }, [durationMs, src, ttsText]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    audio.playbackRate = speed;
    const onTime = () => setCurrentMs(audio.currentTime * 1000);
    const onMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setKnownDurationMs(audio.duration * 1000);
      }
    };
    const onEnded = () => {
      setPlaying(false);
      setCurrentMs(0);
      audio.currentTime = 0;
      setSpeed(1);
      audio.playbackRate = 1;
    };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('play', onPlay);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('play', onPlay);
    };
  }, [src, speed]);

  useEffect(() => {
    return () => {
      if (ttsTimerRef.current) window.clearInterval(ttsTimerRef.current);
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopTts = useCallback(() => {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (ttsTimerRef.current) {
      window.clearInterval(ttsTimerRef.current);
      ttsTimerRef.current = null;
    }
    setPlaying(false);
    setCurrentMs(0);
  }, []);

  const playTts = useCallback(() => {
    const text = (ttsText || '').trim();
    if (!text || typeof window === 'undefined' || !window.speechSynthesis) {
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'es-VE';
    utter.rate = 1.02 * speed;
    const voice = pickSpanishVoice();
    if (voice) utter.voice = voice;
    const total = durationMs > 0 ? durationMs : Math.max(3000, text.length * 55);
    setKnownDurationMs(total);
    ttsStartedAtRef.current = Date.now();
    setCurrentMs(0);
    setPlaying(true);
    if (ttsTimerRef.current) window.clearInterval(ttsTimerRef.current);
    ttsTimerRef.current = window.setInterval(() => {
      const elapsed = (Date.now() - ttsStartedAtRef.current) * speed;
      setCurrentMs(Math.min(total, elapsed));
    }, 80);
    utter.onend = () => {
      if (ttsTimerRef.current) window.clearInterval(ttsTimerRef.current);
      ttsTimerRef.current = null;
      setPlaying(false);
      setCurrentMs(0);
      setSpeed(1);
    };
    utter.onerror = () => stopTts();
    window.speechSynthesis.speak(utter);
  }, [ttsText, durationMs, stopTts, speed]);

  const toggle = useCallback(() => {
    if (src) {
      const audio = audioRef.current;
      if (!audio) return;
      audio.playbackRate = speed;
      if (audio.paused) {
        void audio.play().catch(() => setPlaying(false));
      } else {
        audio.pause();
      }
      return;
    }
    if (!ttsText) return;
    if (playing) {
      stopTts();
    } else {
      playTts();
    }
  }, [src, ttsText, playing, playTts, stopTts, speed]);

  const cycleSpeed = useCallback(() => {
    setSpeed((prev) => {
      const next = nextSpeed(prev);
      const audio = audioRef.current;
      if (audio) audio.playbackRate = next;
      return next;
    });
  }, []);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = waveRef.current;
      const total = knownDurationMs > 0 ? knownDurationMs : durationMs;
      if (!el || total <= 0) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
      const ms = ratio * total;
      setCurrentMs(ms);
      const audio = audioRef.current;
      if (audio && src) {
        audio.currentTime = ms / 1000;
      }
    },
    [knownDurationMs, durationMs, src],
  );

  const onWavePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!canPlay || pending) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      seekFromClientX(event.clientX);
    },
    [canPlay, pending, seekFromClientX],
  );

  const onWavePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      seekFromClientX(event.clientX);
    },
    [seekFromClientX],
  );

  const totalMs = knownDurationMs > 0 ? knownDurationMs : durationMs;
  const progress = totalMs > 0 ? Math.min(1, currentMs / totalMs) : 0;
  const displayMs = playing || currentMs > 0 ? currentMs : totalMs;
  const showSpeed = playing || currentMs > 0;

  /** Played bars: teal on outgoing, cyan-tint on incoming; unplayed muted. */
  const playedColor = incoming
    ? 'color-mix(in srgb, var(--chat-link) 72%, #8696A0)'
    : 'color-mix(in srgb, #E9EDEF 55%, #005C4B)';
  const unplayedColor = incoming
    ? 'color-mix(in srgb, var(--chat-text-muted) 85%, transparent)'
    : 'color-mix(in srgb, #E9EDEF 28%, #005C4B)';

  if (pending) {
    return (
      <div
        className="flex min-h-10 w-full min-w-[14rem] max-w-[18.5rem] items-center gap-2.5"
        data-chat-voice="1"
        data-chat-voice-pending="1"
        role="status"
        aria-live="polite"
        aria-label="Procesando nota de voz"
      >
        <span
          className="inline-block h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-[var(--chat-text-muted)] border-t-[var(--chat-send)]"
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium leading-tight text-[var(--chat-text)]">
            Nota de voz
          </p>
          <p className="truncate text-[11px] leading-tight text-[var(--chat-text-muted)]">
            Procesando…
          </p>
        </div>
      </div>
    );
  }

  const avatar = (
    <div
      className="relative h-11 w-11 shrink-0"
      data-chat-voice-avatar="1"
      aria-hidden
    >
      <div
        className="grid h-11 w-11 place-items-center overflow-hidden rounded-full"
        style={{
          backgroundColor: incoming
            ? 'color-mix(in srgb, var(--chat-text) 12%, #111B21)'
            : '#0B141A',
        }}
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <User
            className="h-6 w-6"
            style={{ color: incoming ? '#8696A0' : '#00A884' }}
            strokeWidth={1.75}
          />
        )}
      </div>
      <span
        className="absolute -bottom-0.5 grid h-[18px] w-[18px] place-items-center rounded-full text-white shadow-sm"
        style={{
          backgroundColor: '#00A884',
          [incoming ? 'left' : 'right']: '-1px',
          boxShadow: `0 0 0 2px ${incoming ? 'var(--chat-bubble-in)' : 'var(--chat-bubble-out)'}`,
        }}
      >
        <Mic className="h-2.5 w-2.5" strokeWidth={2.6} />
      </span>
    </div>
  );

  const speedChip = (
    <button
      type="button"
      onClick={cycleSpeed}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[13px] font-semibold tabular-nums text-[#111B21] transition hover:brightness-110"
      style={{ backgroundColor: '#00A884' }}
      aria-label={`Velocidad de reproducción ${formatSpeed(speed)}. Cambia a la siguiente.`}
      data-chat-voice-speed="1"
      data-chat-voice-speed-value={String(speed)}
    >
      {formatSpeed(speed)}
    </button>
  );

  const sideSlot = showSpeed ? speedChip : avatar;

  return (
    <div
      className="flex w-full min-w-[15rem] max-w-[18.5rem] items-center gap-2"
      data-chat-voice="1"
      data-chat-voice-incoming={incoming ? '1' : '0'}
      data-chat-voice-tts={ttsText && !src ? '1' : '0'}
      data-chat-voice-playing={playing ? '1' : '0'}
    >
      {src ? (
        <audio ref={audioRef} src={src} preload="metadata" className="hidden" />
      ) : null}

      {/* Outgoing WA Desktop: avatar/speed on the left */}
      {!incoming ? sideSlot : null}

      <button
        type="button"
        onClick={toggle}
        disabled={!canPlay}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--chat-text)] transition enabled:hover:bg-[color-mix(in_srgb,var(--chat-text)_10%,transparent)] disabled:opacity-40"
        aria-label={playing ? 'Pausar nota de voz' : 'Reproducir nota de voz'}
        data-chat-voice-play="1"
      >
        {playing ? (
          <Pause className="h-[18px] w-[18px] fill-current" strokeWidth={0} />
        ) : (
          <Play className="h-[18px] w-[18px] fill-current" strokeWidth={0} />
        )}
      </button>

      <div className="min-w-0 flex-1 py-0.5">
        <div
          ref={waveRef}
          className="relative flex h-8 cursor-pointer items-end gap-[1.5px] touch-none"
          data-chat-voice-wave="1"
          role="slider"
          aria-label="Forma de onda de audio"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalMs / 1000)}
          aria-valuenow={Math.round(currentMs / 1000)}
          onPointerDown={onWavePointerDown}
          onPointerMove={onWavePointerMove}
        >
          {bars.map((h, i) => {
            const filled = i / bars.length <= progress;
            return (
              <span
                key={i}
                className="w-[2.5px] flex-1 rounded-full"
                style={{
                  height: `${Math.round(h * 100)}%`,
                  backgroundColor: filled ? playedColor : unplayedColor,
                }}
              />
            );
          })}
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full shadow-sm"
            style={{
              left: `calc(${progress * 100}% - 6px)`,
              backgroundColor: '#53BDEB',
            }}
            data-chat-voice-scrubber="1"
          />
        </div>
        <p className="mt-1 text-[11px] tabular-nums leading-none text-[var(--chat-text-muted)]">
          {formatDuration(displayMs)}
        </p>
      </div>

      {/* Incoming WA Desktop: avatar/speed on the right */}
      {incoming ? sideSlot : null}
    </div>
  );
}
