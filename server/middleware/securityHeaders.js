// middleware/securityHeaders.js
// Interim replacement for Helmet (the npm registry is unreachable in the build sandbox).
// Swap for `helmet()` once it can be installed; the header set below is a subset of its defaults.
export const securityHeaders = (req, res, next) => {
  res.removeHeader("X-Powered-By");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  // API only returns JSON; forbid everything if a response is ever rendered as a document.
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  next();
};
