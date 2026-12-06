const path = require('path');
const { matchCoverToCandidates } = require('../gemini-cover');
const { synthesizeMetadataWithGemini } = require('../gemini-metadata');
const { getComicInfoFromArchive } = require('../metadata');
const {
  resolveLocalCover,
  recordDecision,
  checkAndIncrementQuota
} = require('./resolver');
const { getTaggerAuthHeaders } = require('../tagger-process');

/**
 * Falls back to Python's local pHash result, restoring the caller's original
 * upper_threshold (since gemini-tagger temporarily sets 1.01 to defer auto-writes).
 */
async function fallbackToPythonMatching(res, reqBody, config, originalFetch, logger, controller, textEncoder, progressMsg) {
  if (controller && textEncoder && progressMsg) {
    controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
      type: 'progress',
      source: 'Gemini Vision',
      message: progressMsg
    })}\n\n`));
  }

  const upperThreshold = typeof reqBody.upper_threshold === 'number' ? reqBody.upper_threshold : 0.85;
  const upperPct = Math.round(upperThreshold * 100);
  const pythonConfidence = typeof res.confidence === 'number' ? res.confidence : null;

  if (res.status === 'review' && pythonConfidence !== null && pythonConfidence >= upperThreshold * 100 && res.metadata) {
    try {
      const serviceUrl = config.taggerServiceUrl || 'http://127.0.0.1:5000';
      await originalFetch(`${serviceUrl}/api/apply-tag`, {
        method: 'POST',
        headers: getTaggerAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          path: reqBody.path,
          metadata: res.metadata,
          metadata_storage: reqBody.metadata_storage || 'sidecar'
        })
      });
      res.status = 'tagged';
      res.reason = `Auto-tagged by local pHash fallback (${pythonConfidence}% >= ${upperPct}%)`;
      if (controller && textEncoder) {
        controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
          type: 'progress',
          source: 'Python pHash Fallback',
          message: `✓ Match confirmed by local pHash (${pythonConfidence}% >= ${upperPct}%)`
        })}\n\n`));
      }
    } catch (applyErr) {
      if (typeof logger === 'function') {
        logger('WARN', 'TAGGER_HOOK', `Failed to apply pHash fallback tag via sidecar: ${applyErr.message}`);
      }
    }
  } else if (res.status === 'review' && typeof res.reason === 'string' && res.reason.includes('101%')) {
    res.reason = res.reason.replace(/101%/g, `${upperPct}%`);
  }

  return res;
}

/**
 * Evaluates candidate comic matches using Gemini Vision cover matching and metadata synthesis.
 */
