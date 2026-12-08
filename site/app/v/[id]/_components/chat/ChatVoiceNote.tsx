'use client';

import { Mic, Pause, Play, Sparkles, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { formatChatByteSize } from './ChatMediaPendingOverlay';
import { ChatReceiptTicks } from './ChatReceiptTicks';
import type { ChatDeliveryStatus } from './chat-types';

type ChatVoiceNoteProps = {
  src?: string | null | undefined;
  /** Browser TTS script when there is no recorded audio file. */
  ttsText?: string | null;
  durationMs?: number;
  pending?: boolean;
  /** 0..1 while uploading / transcribing. */
  uploadProgress?: number;
  /** Blob/file size for the pending size label (WhatsApp "11 kB"). */
  byteSize?: number;
  /** Cancel in-flight upload / transcription. */
  onCancel?: () => void;
  /** Incoming = left bubble; outgoing = right (sent) bubble. */
  incoming?: boolean;
  avatarUrl?: string | null;
  avatarLetter?: string;
  /** Spa chats: keep a visible mark under transparent / blank logos. */
  servicesMode?: boolean;
  /**
   * WhatsApp Desktop puts the clock + ticks on the same row as the duration
   * (under the waveform, right side) — not under the transcript.
   */
  time?: string;
  ticks?: ChatDeliveryStatus | null;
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

/** WhatsApp Desktop uses a plain "x", not the multiplication sign. */
function formatSpeed(speed: PlaybackSpeed) {
  return speed === 1 ? '1x' : speed === 1.5 ? '1.5x' : '2x';
}

/** Deterministic fake waveform heights (0.18–1) from a seed. */
function waveformBars(seed: string, count: number): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    h = (h * 1664525 + 1013904223) >>> 0;
    const n = (h % 1000) / 1000;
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
  uploadProgress = 0.4,
  byteSize = 0,
  onCancel,
  incoming = false,
  avatarUrl = null,
  avatarLetter = '?',
  servicesMode = false,
  time = '',
  ticks = null,
}: ChatVoiceNoteProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveRef = useRef<HTMLDivElement | null>(null);
  const speedRef = useRef<PlaybackSpeed>(1);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [knownDurationMs, setKnownDurationMs] = useState(durationMs);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [avatarBroken, setAvatarBroken] = useState(false);
  const ttsTimerRef = useRef<number | null>(null);
  const ttsSpeakTimerRef = useRef<number | null>(null);
  const ttsTokenRef = useRef(0);
  const ttsAnchorWallRef = useRef(0);
  const ttsAnchorPosRef = useRef(0);
  const canPlay = Boolean(src) || Boolean((ttsText || '').trim());
  const letter = (avatarLetter || '?').trim().charAt(0).toUpperCase() || '?';
  const showAvatarImage = Boolean(avatarUrl) && !avatarBroken;

  speedRef.current = speed;

  useEffect(() => {
    setAvatarBroken(false);
  }, [avatarUrl]);

  const bars = useMemo(
    () => waveformBars(src || ttsText || String(durationMs), BAR_COUNT),
    [src, ttsText, durationMs],
  );

  useEffect(() => {
    setKnownDurationMs(durationMs > 0 ? durationMs : 0);
  }, [durationMs, src, ttsText]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src || pending) return;
    audio.playbackRate = speedRef.current;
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
      speedRef.current = 1;
      audio.playbackRate = 1;
    };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('durationchange', onMeta);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('play', onPlay);
    // Metadata may already be ready when remounting after pending → ready.
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      setKnownDurationMs(audio.duration * 1000);
    }
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('durationchange', onMeta);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('play', onPlay);
    };
  }, [src, pending]);

  /** Keep the cancel ring moving even if parent progress ticks are sparse. */
  const [localProgress, setLocalProgress] = useState(0.12);
  useEffect(() => {
    if (!pending) {
      setLocalProgress(0.12);
      return;
    }
    setLocalProgress(Math.max(0.12, uploadProgress || 0.12));
    const id = window.setInterval(() => {
      setLocalProgress((p) => {
        const target = Math.max(p, uploadProgress || 0);
        if (target >= 0.92) return Math.min(0.95, target);
        return Math.min(0.92, target + 0.028);
      });
    }, 120);
    return () => window.clearInterval(id);
  }, [pending, uploadProgress]);

  /** Keep HTMLAudioElement rate in sync whenever the chip cycles. */
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.playbackRate = speed;
  }, [speed]);

  useEffect(() => {
    return () => {
      ttsTokenRef.current += 1;
      if (ttsTimerRef.current) window.clearInterval(ttsTimerRef.current);
      if (ttsSpeakTimerRef.current) window.clearTimeout(ttsSpeakTimerRef.current);
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const clearTtsTimer = useCallback(() => {
    if (ttsTimerRef.current) {
      window.clearInterval(ttsTimerRef.current);
      ttsTimerRef.current = null;
    }
  }, []);

  const clearTtsSpeakTimer = useCallback(() => {
    if (ttsSpeakTimerRef.current) {
      window.clearTimeout(ttsSpeakTimerRef.current);
      ttsSpeakTimerRef.current = null;
    }
  }, []);

  const readTtsPositionMs = useCallback(() => {
    const rate = Math.max(0.1, speedRef.current);
    return ttsAnchorPosRef.current + (Date.now() - ttsAnchorWallRef.current) * rate;
  }, []);

  const stopTts = useCallback(() => {
    ttsTokenRef.current += 1;
    clearTtsSpeakTimer();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    clearTtsTimer();
    setPlaying(false);
    setCurrentMs(0);
    ttsAnchorPosRef.current = 0;
    ttsAnchorWallRef.current = Date.now();
  }, [clearTtsSpeakTimer, clearTtsTimer]);

  const startTtsProgress = useCallback(
    (fromMs: number, totalMs: number) => {
      ttsAnchorPosRef.current = Math.max(0, fromMs);
      ttsAnchorWallRef.current = Date.now();
      setCurrentMs(Math.min(totalMs, fromMs));
      clearTtsTimer();
      ttsTimerRef.current = window.setInterval(() => {
        const pos = readTtsPositionMs();
        if (pos >= totalMs) {
          clearTtsTimer();
          setPlaying(false);
          setCurrentMs(0);
          setSpeed(1);
          speedRef.current = 1;
          ttsAnchorPosRef.current = 0;
          return;
        }
        setCurrentMs(pos);
      }, 50);
    },
    [clearTtsTimer, readTtsPositionMs],
  );

  const playTts = useCallback(
    (fromMs = 0, rate: PlaybackSpeed = speedRef.current) => {
      const text = (ttsText || '').trim();
      if (!text || typeof window === 'undefined' || !window.speechSynthesis) {
        return;
      }
      const token = ++ttsTokenRef.current;
      clearTtsSpeakTimer();
      // Chrome drops speak() in the same turn as cancel(); wait a tick.
      window.speechSynthesis.cancel();
      const total = durationMs > 0 ? durationMs : Math.max(3000, text.length * 55);
      setKnownDurationMs(total);
      const startAt = Math.max(0, Math.min(fromMs, total * 0.95));
      // Approximate resume: skip a proportional prefix of the script.
      const speakText =
        startAt <= 0
          ? text
          : text.slice(Math.min(text.length - 1, Math.floor((startAt / total) * text.length)));
      const utter = new SpeechSynthesisUtterance(speakText || text);
      utter.lang = 'es-VE';
      utter.rate = Math.max(0.5, Math.min(2, rate));
      const voice = pickSpanishVoice();
      if (voice) utter.voice = voice;
      setPlaying(true);
      startTtsProgress(startAt, total);
      utter.onend = () => {
        if (ttsTokenRef.current !== token) return;
        clearTtsTimer();
        setPlaying(false);
        setCurrentMs(0);
        setSpeed(1);
        speedRef.current = 1;
        ttsAnchorPosRef.current = 0;
      };
      utter.onerror = (event) => {
        // Speed changes cancel the previous utterance; ignore that race.
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        if (ttsTokenRef.current !== token) return;
        stopTts();
      };
      ttsSpeakTimerRef.current = window.setTimeout(() => {
        ttsSpeakTimerRef.current = null;
        if (ttsTokenRef.current !== token) return;
        try {
          window.speechSynthesis.speak(utter);
          // Chromium can freeze long utterances unless periodically resumed.
          if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        } catch {
          if (ttsTokenRef.current === token) stopTts();
        }
      }, 60);
    },
    [ttsText, durationMs, startTtsProgress, clearTtsSpeakTimer, clearTtsTimer, stopTts],
  );

  const toggle = useCallback(() => {
    if (pending) return;
    if (src) {
      const audio = audioRef.current;
      if (!audio) return;
      audio.playbackRate = speedRef.current;
      if (audio.paused) {
        setPlaying(true);
        void audio.play().catch(() => setPlaying(false));
      } else {
        setPlaying(false);
        audio.pause();
      }
      return;
    }
    if (!ttsText) return;
    if (playing) {
      stopTts();
    } else {
      playTts(0, speedRef.current);
    }
  }, [src, ttsText, playing, playTts, stopTts, pending]);

  const cycleSpeed = useCallback(
    (event?: { stopPropagation?: () => void; preventDefault?: () => void }) => {
      event?.stopPropagation?.();
      event?.preventDefault?.();
      const next = nextSpeed(speedRef.current);
      speedRef.current = next;
      setSpeed(next);

      const audio = audioRef.current;
      if (audio && src) {
        try {
          audio.playbackRate = next;
        } catch {
          /* some codecs reject exotic rates; 1/1.5/2 are safe in Chromium */
        }
        return;
      }

      // SpeechSynthesis rate is fixed per utterance — restart from current spot.
      if (ttsText && playing) {
        const pos = readTtsPositionMs();
        playTts(pos, next);
      }
    },
    [src, ttsText, playing, playTts, readTtsPositionMs],
  );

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
      } else if (ttsText) {
        ttsAnchorPosRef.current = ms;
        ttsAnchorWallRef.current = Date.now();
      }
    },
    [knownDurationMs, durationMs, src, ttsText],
  );

  const onWavePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!canPlay || pending) return;
      event.stopPropagation();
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

  // WhatsApp Desktop outgoing: played bars near-white, rest muted on green.
  const playedColor = incoming
    ? 'color-mix(in srgb, var(--chat-link) 78%, #8696A0)'
    : '#FFFFFF';
  const unplayedColor = incoming
    ? 'color-mix(in srgb, var(--chat-text-muted) 90%, transparent)'
    : 'color-mix(in srgb, #FFFFFF 38%, #005C4B)';
  const controlColor = incoming
    ? 'var(--chat-text-muted)'
    : 'color-mix(in srgb, #E9EDEF 88%, transparent)';

  const avatar = (
    <div
      className="relative h-11 w-11 shrink-0"
      data-chat-voice-avatar="1"
      aria-hidden
    >
      <div
        className="relative grid h-11 w-11 place-items-center overflow-hidden rounded-full"
        style={{
          background: servicesMode
            ? 'linear-gradient(160deg,#1a3328,#2f6f53)'
            : showAvatarImage
              ? '#111B21'
              : incoming
                ? 'color-mix(in srgb, var(--chat-text) 14%, #111B21)'
                : '#3B4A54',
          boxShadow: servicesMode ? 'inset 0 0 0 1px rgba(201,230,212,0.35)' : undefined,
        }}
      >
        {/* Visible mark under transparent / blank logos (same idea as ChatHeader). */}
        {servicesMode ? (
          <span
            className="pointer-events-none absolute inset-0 z-0 grid place-items-center text-[#f3faf6]"
            data-chat-voice-avatar-spa-mark="1"
          >
            <Sparkles className="h-5 w-5 drop-shadow-sm" strokeWidth={2} />
          </span>
        ) : (
          <span
            className="pointer-events-none absolute inset-0 z-0 grid place-items-center text-[15px] font-semibold text-[#DFE5E7]"
            data-chat-voice-avatar-letter="1"
          >
            {letter}
          </span>
        )}
        {showAvatarImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl!}
            alt=""
            className="relative z-10 h-full w-full object-cover"
            onError={() => setAvatarBroken(true)}
          />
        ) : null}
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

  /** WA: speed control replaces the avatar while playing / scrubbed. */
  const speedChip = (
    <button
      type="button"
      onClick={cycleSpeed}
      onPointerDown={(e) => e.stopPropagation()}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[13px] font-semibold tabular-nums tracking-tight text-[#E9EDEF] transition hover:brightness-110 active:scale-95"
      style={{
        backgroundColor: incoming
          ? 'color-mix(in srgb, #000 42%, #202C33)'
          : 'color-mix(in srgb, #000 50%, #0B141A)',
      }}
      aria-label={`Velocidad de reproducción ${formatSpeed(speed)}. Cambia a la siguiente.`}
      data-chat-voice-speed="1"
      data-chat-voice-speed-value={String(speed)}
    >
      {formatSpeed(speed)}
    </button>
  );

  // WhatsApp: avatar when idle; 1x/1.5x/2x takes the avatar slot once playback starts.
  const sideSlot = (
    <div className="flex shrink-0 items-center" data-chat-voice-side="1">
      {!pending && showSpeed ? speedChip : avatar}
    </div>
  );
  const pendingPct = Math.max(0.1, Math.min(0.95, localProgress));
  const ringR = 13;
  const ringC = 2 * Math.PI * ringR;
  const sizeLabel = formatChatByteSize(byteSize);

  const cancelControl = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onCancel?.();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--chat-text)]"
      aria-label="Cancelar envío de nota de voz"
      data-chat-voice-cancel="1"
      data-chat-voice-progress={pendingPct.toFixed(2)}
    >
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full animate-[spin_1.15s_linear_infinite]"
        viewBox="0 0 32 32"
        aria-hidden
        style={{ transformOrigin: 'center' }}
      >
        <circle
          cx="16"
          cy="16"
          r={ringR}
          fill="none"
          stroke="color-mix(in srgb, var(--chat-text-muted) 55%, transparent)"
          strokeWidth="2.25"
        />
        <circle
          cx="16"
          cy="16"
          r={ringR}
          fill="none"
          stroke="color-mix(in srgb, #E9EDEF 78%, #00A884)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray={`${ringC * pendingPct} ${ringC}`}
          transform="rotate(-90 16 16)"
        />
      </svg>
      <X className="relative h-[14px] w-[14px]" strokeWidth={2.5} />
    </button>
  );

  const showMeta = Boolean(time) || Boolean(ticks);

  return (
    <div
      className="flex w-full min-w-[15rem] max-w-[20rem] items-center gap-2.5"
      data-chat-voice="1"
      data-chat-voice-incoming={incoming ? '1' : '0'}
      data-chat-voice-tts={ttsText && !src ? '1' : '0'}
      data-chat-voice-playing={playing ? '1' : '0'}
      data-chat-voice-pending={pending ? '1' : '0'}
      data-chat-voice-speed-active={!pending && showSpeed ? '1' : '0'}
      role={pending ? 'status' : undefined}
      aria-live={pending ? 'polite' : undefined}
      aria-label={pending ? 'Enviando nota de voz' : undefined}
    >
      {src ? (
        <audio ref={audioRef} src={src} preload="metadata" className="hidden" />
      ) : null}

      {/* Outgoing WA Desktop: avatar/speed on the left of play */}
      {!incoming ? sideSlot : null}

      {pending ? (
        cancelControl
      ) : (
        <button
          type="button"
          onClick={toggle}
          onPointerDown={(e) => e.stopPropagation()}
          disabled={!canPlay}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition enabled:hover:bg-[color-mix(in_srgb,var(--chat-text)_10%,transparent)] disabled:opacity-40"
          style={{ color: controlColor }}
          aria-label={playing ? 'Pausar nota de voz' : 'Reproducir nota de voz'}
          data-chat-voice-play="1"
        >
          {playing ? (
            <Pause className="h-[18px] w-[18px] fill-current" strokeWidth={0} />
          ) : (
            <Play className="h-[18px] w-[18px] fill-current" strokeWidth={0} />
          )}
        </button>
      )}

      <div className="min-w-0 flex-1 py-0.5">
        <div
          ref={waveRef}
          className={[
            'relative flex h-[30px] items-end gap-[1.5px]',
            pending ? 'cursor-default opacity-80' : 'cursor-pointer touch-none',
          ].join(' ')}
          data-chat-voice-wave="1"
          role={pending ? 'img' : 'slider'}
          aria-label="Forma de onda de audio"
          aria-valuemin={pending ? undefined : 0}
          aria-valuemax={pending ? undefined : Math.round(totalMs / 1000)}
          aria-valuenow={pending ? undefined : Math.round(currentMs / 1000)}
          onPointerDown={pending ? undefined : onWavePointerDown}
          onPointerMove={pending ? undefined : onWavePointerMove}
        >
          {bars.map((h, i) => {
            const filled = !pending && i / bars.length <= progress;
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
          {!pending ? (
            <span
              aria-hidden
              className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full"
              style={{
                left: `calc(${progress * 100}% - 6px)`,
                backgroundColor: incoming ? '#53BDEB' : '#FFFFFF',
                boxShadow: '0 1px 2px rgba(11,20,26,0.28)',
              }}
              data-chat-voice-scrubber="1"
            />
          ) : null}
        </div>
        {/* Duration left · clock + ticks right (WhatsApp Desktop). */}
        <div
          className="mt-1 flex items-center justify-between gap-2 text-[11px] tabular-nums leading-none text-[var(--chat-text-muted)]"
          data-chat-voice-meta-row="1"
        >
          <span>
            {pending
              ? sizeLabel || formatDuration(totalMs || durationMs)
              : formatDuration(displayMs)}
          </span>
          {showMeta ? (
            <span
              className="inline-flex items-center gap-0.5 whitespace-nowrap"
              data-chat-meta="1"
              data-chat-voice-meta="1"
            >
              {time ? <span>{time}</span> : null}
              {ticks ? <ChatReceiptTicks status={ticks} /> : null}
            </span>
          ) : null}
        </div>
      </div>

      {/* Incoming WA Desktop: avatar/speed on the right */}
      {incoming ? sideSlot : null}
    </div>
  );
}

/** WhatsApp Desktop voice transcript: straight quotes, no italic. */
export function formatVoiceTranscriptQuote(text: string): string {
  const t = text.trim();
  if (!t) return '';
  const bare = t.replace(/^[“"«]\s*|\s*[”"»]$/g, '').trim();
  return `"${bare}"`;
}

/** Shared class for the transcript line under a voice note. */
export const CHAT_VOICE_TRANSCRIPT_CLASS =
  'mt-1 whitespace-pre-wrap break-words text-[13px] leading-[1.35] text-[color-mix(in_srgb,var(--chat-text)_78%,transparent)]';
