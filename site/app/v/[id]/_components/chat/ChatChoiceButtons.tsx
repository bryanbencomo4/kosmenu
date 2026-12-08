'use client';

export type ChatChoiceButton = {
  id: string;
  label: string;
  /** Text sent as the user turn when tapped. */
  text: string;
};

type Props = {
  choices: ChatChoiceButton[];
  disabled?: boolean;
  /**
   * When true, flush into the parent chat bubble (WA Business interactive
   * message). When false, renders as a standalone card.
   */
  embedded?: boolean;
  onPick: (choice: ChatChoiceButton) => void;
};

/**
 * WhatsApp Business–style reply buttons:
 * full-width rows, hairline separators, accent text.
 */
export function ChatChoiceButtons({
  choices,
  disabled = false,
  embedded = false,
  onPick,
}: Props) {
  const list = choices.filter((c) => c?.label && c?.text).slice(0, 3);
  if (list.length === 0) return null;

  return (
    <div
      className={
        embedded
          ? '-mx-2.5 mt-1.5 overflow-hidden rounded-b-[16px] border-t border-[color-mix(in_srgb,var(--chat-text)_12%,transparent)]'
          : 'mt-1.5 w-full max-w-[min(92%,22rem)] overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm'
      }
      data-chat-choice-buttons="1"
      data-chat-choice-embedded={embedded ? '1' : '0'}
    >
      {list.map((choice, idx) => (
        <button
          key={choice.id || `${choice.label}-${idx}`}
          type="button"
          disabled={disabled}
          onClick={() => onPick(choice)}
          className={[
            'flex min-h-[42px] w-full items-center justify-center px-3 text-[14.5px] font-medium text-[var(--chat-send)] transition active:bg-[color-mix(in_srgb,var(--chat-text)_8%,transparent)] disabled:opacity-40',
            idx > 0
              ? 'border-t border-[color-mix(in_srgb,var(--chat-text)_12%,transparent)]'
              : '',
          ].join(' ')}
          data-chat-choice-id={choice.id}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
