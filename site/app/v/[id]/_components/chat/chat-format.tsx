/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { Fragment, type ReactNode } from 'react';

/**
 * WhatsApp-like inline formatting for chat bubbles.
 *   *bold*  _italic_  ~strike~  `code`
 * Also linkifies URLs, emails and phone numbers with WA-style color + underline.
 * Output is a React node tree (text is escaped by React) — never raw HTML.
 */

type Marker = '*' | '_' | '~' | '`';

type LinkKind = 'url' | 'email' | 'phone';

type LinkMatch = {
  start: number;
  end: number;
  kind: LinkKind;
  raw: string;
  label?: string;
};

const MARKER_TAG: Record<Marker, 'strong' | 'em' | 's' | 'code'> = {
  '*': 'strong',
  _: 'em',
  '~': 's',
  '`': 'code',
};

const LINK_CLASS =
  'break-all text-[var(--chat-link)] underline decoration-[var(--chat-link)] underline-offset-2';

/** Characters that may sit right before an opening marker (word boundary-ish). */
function isOpenBoundary(prev: string | undefined): boolean {
  return prev === undefined || /[\s([{>¡¿"'“‘,.;:!?-]/.test(prev);
}

/** Characters that may sit right after a closing marker. */
function isCloseBoundary(next: string | undefined): boolean {
  return next === undefined || /[\s)\]}<,.;:!?"'”’-]/.test(next);
}

/** Finds the closing marker index for an opener at `start`, or -1. */
function findClose(text: string, marker: Marker, start: number): number {
  for (let j = start + 1; j < text.length; j++) {
    if (text[j] === '\n') return -1;
    if (text[j] !== marker) continue;
    if (j === start + 1) return -1;
    if (/\s/.test(text[start + 1]!) || /\s/.test(text[j - 1]!)) return -1;
    if (!isCloseBoundary(text[j + 1])) continue;
    return j;
  }
  return -1;
}

function renderInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = '';
  let key = 0;
  const flush = () => {
    if (buf) {
      out.push(buf);
      buf = '';
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '*' || ch === '_' || ch === '~' || ch === '`') {
      const marker = ch as Marker;
      if (isOpenBoundary(text[i - 1])) {
        const close = findClose(text, marker, i);
        if (close > i) {
          const inner = text.slice(i + 1, close);
          flush();
          const Tag = MARKER_TAG[marker];
          const k = `${keyPrefix}-${key++}`;
          if (marker === '`' || depth >= 2) {
            out.push(<Tag key={k}>{inner}</Tag>);
          } else {
            out.push(<Tag key={k}>{renderInline(inner, k, depth + 1)}</Tag>);
          }
          i = close + 1;
          continue;
        }
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

export function digitsOnly(value: string): string {
  return value.replace(/\D+/g, '');
}

/** Digits for `tel:` (keeps country code when the raw text had `+`). */
export function phoneDigitsForCall(raw: string): string {
  const digits = digitsOnly(raw);
  if (!digits) return '';
  return digits;
}

/**
 * Digits for WhatsApp (`api.whatsapp.com`). Local VE mobiles like
 * `0414…` are normalized to `58414…`.
 */
export function phoneDigitsForWhatsApp(raw: string): string {
  const digits = digitsOnly(raw);
  if (!digits) return '';
  if (raw.trim().startsWith('+')) return digits;
  // Common VE local form: 04XXXXXXXXX → 584XXXXXXXXX
  if (/^0(412|414|416|424|426)\d{7}$/.test(digits)) {
    return `58${digits.slice(1)}`;
  }
  if (digits.startsWith('0') && digits.length >= 10 && digits.length <= 11) {
    return `58${digits.slice(1)}`;
  }
  return digits;
}

function collectLinkMatches(line: string): LinkMatch[] {
  const found: LinkMatch[] = [];

  // Markdown links emitted by Gemini: [Ver menú aquí](https://...)
  const mdLinkRe = /\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)<>"']+)\)/gi;
  for (const m of line.matchAll(mdLinkRe)) {
    const start = m.index ?? 0;
    const label = m[1]?.trim();
    const url = m[2]?.replace(/[.,;:!?)\]}>]+$/, '');
    if (!label || !url) continue;
    found.push({
      start,
      end: start + m[0].length,
      kind: 'url',
      raw: url,
      label,
    });
  }

  const pushAll = (re: RegExp, kind: LinkKind, ok?: (raw: string) => boolean) => {
    re.lastIndex = 0;
    for (const m of line.matchAll(re)) {
      let raw = m[0];
      if (kind === 'url') {
        // Never swallow sentence-ending punctuation or markdown bold wrappers (**) into the href.
        raw = raw.replace(/(?:\*{2,}|[.,;:!?)\]}>])+$/, '');
      }
      const start = m.index ?? 0;
      if (!raw || (ok && !ok(raw))) continue;
      found.push({ start, end: start + raw.length, kind, raw });
    }
  };

  pushAll(/\bhttps?:\/\/[^\s<>"']+/gi, 'url');
  pushAll(/\b(?:www\.)[a-z0-9][\w.-]*\.[a-z]{2,}(?:\/[^\s<>"']*)?/gi, 'url');
  pushAll(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, 'email');
  // +58 414-0821633, 0414-0821633, (0414) 082 1633 — require 10–15 digits.
  pushAll(
    /(?:\+\d{1,3}(?:[\s().-]*\d+){2,}|\b0\d{2,4}(?:[\s().-]*\d+){2,}\b)/g,
    'phone',
    (raw) => {
      const d = digitsOnly(raw);
      return d.length >= 10 && d.length <= 15;
    },
  );

  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: LinkMatch[] = [];
  let cursor = 0;
  for (const m of found) {
    if (m.start < cursor) continue;
    merged.push(m);
    cursor = m.end;
  }
  return merged;
}

function hrefFor(kind: LinkKind, raw: string): string {
  if (kind === 'email') return `mailto:${raw}`;
  if (kind === 'phone') {
    const digits = digitsOnly(raw);
    // Keep international "+" when the displayed number had a country code.
    return raw.trim().startsWith('+') ? `tel:+${digits}` : `tel:${digits}`;
  }
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
}

function renderLink(
  kind: LinkKind,
  raw: string,
  key: string,
  label?: string,
): ReactNode {
  if (kind === 'phone') {
    // Keep tel: as progressive-enhancement fallback; the chat shell intercepts
    // clicks to show the WhatsApp-like call/chat action sheet.
    return (
      <a
        key={key}
        href={hrefFor('phone', raw)}
        className={LINK_CLASS}
        data-chat-link="phone"
        data-chat-phone-raw={raw}
        data-chat-phone-display={raw}
      >
        {label || raw}
      </a>
    );
  }
  return (
    <a
      key={key}
      href={hrefFor(kind, raw)}
      className={LINK_CLASS}
      data-chat-link={kind}
      target={kind === 'url' ? '_blank' : undefined}
      rel={kind === 'url' ? 'noreferrer noopener' : undefined}
    >
      {label || raw}
    </a>
  );
}

/** Splits a line into linkables / plain text; only plain segments get *bold* etc. */
function renderLine(line: string, keyPrefix: string): ReactNode[] {
  const matches = collectLinkMatches(line);
  if (matches.length === 0) {
    return renderInline(line, keyPrefix);
  }

  const nodes: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of matches) {
    if (m.start > last) {
      nodes.push(
        <Fragment key={`${keyPrefix}-t${n}`}>
          {renderInline(line.slice(last, m.start), `${keyPrefix}-t${n}`)}
        </Fragment>,
      );
    }
    nodes.push(renderLink(m.kind, m.raw, `${keyPrefix}-l${n}`, m.label));
    last = m.end;
    n += 1;
  }
  if (last < line.length) {
    nodes.push(
      <Fragment key={`${keyPrefix}-t${n}`}>
        {renderInline(line.slice(last), `${keyPrefix}-t${n}`)}
      </Fragment>,
    );
  }
  return nodes;
}

/** True when a line looks like a WhatsApp-style bullet list item. */
function isBulletLine(line: string): boolean {
  return /^\s*[•\-\u2013\u2014]\s+\S/.test(line);
}

/**
 * Formats chat text. Paragraphs (blank-line separated) become block-level
 * wrappers; single newlines become `<br />`. Bullet lines get a slight indent.
 */
export function formatChatText(text: string): ReactNode {
  // Gemini often emits **bold** and "* bullet" / "- bullet" lines; normalize to WhatsApp style.
  const normalized = (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/^(\s*)[\*\-]\s+/gm, '$1• ')
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*');
  if (!normalized.trim()) return null;
  const paragraphs = normalized.split(/\n{2,}/);
  return (
    <>
      {paragraphs.map((para, pi) => {
        const lines = para.split('\n');
        return (
          <span
            key={`p${pi}`}
            // The last paragraph stays inline so a bubble timestamp can share its last line.
            className={`break-words ${pi < paragraphs.length - 1 ? 'mb-2 block' : 'inline'}`}
            data-chat-paragraph="1"
          >
            {lines.map((line, li) => (
              <Fragment key={`p${pi}-l${li}`}>
                {li > 0 ? <br /> : null}
                {isBulletLine(line) ? (
                  <span className="inline-block pl-0.5" data-chat-bullet="1">
                    {renderLine(line, `p${pi}-l${li}`)}
                  </span>
                ) : (
                  renderLine(line, `p${pi}-l${li}`)
                )}
              </Fragment>
            ))}
          </span>
        );
      })}
    </>
  );
}
