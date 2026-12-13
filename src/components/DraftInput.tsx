import { useEffect, useRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  onCommit: (value: string) => void;
  /** Wait this long after the last keystroke before saving. */
  delay?: number;
}

/**
 * A text field that keeps what you type locally and saves it a moment later (and on blur / Enter / leaving the page).
 * A plain controlled input that saves on every keystroke feels broken when each save is a database round trip:
 * letters get lost and the field jumps back to the old value.
 */
export default function DraftInput({ value, onCommit, delay = 600, onBlur, onFocus, onKeyDown, ...rest }: Props) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ draft: value, value, onCommit });
  latest.current = { draft, value, onCommit };
  const pending = useRef(false);

  // Follow outside changes, but never while the person is typing.
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);

  const flush = () => {
    window.clearTimeout(timer.current);
    if (!pending.current) return;
    pending.current = false;
    if (latest.current.draft !== latest.current.value) latest.current.onCommit(latest.current.draft);
  };
  // Leaving the page (switching tab) must not lose a half-saved value.
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return <input
    {...rest}
    value={draft}
    onFocus={(e) => { focused.current = true; onFocus?.(e); }}
    onChange={(e) => {
      const next = e.target.value;
      setDraft(next);
      latest.current.draft = next;
      pending.current = true;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, delay);
    }}
    onBlur={(e) => { focused.current = false; flush(); onBlur?.(e); }}
    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); onKeyDown?.(e); }}
  />;
}
