const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const { log } = require('../logger');
const { getTaggerServiceUrl, getComicsDirectories } = require('../config');

let taggerChild = null;
let generatedInternalToken = null;

function getTaggerInternalToken() {
  if (process.env.TAGGER_INTERNAL_TOKEN && process.env.TAGGER_INTERNAL_TOKEN.trim()) {
    return process.env.TAGGER_INTERNAL_TOKEN.trim();
  }
  if (!generatedInternalToken) {
    generatedInternalToken = crypto.randomBytes(32).toString('hex');
  }
  return generatedInternalToken;
}

function getTaggerAuthHeaders(extraHeaders = {}) {
  const token = getTaggerInternalToken();
  return token ? { ...extraHeaders, 'X-Tagger-Token': token } : { ...extraHeaders };
}

async function isWorkerOnline(url) {
  const targetUrl = url || getTaggerServiceUrl() || 'http://127.0.0.1:5000';
  try {
    const res = await fetch(`${targetUrl}/api/health`, { signal: AbortSignal.timeout(1000) });
    if (res.ok) {
      const data = await res.json();
      return data.status === 'ok';
    }
    return false;
  } catch {
    return false;
  }
}

async function startTaggerWorker() {
  const serviceUrl = getTaggerServiceUrl() || 'http://127.0.0.1:5000';

  if (await isWorkerOnline(serviceUrl)) {
    log('INFO', 'TAGGER', `Tagger worker already active at ${serviceUrl}`);
    return;
  }

  // Only spawn local daemon if URL is localhost / 127.0.0.1
  const isLocal = serviceUrl.includes('localhost') || serviceUrl.includes('127.0.0.1');
  if (!isLocal) {
    log('INFO', 'TAGGER', `Configured for remote tagger service at ${serviceUrl}`);
    return;
  }

  const pythonBin = process.env.PYTHON_PATH || 'python3';
  const taggerRoot = path.join(__dirname, '..', '..', 'tagger');
  const taggerScript = path.join(taggerRoot, 'app.py');
  const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');

  // The Flask worker reads APP_HOST/APP_PORT (see tagger/app.py); PORT is not
  // consulted, so it must not be mistaken for the listen port here.
  let appHost = '127.0.0.1';
  let appPort = '5000';
  try {
    const parsed = new URL(serviceUrl);
    if (parsed.hostname) appHost = parsed.hostname;
    if (parsed.port) appPort = parsed.port;
  } catch {}

  log('INFO', 'TAGGER', `Starting internal Python tagger worker (${pythonBin} ${taggerScript}) on ${appHost}:${appPort}...`);

  try {
    const internalToken = getTaggerInternalToken();
    const comicRoots = typeof getComicsDirectories === 'function' ? (getComicsDirectories() || []) : [];
    taggerChild = spawn(pythonBin, [taggerScript], {
      cwd: taggerRoot,
      env: {
        ...process.env,
        APP_HOST: appHost,
        APP_PORT: appPort,
        FLASK_DEBUG: '0',
        DATA_DIR: dataDir,
        TRACKING_DB_PATH: path.join(dataDir, 'enhanced_tracking.db'),
        SCAN_LOGS_DIR: path.join(dataDir, 'scan_logs'),
        SCHEDULER_CONFIG_PATH: path.join(dataDir, 'scheduler_config.json'),
        TAGGER_INTERNAL_TOKEN: internalToken,
        TAGGER_ALLOWED_ROOTS: JSON.stringify(comicRoots)
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    taggerChild.stdout.on('data', (d) => {
      if (process.env.DEBUG_TAGGER) {
        const msg = d.toString().trim();
        if (msg) log('DEBUG', 'TAGGER', msg);
      }
    });

    taggerChild.stderr.on('data', (d) => {
      if (process.env.DEBUG_TAGGER) {
        const msg = d.toString().trim();
        if (msg) log('DEBUG', 'TAGGER', msg);
      }
    });

    taggerChild.on('exit', (code, signal) => {
      log('INFO', 'TAGGER', `Internal tagger worker process exited (code=${code}, signal=${signal})`);
      taggerChild = null;
    });

    // Wait up to 5 seconds for the worker to become ready
    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 500));
      if (await isWorkerOnline(serviceUrl)) {
        log('INFO', 'TAGGER', 'Internal Python tagger worker is online and ready.');
        return;
      }
    }
    log('WARN', 'TAGGER', 'Tagger worker spawned but health check did not respond in 5s. It may still be starting.');
  } catch (err) {
    log('ERROR', 'TAGGER', `Failed to spawn tagger worker: ${err.message}`);
  }
}

function stopTaggerWorker() {
  if (taggerChild) {
    log('INFO', 'TAGGER', 'Shutting down internal Python tagger worker...');
    try {
      taggerChild.kill('SIGTERM');
    } catch {}
    taggerChild = null;
  }
}

module.exports = {
  startTaggerWorker,
  stopTaggerWorker,
  isWorkerOnline,
  getTaggerInternalToken,
  getTaggerAuthHeaders
};
