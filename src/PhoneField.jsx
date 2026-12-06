import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString } from 'libphonenumber-js/min';
import './phone-field.css';

const defaultCountry = 'CM';
const names = new Intl.DisplayNames(['fr'], { type: 'region' });
const countries = Object.fromEntries(getCountries().map((country) => [country, {
  name: names.of(country),
  code: getCountryCallingCode(country),
}]));
const sorted = Object.keys(countries).filter((country) => country !== defaultCountry)
  .sort((first, second) => countries[first].name.localeCompare(countries[second].name, 'fr'));
const choices = [defaultCountry, ...sorted];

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

export default function PhoneField({ id, value, onChange, disabled }) {
  const [preferred, setPreferred] = useState(defaultCountry);
  const { country, number } = phoneParts(value, preferred);

  function changeCountry(event) {
    const selected = event.target.value;
    setPreferred(selected);
    onChange(number.trim() ? `+${countries[selected].code} ${number}` : '');
  }

  function changeNumber(event) {
    const typed = event.target.value;
    if (/^\s*(?:\+|00)/.test(typed)) {
      setPreferred(phoneParts(typed, country).country);
      onChange(typed);
    } else {
      onChange(typed.trim() ? `+${countries[country].code} ${typed}` : '');
    }
  }

  return (
    <div className="phone-field">
      <label htmlFor={id}>Numéro de téléphone</label>
      <div className="phone-field-controls">
        <div className="phone-field-country">
          <select aria-label="Indicatif du pays" autoComplete="tel-country-code" value={country}
            onChange={changeCountry} disabled={disabled}>
            {choices.map((item) => (
              <option key={item} value={item}>+{countries[item].code} {countries[item].name}</option>
            ))}
          </select>
          <span className="phone-field-code" aria-hidden="true">+{countries[country].code}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </div>
        <input id={id} name="phone" type="tel" autoComplete="tel-national" maxLength={50} required
          value={number} onChange={changeNumber} disabled={disabled} />
      </div>
    </div>
  );
}
