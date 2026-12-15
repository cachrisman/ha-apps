// server.js — Express app entry point for the Kinder captive portal.
const path = require('path');
const express = require('express');
const session = require('express-session');
const { createSessionStore } = require('./session-store');

const config = require('./config');
const db = require('./db');
const portalRoutes = require('./routes/portal');
const adminRoutes = require('./routes/admin');

config.validate(); // throws on bad/missing kids.json
db.init();

const _secret = process.env.SESSION_SECRET || '';
const _adminPass = process.env.ADMIN_PASSWORD || '';
if (!_secret || _secret === 'change-this-to-a-random-string') {
  throw new Error('SESSION_SECRET must be set to a random value in .env before starting.');
}
if (!_adminPass || _adminPass === 'changeme') {
  throw new Error('ADMIN_PASSWORD must be set in .env before starting (do not use the default).');
}

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(
  session({
    store: createSessionStore(),
    secret: process.env.SESSION_SECRET || 'change-this-to-a-random-string',
    resave: false,
    saveUninitialized: false,
    // sameSite: 'lax', not 'strict' -- 'strict' was confirmed (2026-07-04) to
    // drop the session cookie across the redirect-heavy navigation used by
    // testing the flow through HA's ingress iframe (Settings/sidebar ->
    // "Kinder Portal" panel), causing every submit to look like a wrong
    // answer even when the digits were correct. Direct LAN access (the real
    // kid-facing flow, never through ingress) is unaffected either way.
    cookie: { maxAge: 8 * 60 * 60 * 1000, sameSite: 'lax', httpOnly: true }, // 8 hours
  })
);

// Home Assistant Ingress proxies requests through to us at their real path
// ("/admin", "/style.css", etc. -- routing needs no changes), but the browser
// itself displays a per-session prefix like /api/hassio_ingress/<token>. Any
// URL we generate (redirects, hrefs, form actions, script src) must include
// that prefix or the browser resolves it against the wrong root. Direct LAN
// access (the kid portal via the UniFi splash redirect) never sends this
// header, so basePath is '' there -- identical to today's behavior.
app.use((req, res, next) => {
  req.ingressPath = req.headers['x-ingress-path'] || '';
  res.locals.basePath = req.ingressPath;
  next();
});

app.use('/admin', adminRoutes);
app.use('/', portalRoutes);

// Basic error handler so a thrown route error doesn't hang the kid's screen.
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).send('Something went wrong. Please ask a parent.');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Kinder portal listening on :${PORT}`));
