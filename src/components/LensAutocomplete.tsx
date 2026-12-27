import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { moveHighlightIndex } from '../lib/selectDropdownState';
import './LensAutocomplete.css';

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: readonly string[];
  onSelect?: (value: string) => void;
  required?: boolean;
  placeholder?: string;
  label: string;
  disabled?: boolean;
}

// Preserve the caller's frequency order within each kind of match.
function suggestions(options: readonly string[], value: string) {
  const query = value.trim().toLowerCase();
  const groups: string[][] = [[], [], []];
  for (const option of options) {
    const text = option.toLowerCase();
    const index = text.indexOf(query);
    if (index < 0) continue;
    const rank = index === 0 ? 0 : /[a-z0-9]/.test(text[index - 1]) ? 2 : 1;
    groups[rank].push(option);
    if (groups[0].length === 12) break;
  }
  return groups.flat().slice(0, 12);
}

export function LensAutocomplete({ value, onChange, options, onSelect, required, placeholder, label, disabled }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('');
  const matches = open && !disabled ? suggestions(options, value) : [];
  const index = matches.indexOf(active);
  const visible = matches.length > 0;

  // Keep the completion list clear of scroll clipping. Close it if the
  // input leaves the editor while the user is scrolling.
  useLayoutEffect(() => {
    const field = input.current;
    const menu = list.current;
    if (!field || !menu) return;
    const viewport = window.visualViewport;
    const position = () => {
      const rect = field.getBoundingClientRect();
      const panel = field.closest('.camera-editor-body, dialog, .camera-editor')?.getBoundingClientRect();
      const offset = viewport?.offsetTop ?? 0;
      const top = Math.max(offset, panel?.top ?? 0);
      const bottom = Math.min(offset + (viewport?.height ?? innerHeight), panel?.bottom ?? innerHeight);
      const below = bottom - rect.bottom;
      const above = rect.top - top;
      const flip = below < 220 && above > below;
      const room = (flip ? above : below) - 10;
      if (rect.bottom <= top || rect.top >= bottom || room <= 0) {
        setOpen(false);
        return;
      }
      menu.style.width = rect.width + 'px';
      menu.style.left = rect.left + 'px';
      menu.style.top = (flip ? rect.top - 4 : rect.bottom + 4) + 'px';
      menu.style.transform = flip ? 'translateY(-100%)' : '';
      menu.style.maxHeight = Math.min(220, room) + 'px';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(field);
    const pane = field.closest('.camera-editor-body');
    if (pane) observer.observe(pane);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [visible]);

  useLayoutEffect(() => {
    if (index >= 0) list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
    else if (list.current) list.current.scrollTop = 0;
  }, [index, value]);

  function close(choice?: string) {
    setActive('');
    setOpen(false);
    if (choice) {
      onChange(choice);
      onSelect?.(choice);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const choices = open ? matches : suggestions(options, value);
      if (!choices.length) return;
      e.preventDefault();
      setOpen(true);
      setActive(choices[moveHighlightIndex(index, e.key === 'ArrowDown' ? 1 : -1, choices.length)]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter' && visible) {
      e.preventDefault();
      // Enter without keyboard selection keeps a manually typed name intact.
      close(matches[index]);
    } else if (e.key === 'Tab') {
      close(matches[index]);
    }
  }

  return <>
    <input ref={input} className="input" role="combobox" autoComplete="off" spellCheck={false}
      aria-expanded={visible} aria-autocomplete="list" aria-controls={visible ? id : undefined}
      aria-activedescendant={index >= 0 ? id + '-' + index : undefined}
      aria-label={label} disabled={disabled} required={required} placeholder={placeholder} value={value}
      onClick={() => setOpen(true)}
      onBlur={() => close()} onKeyDown={onKeyDown}
      onChange={e => { setActive(''); setOpen(true); onChange(e.target.value); }} />
    {visible && createPortal(
      <div id={id} ref={list} className="lens-completions" role="listbox" aria-label="Suggestions"
        onMouseDown={e => e.preventDefault()}>
        {matches.map((option, i) => <div key={option} id={id + '-' + i}
          role="option" aria-selected={i === index} onClick={() => close(option)}>{option}</div>)}
      </div>,
      input.current?.closest('dialog, .card.is-fullscreen') ?? document.body
    )}
  </>;
}
