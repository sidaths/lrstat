import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { ChartPopup } from './ChartPopup';

interface Props {
  label: string;
  value: string;
  choices: readonly { value: string; label: string }[];
  onSelect: (value: string, keyboard: boolean) => void;
  className?: string;
  disabled?: boolean;
  prefix?: string;
  title?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function ChartPicker({ label, value, choices, onSelect, className = '', disabled, prefix = '', title, ref }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => trigger.current!, []);
  const [open, setOpen] = useState(false);
  const selected = choices.find(choice => choice.value === value)?.label;

  function close(focus: boolean) {
    setOpen(false);
    if (focus) trigger.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <button type="button" className={`chart-picker ${className}`} ref={trigger}
        aria-label={`${label}, ${selected}`} title={title ?? selected}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined}
        disabled={disabled} onClick={() => setOpen(!open)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}>
        {/* Stacking the labels sizes the trigger to its widest choice, even after a view change. */}
        <span className="chart-picker-label">
          {choices.map(choice => (
            <span key={choice.value} aria-hidden={choice.value !== value}>{prefix}{choice.label}</span>
          ))}
        </span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <ChartPopup id={id} role="listbox" label={label} trigger={trigger} onClose={close}>
          {choices.map(choice => (
            <button type="button" role="option" key={choice.value} tabIndex={-1}
              aria-selected={choice.value === value}
              onClick={event => {
                close(true);
                if (choice.value !== value) onSelect(choice.value, event.detail === 0);
              }}>
              <Check size={15} aria-hidden="true" />
              {choice.label}
            </button>
          ))}
        </ChartPopup>
      )}
    </>
  );
}