async function evaluateWithGemini(ctx, originalFetch, logger, res, reqBody, config, controller, textEncoder) {
  const filePath = reqBody.path;
  const candidates = res.candidates || [];
  const upperThreshold = typeof reqBody.upper_threshold === 'number' ? reqBody.upper_threshold : 0.85;
  const lowerThreshold = typeof reqBody.lower_threshold === 'number' ? reqBody.lower_threshold : 0.80;

  const localCoverPath = await resolveLocalCover(ctx, filePath, logger);
  if (!localCoverPath) {
    return fallbackToPythonMatching(
      res, reqBody, config, originalFetch, logger, controller, textEncoder,
      'Local cover art unavailable; falling back to local pHash matching'
    );
  }

  let decision;
  try {
    decision = await matchCoverToCandidates({
      localCoverPath,
      candidates,
      apiKey: config.apiKey,
      model: config.model,
      thinkingLevel: 'minimal',
      logger
    });
  } catch (err) {
    return fallbackToPythonMatching(
      res, reqBody, config, originalFetch, logger, controller, textEncoder,
      `Gemini vision request failed (${err.message}); falling back to local pHash matching`
    );
  }

  if (decision.unavailable) {
    return fallbackToPythonMatching(
      res, reqBody, config, originalFetch, logger, controller, textEncoder,
      `Gemini vision unavailable (${decision.reason}); falling back to local pHash matching`
    );
  }

  if (decision.fallbackFrom && decision.modelUsed) {
    const fallbackMsg = `Cover matching fell back from ${decision.fallbackFrom} to ${decision.modelUsed}`;
    if (typeof logger === 'function') logger('INFO', 'TAGGER_HOOK', fallbackMsg);
    if (controller && textEncoder) {
      controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
        type: 'progress',
        source: 'Gemini Vision',
        message: fallbackMsg
      })}\n\n`));
    }
  }

  const { bestIndex, confidence, reason } = decision;
  const winner = (bestIndex >= 0 && bestIndex < candidates.length) ? candidates[bestIndex] : null;
  const winnerTitle = winner ? (winner.metadata?.title || winner.title || 'Unknown Title') : null;

  recordDecision(ctx, filePath, decision, winnerTitle);

  if (winner) {
    const pct = Math.round(confidence * 100);

    let finalMetadata = winner.metadata || {};
    const metaQuota = await checkAndIncrementQuota(ctx, config.dailyCap);
    if (metaQuota.allowed) {
      if (controller && textEncoder) {
        controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
          type: 'progress',
          source: 'Gemini AI',
          message: `Synthesizing canonical metadata with ${config.model || 'Gemini'}...`
        })}\n\n`));
      }

      let existingMeta = {};
      try {
        existingMeta = await getComicInfoFromArchive(filePath);
      } catch (_) {}

      let publisherCodex = [];
      try {
        if (ctx.db && typeof ctx.db.dbAll === 'function') {
          const rows = await ctx.db.dbAll("SELECT DISTINCT publisher FROM comics WHERE publisher IS NOT NULL AND publisher != '' AND publisher != 'Unknown Publisher'");
          publisherCodex = (rows || []).map(r => r.publisher).filter(Boolean);
        }
      } catch (_) {}

      try {
        const synthesized = await synthesizeMetadataWithGemini({
          winningCandidate: winner,
          allCandidates: candidates,
          filename: path.basename(filePath),
          existingMeta,
          publisherCodex,
          apiKey: config.apiKey,
          model: config.model,
          thinkingLevel: config.thinkingLevel
        });

        if (synthesized && typeof synthesized === 'object') {
          finalMetadata = synthesized;
          winner.metadata = synthesized;
          if (controller && textEncoder) {
            controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
              type: 'progress',
              source: 'Gemini AI',
              message: `✓ Metadata synthesized (Series: "${synthesized.Series}", Vol: ${synthesized.Volume || '1'}, Publisher: ${synthesized.Publisher})`
            })}\n\n`));
          }
        }
      } catch (synthErr) {
        logger('WARN', 'TAGGER_HOOK', `Metadata synthesis failed; using raw candidate data: ${synthErr.message}`);
      }
    }

    const displayTitle = finalMetadata.Series
      ? `${finalMetadata.Series} #${finalMetadata.Number || winner.issue || ''}`.trim()
      : (winnerTitle || 'Unknown Title');

    if (confidence >= upperThreshold) {
      if (controller && textEncoder) {
        controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
          type: 'progress',
          source: 'Gemini Vision',
          message: `✓ Match confirmed (${pct}% >= ${Math.round(upperThreshold * 100)}%): "${displayTitle}" - ${reason}`
        })}\n\n`));
      }

      try {
        const serviceUrl = config.taggerServiceUrl || 'http://127.0.0.1:5000';
        await originalFetch(`${serviceUrl}/api/apply-tag`, {
          method: 'POST',
          headers: getTaggerAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            path: filePath,
            metadata: finalMetadata,
            metadata_storage: reqBody.metadata_storage || 'sidecar'
          })
        });
      } catch (applyErr) {
        logger('WARN', 'TAGGER_HOOK', `Failed to apply tag via sidecar: ${applyErr.message}`);
      }

      res.status = 'tagged';
      res.matched_title = displayTitle;
      res.confidence = pct;
      res.metadata = finalMetadata;
      res.source = winner.source;
      res.matching_url = winner.matching_url || winner.source;
      res.reason = `Auto-tagged by Gemini Vision & Metadata AI (${pct}%): ${reason}`;
    } else if (confidence >= lowerThreshold) {
      if (controller && textEncoder) {
        controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
          type: 'progress',
          source: 'Gemini Vision',
          message: `ⓘ Review required (${pct}% in ${Math.round(lowerThreshold * 100)}%-${Math.round(upperThreshold * 100)}%): "${displayTitle}" - ${reason}`
        })}\n\n`));
      }

      winner.metadata = finalMetadata;
      const reordered = [winner, ...candidates.filter((_, idx) => idx !== bestIndex)];
      res.candidates = reordered;
      res.status = 'review';
      res.matched_title = displayTitle;
      res.confidence = pct;
      res.metadata = finalMetadata;
      res.source = winner.source;
      res.matching_url = winner.matching_url || winner.source;
      res.reason = `Needs Confirmation (Gemini Vision confidence: ${pct}% - ${reason})`;
    } else {
      if (controller && textEncoder) {
        controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
          type: 'progress',
          source: 'Gemini Vision',
          message: `✘ Match rejected (${pct}% < ${Math.round(lowerThreshold * 100)}%): ${reason}`
        })}\n\n`));
      }
      res.status = 'skipped';
      res.confidence = 0;
      res.reason = `Rejected by Gemini Vision: ${reason}`;
    }
  } else {
    if (controller && textEncoder) {
      controller.enqueue(textEncoder.encode(`data: ${JSON.stringify({
        type: 'progress',
        source: 'Gemini Vision',
        message: `✘ All candidates rejected by Gemini Vision: ${reason}`
      })}\n\n`));
    }
    res.status = 'skipped';
    res.confidence = 0;
    res.reason = `All candidates rejected by Gemini Vision: ${reason}`;
  }

  return res;
}

module.exports = {
  evaluateWithGemini
};
