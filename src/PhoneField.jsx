import { useRef, useState } from 'react';
import { getExampleNumber, parsePhoneNumberFromString } from 'libphonenumber-js/min';
import examples from 'libphonenumber-js/examples.mobile.json';
import CountryPicker, { choices, countries, defaultCountry } from './CountryPicker.jsx';
import './phone-field.css';

function localExample(country) {
  try {
    return getExampleNumber(country, examples)?.formatNational() ?? '';
  } catch {
    return '';
  }
}

// Format rule for new numbers. The server enforces the same rule for new accounts and orders only.
export function phoneIsValid(value) {
  return parsePhoneNumberFromString(value)?.isValid() === true;
}

function phoneParts(value, preferred) {
  const international = value.trimStart().replace(/^00/, '+');
  const start = /^\+(\d{1,3})/.exec(international)?.[1] ?? '';
  for (let length = start.length; length > 0; length--) {
    const code = start.slice(0, length);
    const matching = choices.find((country) => countries[country].code === code);
    if (!matching) continue;
    const country = countries[preferred].code === code ? preferred :
      parsePhoneNumberFromString(international)?.country ?? matching;
    return { country, number: international.slice(length + 1).trimStart() };
  }
  return { country: preferred, number: value };
}

export function normalizePhoneInput(value) {
  return parsePhoneNumberFromString(value)?.number ?? value.trim();
}

// Existing accounts keep signing in with their original number, so sign-in forms pass validate={false}.
export default function PhoneField({ id, value, onChange, disabled, validate = true, showError = false, error = '' }) {
  const numberField = useRef(null);
  const [preferred, setPreferred] = useState(defaultCountry);
  const [touched, setTouched] = useState(false);
  const { country, number } = phoneParts(value, preferred);
  const example = localExample(country);
  const problem = validate && (touched || showError) && number.trim() && !phoneIsValid(value)
    ? `Ce numéro n’est pas valide pour ${countries[country].name}.${example ? ` Exemple : ${example}.` : ''}`
    : '';
  const message = error || problem;
  const messageId = `${id}-${message ? 'error' : 'help'}`;

  function changeCountry(selected) {
    if (selected === country) return;
    setPreferred(selected);
    onChange(number.trim() ? `+${countries[selected].code} ${number}` : '');
  }

  function changeNumber(event) {
    const typed = event.target.value;
    if (/^\s*(?:\+|00)/.test(typed)) {
      const international = typed.trimStart().replace(/^00/, '+');
      setPreferred(parsePhoneNumberFromString(international)?.country ?? phoneParts(typed, country).country);
      onChange(typed);
    } else {
      onChange(typed.trim() ? `+${countries[country].code} ${typed}` : '');
    }
  }

  return (
    <div className="phone-field">
      <label htmlFor={id}>Numéro de téléphone</label>
      <div className="phone-field-controls">
        <CountryPicker id={id} country={country} disabled={disabled} numberField={numberField} onSelect={changeCountry} />
        <input ref={numberField} id={id} name="phone" type="tel" autoComplete="tel-national" maxLength={50} required
          value={number} onChange={changeNumber} onBlur={() => setTouched(true)} disabled={disabled}
          aria-invalid={message ? 'true' : undefined} aria-describedby={message || (validate && example) ? messageId : undefined} />
      </div>
      {message ? <p id={messageId} className="phone-field-message phone-field-error" role="alert">{message}</p>
        : validate && example && <p id={messageId} className="phone-field-message">Exemple : {example}</p>}
    </div>
  );
}
