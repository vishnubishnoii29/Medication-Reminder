// The web app's origin, without a trailing slash: CORS compares origins as exact strings, so
// `https://app.example.com/` would silently never match `https://app.example.com`.
module.exports = () => (process.env.CLIENT_URL || 'http://localhost:5173').trim().replace(/\/+$/, '');
