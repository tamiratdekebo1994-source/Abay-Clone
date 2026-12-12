import { strings } from './strings';

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'am', label: 'አማርኛ' },
];

// Returns t(key, vars) for a language. Missing Amharic text falls back to English.
export function makeT(lang) {
  const dict = strings[lang] || strings.en;
  return (key, vars = {}) => {
    const text = dict[key] ?? strings.en[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined ? String(vars[name]) : match));
  };
}
