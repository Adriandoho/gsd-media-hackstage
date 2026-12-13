interface ChatBubbleProps {
  role: 'user' | 'assistant';
  text: string;
}

export function ChatBubble({ role, text }: ChatBubbleProps) {
  if (role === 'user') {
    return (
      <div className="flex justify-end pl-10">
        <p className="rounded-lg bg-accent-soft px-3 py-2.5 t-body text-text-primary">{text}</p>
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-default t-label text-text-on-accent"
      >
        G
      </span>
      <p className="min-w-0 flex-1 py-0.5 t-body text-text-primary">{text}</p>
    </div>
  );
}
