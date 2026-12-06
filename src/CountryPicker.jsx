import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { getCountries, getCountryCallingCode } from 'libphonenumber-js/min';

export const defaultCountry = 'CM';
const displayNames = new Intl.DisplayNames(['fr'], { type: 'region' });

function fold(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{Mark}/gu, '').replace(/[-’']/g, ' ');
}

export const countries = Object.fromEntries(getCountries().map((iso) => {
  const name = displayNames.of(iso);
  return [iso, { name, searchName: fold(name), code: getCountryCallingCode(iso) }];
}));

export const choices = [defaultCountry, ...Object.keys(countries)
  .filter((iso) => iso !== defaultCountry)
  .sort((first, second) => countries[first].name.localeCompare(countries[second].name, 'fr'))];

function findCountries(query, selected) {
  const terms = fold(query).trim().split(/\s+/).filter((term) => term && term !== '+')
    .map((term) => term.replace(/^(?:\+|00)(?=\d)/, ''));
  if (!terms.length) return [selected, ...choices.filter((iso) => iso !== selected)];

  const matches = choices.filter((iso) => terms.every((term) =>
    /^\d+$/.test(term) ? countries[iso].code.startsWith(term) :
      countries[iso].searchName.includes(term) || iso.toLowerCase() === term,
  ));
  if (terms.length !== 1) return matches;

  const [term] = terms;
  const isCode = /^\d+$/.test(term);
  function rank(iso) {
    if (isCode) return countries[iso].code === term ? 0 : 1;
    if (iso.toLowerCase() === term) return 0;
    return countries[iso].searchName.startsWith(term) ? 1 : 2;
  }
  return matches.sort((first, second) => rank(first) - rank(second));
}

export default function CountryPicker({ id, country, disabled, onSelect, numberField }) {
  const trigger = useRef(null);
  const dialog = useRef(null);
  const search = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const matches = open ? findCountries(query, country) : [];
  const activeCountry = matches[active];
  const listId = `${id}-country-options`;
  const dialogId = `${id}-country-picker`;

  useEffect(() => {
    if (!open) return;
    const panel = dialog.current;
    const parent = panel.parentElement.closest('dialog');
    const viewport = window.visualViewport;
    function syncViewport() {
      panel.style.setProperty('--picker-viewport-height', `${viewport.height}px`);
      panel.style.setProperty('--picker-viewport-top', `${viewport.offsetTop}px`);
    }
    function closeWithParent() { panel.close(); }

    parent?.addEventListener('close', closeWithParent);
    if (viewport) {
      syncViewport();
      viewport.addEventListener('resize', syncViewport);
      viewport.addEventListener('scroll', syncViewport);
    }
    return () => {
      parent?.removeEventListener('close', closeWithParent);
      viewport?.removeEventListener('resize', syncViewport);
      viewport?.removeEventListener('scroll', syncViewport);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (activeCountry) document.getElementById(`${listId}-${activeCountry}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeCountry, listId, query]);

  function openPicker() {
    setQuery('');
    setActive(0);
    setOpen(true);
    trigger.current.focus({ preventScroll: true });
    dialog.current.showModal();
    search.current.focus({ preventScroll: true });
  }

  function closePicker() {
    dialog.current.close();
    setOpen(false);
  }

  function select(iso) {
    onSelect(iso);
    closePicker();
    numberField.current?.focus({ preventScroll: true });
  }

  function searchKey(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePicker();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeCountry) select(activeCountry);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (matches.length) {
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        setActive((current) => (current + direction + matches.length) % matches.length);
      }
    }
  }

  return (
    <div className="phone-field-country">
      <button ref={trigger} className="country-picker-trigger" type="button" disabled={disabled}
        aria-label={`Indicatif du pays, ${countries[country].name} +${countries[country].code}`}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={dialogId} onClick={openPicker}>
        +{countries[country].code}<ChevronDown size={15} aria-hidden="true" />
      </button>
      <dialog ref={dialog} id={dialogId} className="country-picker" aria-labelledby={`${dialogId}-title`}
        onCancel={(event) => { event.preventDefault(); event.stopPropagation(); closePicker(); }}
        onClose={(event) => { event.stopPropagation(); if (!event.currentTarget.open) setOpen(false); }}
        onClick={(event) => { if (event.target === event.currentTarget) closePicker(); }}>
        <div className="country-picker-content">
          <header className="country-picker-heading">
            <h3 id={`${dialogId}-title`}>Indicatif du pays</h3>
            <button type="button" className="country-picker-close" aria-label="Fermer le choix du pays"
              onClick={closePicker}>
              <X size={19} aria-hidden="true" />
            </button>
          </header>
          <div className="country-picker-search">
            <Search size={17} aria-hidden="true" />
            <input ref={search} type="search" role="combobox" autoComplete="off"
              aria-label="Rechercher un pays ou un indicatif" aria-controls={listId} aria-expanded={open}
              aria-autocomplete="list" aria-activedescendant={activeCountry ? `${listId}-${activeCountry}` : undefined}
              placeholder="Pays ou indicatif" spellCheck={false} autoCapitalize="none" enterKeyHint="done"
              value={query} onKeyDown={searchKey} onChange={(event) => { setQuery(event.target.value); setActive(0); }} />
          </div>
          <div className="country-picker-results">
            <ul id={listId} role="listbox" aria-label="Pays et indicatifs">
              {matches.map((iso, index) => (
                <li id={`${listId}-${iso}`} key={iso} role="option" aria-selected={iso === country}
                  data-active={iso === activeCountry || undefined} onClick={() => select(iso)}
                  onPointerMove={(event) => { if (event.pointerType === 'mouse') setActive(index); }}>
                  <span>{countries[iso].name}</span>
                  <span className="country-picker-dial">+{countries[iso].code}</span>
                  {iso === country && <Check size={16} aria-hidden="true" />}
                </li>
              ))}
            </ul>
            {open && matches.length === 0 && <p role="status">Aucun pays trouvé.</p>}
          </div>
        </div>
      </dialog>
    </div>
  );
}
