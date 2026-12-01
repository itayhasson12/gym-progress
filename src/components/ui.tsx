import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatNumber, parseNumber } from '../lib/format';

/** Runs a data action; if it fails, says so instead of failing silently. */
export function act(action: Promise<unknown> | (() => Promise<unknown>)): void {
  const promise = typeof action === 'function' ? action() : action;
  promise.catch((error: unknown) => {
    console.error(error);
    window.alert(error instanceof Error ? error.message : String(error));
  });
}

export function navigate(hash: string): void {
  window.location.hash = hash;
}

/** A bottom sheet holding a form. Tapping outside or Cancel closes it. */
export function Sheet(props: {
  title: string;
  onClose: () => void;
  onSubmit?: () => void;
  submitLabel?: string;
  submitDisabled?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    document.addEventListener('keydown', onKey);
    document.body.classList.add('sheet-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('sheet-open');
    };
  }, [props.onClose]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!props.submitDisabled) props.onSubmit?.();
  };

  return createPortal(
    <div className="sheet-backdrop" onClick={props.onClose}>
      <form
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="sheet-header">
          <button type="button" className="button-plain sheet-cancel" onClick={props.onClose}>
            {props.onSubmit ? 'Cancel' : 'Close'}
          </button>
          <h2 id={titleId} className="sheet-title">
            {props.title}
          </h2>
          {props.onSubmit ? (
            <button type="submit" className="button-plain sheet-done" disabled={props.submitDisabled}>
              {props.submitLabel ?? 'Save'}
            </button>
          ) : (
            <span className="sheet-done" />
          )}
        </div>
        <div className="sheet-body">{props.children}</div>
      </form>
    </div>,
    document.body,
  );
}

/**
 * A number input that saves as you type. While focused it keeps its own text,
 * so a slower database update can't overwrite what's being typed.
 */
export function NumberField(props: {
  value: number | null | undefined;
  placeholder?: string;
  onCommit: (value: number | undefined) => void;
  label: string;
  decimals?: boolean;
  className?: string;
  invalid?: boolean;
}) {
  const shown = props.value === null || props.value === undefined ? '' : formatNumber(props.value);
  const [text, setText] = useState(shown);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(shown);
  }, [shown]);

  return (
    <input
      className={`number-field ${props.className ?? ''}${props.invalid ? ' field-invalid' : ''}`}
      type="text"
      inputMode={props.decimals ? 'decimal' : 'numeric'}
      enterKeyHint="done"
      autoComplete="off"
      aria-label={props.label}
      placeholder={props.placeholder}
      value={text}
      onFocus={(e) => {
        focused.current = true;
        e.currentTarget.select();
      }}
      onBlur={() => {
        focused.current = false;
        setText(shown);
      }}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        const parsed = parseNumber(next);
        if (parsed === undefined && next.trim() !== '') return; // mid-typing, e.g. "62."
        props.onCommit(parsed);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

/** A labelled field row inside a sheet. */
export function Field(props: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span className="field-hint">{props.hint}</span>}
    </label>
  );
}

/** A sheet asking for one name. */
export function NameSheet(props: {
  title: string;
  initial: string;
  label?: string;
  submitLabel?: string;
  hint?: ReactNode;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(props.initial);
  return (
    <Sheet
      title={props.title}
      onClose={props.onClose}
      submitLabel={props.submitLabel}
      submitDisabled={name.trim() === ''}
      onSubmit={() => props.onSave(name.trim())}
    >
      {props.hint && <p className="sheet-text">{props.hint}</p>}
      <Field label={props.label ?? 'Name'}>
        <input
          className="text-field"
          dir="auto"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          enterKeyHint="done"
        />
      </Field>
    </Sheet>
  );
}
