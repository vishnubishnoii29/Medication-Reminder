// localStorage can hold anything (an old version, another tab, a hand edit). A page that calls
// JSON.parse on it directly turns one bad value into a white screen, so read it through here.
export const readJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw);
    return value === null || value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
};
