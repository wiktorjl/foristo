const express = require('express');
const { createRateLimiter } = require('./rateLimit');
const { handleErrors } = require('./routeErrors');
const { createTemplateStore } = require('./templates');
const { httpError, notFound } = require('../shared/errors.mjs');

const WRITES_PER_MINUTE = 60;

// An account's own templates. Templates of other accounts are reported as missing.
module.exports = function templateRoutes({ db, store, copies, authenticate, getOwnedMap, textLimits }) {
  const templates = createTemplateStore({ db, store, copies, textLimits });
  const writes = createRateLimiter();
  const router = express.Router();
  router.use('/api/templates', authenticate);

  const admitWrite = (req, res) => {
    const budget = writes.consume(req.user.id, WRITES_PER_MINUTE, 60_000);
    if (budget.allowed) return;
    res.setHeader('Retry-After', String(budget.retryAfterSec));
    throw httpError(429, 'Your account is saving templates too quickly. Please retry shortly.');
  };
  const sourceProject = (req) => {
    const map = typeof req.body.mapId === 'string' && getOwnedMap(req.body.mapId, req.user.id);
    if (!map) throw notFound('Mind map not found.');
    return map;
  };

  router.get('/api/templates', handleErrors('Could not load your templates.', (req, res) => {
    res.json({ templates: templates.list(req.user.id) });
  }));
  router.get('/api/templates/:id', handleErrors('Could not load the template.', (req, res) => {
    res.json({ template: templates.read(req.user.id, req.params.id) });
  }));
  router.post('/api/templates', handleErrors('Could not save the template.', async (req, res) => {
    admitWrite(req, res);
    const { created, ...saved } = await templates.create(req.user.id, sourceProject(req), req.body);
    res.status(created ? 201 : 200).json(saved);
  }));
  router.put('/api/templates/:id', handleErrors('Could not save the template.', async (req, res) => {
    admitWrite(req, res);
    res.json(await templates.update(req.user.id, req.params.id, req.body.mapId === undefined ? null : sourceProject(req), req.body));
  }));
  router.delete('/api/templates/:id', handleErrors('Could not delete the template.', (req, res) => {
    admitWrite(req, res);
    res.json(templates.remove(req.user.id, req.params.id));
  }));
  return router;
};
