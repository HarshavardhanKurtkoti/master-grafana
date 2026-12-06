import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { TelemetryStore } from './store.mjs';
import { record } from './record.mjs';
import { openPersistence } from './persistence.mjs';
import { MnemoraTelemetryStore } from './mnemora-store.mjs';

const stateFile = process.env.COLLECTOR_STATE_FILE || '/var/lib/grafana/portfolio-events.json';
const mnemoraStore = new MnemoraTelemetryStore();
const verifier = Buffer.from(process.env.COLLECTOR_TOKEN_SHA256 ||
  readFileSync(new URL('./relay-key.sha256', import.meta.url), 'utf8').trim(), 'hex');
if (verifier.length !== 32) throw new Error('Invalid collector token verifier');
const started = Date.now();
const mapNames = Object.entries(new TelemetryStore()).filter(([, value]) => value instanceof Map).map(([name]) => name);

function restore(saved) {
  const store = new TelemetryStore();
  store.startTime = started;
  if (saved) {
    for (const name of mapNames) store[name] = new Map(saved[name]);
    store.webVitals = structuredClone(saved.webVitals);
  }
  return store;
}

function snapshot(store, receipts) {
  const saved = { webVitals: store.webVitals, receipts };
  for (const name of mapNames) saved[name] = [...store[name]];
  return saved;
}

let saved = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null;
const persistence = await openPersistence(process.env.PORTFOLIO_DATABASE_URL, saved || snapshot(restore(null), []));
if (persistence) saved = await persistence.read();
let current = restore(saved);

// Serialize each small batch completely before yielding to another request. Publishing
// after the atomic rename keeps a failed disk write from advancing visible counters.
function nextState(previous, id, events) {
  const now = Date.now();
  const receipts = (previous?.receipts || []).filter(([, seen]) => seen > now - 120_000);
  if (receipts.some(([prior]) => prior === id)) return previous;
  const next = restore(previous);
  next.getActiveVisitors();
  for (const event of events) record(next, event);
  receipts.push([id, now]);
  return snapshot(next, receipts);
}

async function commit(id, events) {
  if (persistence) {
    saved = await persistence.update(previous => nextState(previous, id, events));
    current = restore(saved);
    return;
  }
  const state = nextState(saved, id, events);
  writeFileSync(stateFile + '.tmp', JSON.stringify(state), { mode: 0o600 });
  renameSync(stateFile + '.tmp', stateFile);
  saved = state;
  current = restore(state);
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET' && req.url === '/portfolio-telemetry/metrics') {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return res.end(current.toPrometheusFormat());
  }
  if (req.method === 'GET' && req.url === '/mnemora-telemetry/metrics') {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return res.end(mnemoraStore.toPrometheusFormat());
  }

  // Handle Mnemora telemetry events
  if (req.method === 'POST' && req.url === '/mnemora-telemetry/events') {
    let body;
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      return res.writeHead(400).end();
    }
    try {
      if (body.type === 'query') {
        mnemoraStore.recordQuery(body.data || {});
      } else if (body.type === 'retrieval_inspect') {
        mnemoraStore.recordRetrievalInspect(body.data || {});
      } else if (body.type === 'evaluation') {
        mnemoraStore.recordEvaluationMetrics(body.data || {});
      } else if (body.type === 'heartbeat') {
        mnemoraStore.recordHeartbeat(body.data?.sessionId);
      } else if (Array.isArray(body)) {
        for (const evt of body) {
          if (evt.type === 'query') mnemoraStore.recordQuery(evt.data || {});
        }
      }
      res.writeHead(204).end();
    } catch (e) {
      console.error('Mnemora event failed', e);
      res.writeHead(500).end();
    }
    return;
  }

  if (req.method !== 'POST' || req.url !== '/portfolio-telemetry/events') return res.writeHead(404).end();
  const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')?.[1];
  if (!token || !timingSafeEqual(verifier, createHash('sha256').update(token).digest())) {
    return res.writeHead(401).end();
  }
  const id = req.headers['x-delivery-id'];
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return res.writeHead(400).end();
  let events;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 32 * 1024) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    events = JSON.parse(Buffer.concat(chunks).toString());
    if (!Array.isArray(events) || events.length > 50 || !events.every(e => typeof e?.type === 'string')) {
      return res.writeHead(400).end();
    }
  } catch {
    return res.writeHead(400).end();
  }
  try {
    if (events.length) await commit(id, events);
    res.writeHead(204).end();
  } catch (error) {
    console.error('Portfolio event commit failed', error.code || error.name);
    res.writeHead(503).end();
  }
}).listen(Number(process.env.COLLECTOR_PORT || 13001), '127.0.0.1');
