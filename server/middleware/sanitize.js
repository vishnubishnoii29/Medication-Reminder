// Data sanitization against NoSQL query injection (Bug #19)
// Strips keys starting with '$' or containing '.' from req.body/params/query
const sanitize = (obj) => {
  if (obj && typeof obj === 'object') {
    Object.keys(obj).forEach(key => {
      if (key.startsWith('$') || key.includes('.')) {
        delete obj[key];
      } else {
        sanitize(obj[key]);
      }
    });
  }
  return obj;
};

module.exports = (req, res, next) => {
  // Express 5 leaves req.body undefined when a request has no body; controllers destructure it
  if (req.body === undefined) req.body = {};
  sanitize(req.body);
  sanitize(req.params);
  // Express 5 re-parses the query string on every `req.query` read, so cleaning it in place
  // would be thrown away. Clean one copy and pin it as the request's query.
  Object.defineProperty(req, 'query', {
    value: sanitize({ ...req.query }), writable: true, configurable: true, enumerable: true
  });
  next();
};
