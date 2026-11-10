// Theme preference: 'light' | 'dark' | 'system', stored in localStorage('theme').
export const getThemePref = () => {
  try {
    const t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark' || t === 'system') return t;
    return localStorage.getItem('darkMode') === 'true' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
};

export const resolveDark = (pref) =>
  pref === 'system'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : pref === 'dark';

export const applyTheme = (pref) => {
  const dark = resolveDark(pref);
  document.documentElement.classList.toggle('dark', dark);
  try {
    localStorage.setItem('theme', pref);
    localStorage.setItem('darkMode', String(dark));
  } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent('themechange', { detail: pref }));
};
