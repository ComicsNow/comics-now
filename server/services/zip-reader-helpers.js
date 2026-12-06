const { spawn } = require('child_process');
const { PassThrough } = require('stream');

const MAX_ARCHIVE_ENTRY_BYTES = 100 * 1024 * 1024; // 100 MB zip-bomb cap
const UNZIP_TIMEOUT_MS = 30000;
const YAUZL_TIMEOUT_MS = 10000;

function escapeZipGlob(name) {
  if (typeof name !== 'string') return '';
  return name.replace(/([\[*?\\])/g, '\\$1');
}

function readZipEntryStream(filePath, actualName, maxBytes = MAX_ARCHIVE_ENTRY_BYTES) {
  const out = new PassThrough();
  const child = spawn('unzip', ['-p', '--', filePath, escapeZipGlob(actualName)]);
  let bytesRead = 0;

  // Drain stderr to prevent pipe buffer deadlock
  child.stderr.on('data', () => {});

  child.stdout.on('data', (chunk) => {
    bytesRead += chunk.length;
    if (bytesRead > maxBytes) {
      child.kill('SIGKILL');
      out.destroy(new Error(`Archive entry exceeds max size limit (${maxBytes} bytes)`));
      return;
    }
    if (!out.destroyed) out.write(chunk);
  });

  child.stdout.on('end', () => {
    if (!out.destroyed) out.end();
  });

  child.on('error', (err) => {
    if (!out.destroyed) out.destroy(err);
  });

  out.on('close', () => {
    if (child.exitCode === null && !child.killed) {
      child.kill('SIGTERM');
    }
  });

  return out;
}

function readZipEntryWithYauzl(zipfile, entry, maxBytes = MAX_ARCHIVE_ENTRY_BYTES, timeoutMs = YAUZL_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    if (!zipfile) {
      return reject(new Error('Zipfile closed'));
    }
    let settled = false;
    let activeStream = null;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (activeStream && !activeStream.destroyed) {
          activeStream.destroy();
        }
        reject(new Error('yauzl stream timed out'));
      }
    }, timeoutMs);

    zipfile.openReadStream(entry, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
        return;
      }
      if (settled) {
        if (stream && !stream.destroyed) stream.destroy();
        return;
      }
      activeStream = stream;
      const chunks = [];
      let total = 0;
      stream.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            stream.destroy();
            reject(new Error(`Archive entry exceeds max size limit (${maxBytes} bytes)`));
          }
          return;
        }
        chunks.push(chunk);
      });
      stream.on('end', () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(Buffer.concat(chunks, total));
        }
      });
      stream.on('error', (streamErr) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(streamErr);
        }
      });
    });
  });
}

function readZipEntryBuffer(filePath, actualName, zipfile, entry, maxBytes = MAX_ARCHIVE_ENTRY_BYTES, timeoutMs = UNZIP_TIMEOUT_MS) {
  const readWithYauzl = () => readZipEntryWithYauzl(zipfile, entry, maxBytes);

  return new Promise((resolve, reject) => {
    const child = spawn('unzip', ['-p', '--', filePath, escapeZipGlob(actualName)]);
    const chunks = [];
    let total = 0;
    let errorOutput = '';
    let settled = false;

    const finishReject = (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const finishResolve = (buf) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve(buf);
      }
    };

    const timer = setTimeout(() => {
      if (!settled) {
        child.kill('SIGKILL');
        finishReject(new Error(`unzip timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        child.kill('SIGKILL');
        finishReject(new Error(`Archive entry exceeds max size limit (${maxBytes} bytes)`));
        return;
      }
      chunks.push(chunk);
    });

    child.stderr.on('data', (data) => {
      if (errorOutput.length < 4096) {
        errorOutput += data.toString();
      }
    });

    child.on('close', async (code) => {
      if (settled) return;
      clearTimeout(timer);
      if (code === 0 && chunks.length > 0) {
        finishResolve(Buffer.concat(chunks, total));
      } else {
        try {
          const yauzlBuf = await readWithYauzl();
          finishResolve(yauzlBuf);
        } catch (yErr) {
          finishReject(new Error(`unzip failed with code ${code}: ${errorOutput || yErr.message}`));
        }
      }
    });

    child.on('error', async (err) => {
      if (settled) return;
      clearTimeout(timer);
      try {
        const yauzlBuf = await readWithYauzl();
        finishResolve(yauzlBuf);
      } catch {
        finishReject(err);
      }
    });
  });
}

module.exports = {
  MAX_ARCHIVE_ENTRY_BYTES,
  UNZIP_TIMEOUT_MS,
  YAUZL_TIMEOUT_MS,
  escapeZipGlob,
  readZipEntryStream,
  readZipEntryWithYauzl,
  readZipEntryBuffer
};
