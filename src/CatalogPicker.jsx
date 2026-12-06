import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search } from 'lucide-react';
import { catalogLabelKey } from './shared.js';

export default function CatalogPicker({ label, value, options, onSelect, emptyLabel, disabled, fullWidth, describedBy }) {
  const id = useId();
  const listId = `${id}-options`;
  const picker = useRef(null);
  const trigger = useRef(null);
  const search = useRef(null);
  const focusSearch = useRef(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const typed = query.trim().replace(/\s+/g, ' ');
  const term = catalogLabelKey(typed);
  const entries = [
    ...(!term && emptyLabel ? [{ value: '', label: emptyLabel }] : []),
    ...options.filter((option) => catalogLabelKey(option).includes(term))
      .map((option) => ({ value: option, label: option })),
    ...(term && !options.some((option) => catalogLabelKey(option) === term)
      ? [{ value: typed, label: `Créer « ${typed} »`, create: true }] : []),
  ];

  useLayoutEffect(() => {
    if (!open) return;
    const root = picker.current;
    const viewport = window.visualViewport;
    function position() {
      const rect = root.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const below = top + (viewport?.height ?? window.innerHeight) - rect.bottom;
      const above = rect.top - top;
      const up = below < 250 && above > below;
      root.dataset.direction = up ? 'up' : 'down';
      root.style.setProperty('--catalog-picker-space', `${Math.max(136, (up ? above : below) - 12)}px`);
    }
    position();
    if (focusSearch.current) search.current.focus({ preventScroll: true });
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const root = picker.current;
    function dismiss(event) { if (!root.contains(event.target)) setOpen(false); }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function show(focus, first = false) {
    focusSearch.current = focus;
    setQuery('');
    setActive(first ? 0 : -1);
    setOpen(true);
  }

  function close() {
    trigger.current.focus({ preventScroll: true });
    setOpen(false);
  }

  function select(entry) {
    onSelect(entry.value);
    close();
  }

  function navigate(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (!open) { show(true, true); return; }
      if (event.target === trigger.current) search.current.focus({ preventScroll: true });
      if (!entries.length) return;
      const next = active < 0 ? (event.key === 'ArrowDown' ? 0 : entries.length - 1)
        : (active + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
      setActive(next);
      const option = document.getElementById(`${listId}-${next}`);
      if (option) {
        const list = option.parentElement;
        const bounds = list.getBoundingClientRect();
        const row = option.getBoundingClientRect();
        list.scrollTop += Math.max(0, row.bottom - bounds.bottom) + Math.min(0, row.top - bounds.top);
      }
    } else if (event.key === 'Enter' && event.target === search.current) {
      event.preventDefault();
      const entry = entries[active] ?? entries[0];
      if (entry) select(entry);
    }
  }

  return (
    <div ref={picker} className={`catalog-picker${fullWidth ? ' lg-admin-field-wide' : ''}`} data-open={open || undefined}
      onKeyDown={navigate} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <label id={`${id}-label`} htmlFor={id}>{label}</label>
      <button ref={trigger} id={id} className="catalog-picker-trigger" type="button" disabled={disabled}
        aria-expanded={open} aria-controls={open ? listId : undefined} aria-haspopup="listbox"
        aria-labelledby={`${id}-label ${id}-value`} aria-describedby={describedBy}
        onClick={(event) => open ? close() : show(event.detail === 0 || matchMedia('(pointer: fine)').matches)}>
        <span id={`${id}-value`}>{value || emptyLabel}</span><ChevronDown size={17} aria-hidden="true" />
      </button>
      {open && (
        <div className="catalog-picker-panel">
          <div className="catalog-picker-search">
            <Search size={16} aria-hidden="true" />
            <input ref={search} type="text" role="combobox" value={query} maxLength={60} autoComplete="off"
              placeholder="Chercher ou créer" aria-label={`Rechercher dans « ${label} »`}
              aria-expanded="true" aria-autocomplete="list" aria-controls={listId}
              aria-activedescendant={entries[active] ? `${listId}-${active}` : undefined}
              onChange={(event) => { setQuery(event.target.value); setActive(0); }} />
          </div>
          <ul id={listId} role="listbox" aria-labelledby={`${id}-label`}>
            {entries.map((entry, index) => (
              <li key={entry.value} id={`${listId}-${index}`} role="option"
                aria-selected={!entry.create && entry.value === value} data-active={index === active || undefined}
                onMouseDown={(event) => event.preventDefault()} onClick={() => select(entry)}>
                <span>{entry.label}</span>
                {entry.create ? <Plus size={16} aria-hidden="true" /> :
                  entry.value === value && <Check size={16} aria-hidden="true" />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
