/** Centered day chip, the same mark WhatsApp puts between messages of different days. */
export function ChatDayChip({ label }: { label: string }) {
  return (
    <div className="my-2 flex w-full justify-center px-3" data-chat-day={label}>
      <span className="rounded-md bg-[var(--chat-card)] px-2 py-0.5 text-[12px] font-medium text-[var(--chat-text-muted)] shadow-sm">
        {label}
      </span>
    </div>
  );
}
