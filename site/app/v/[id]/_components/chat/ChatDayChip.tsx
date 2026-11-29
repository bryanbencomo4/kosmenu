/** Centered day chip, the same mark WhatsApp puts between messages of different days. */
export function ChatDayChip({ label }: { label: string }) {
  return (
    <div className="my-2 flex w-full justify-center px-3" data-chat-day={label}>
      <span className="rounded-[7.5px] bg-[var(--chat-card)] px-3 py-[5px] text-[12.5px] leading-none text-[var(--chat-text-muted)] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]">
        {label}
      </span>
    </div>
  );
}
