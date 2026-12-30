/**
 * Lets the user say which sources really match a comic waiting for review.
 *
 * A match can combine several sources. Each keeps its own record and cover here, so leaving one
 * out combines the rest again: with Gemini when it is on, otherwise by the standard rules.
 */
const path = require('path');
const db = require('../../db');
const { ctLog } = require('../../logger');
const { getComicInfoFromArchive } = require('../metadata');
const { synthesizeMetadataDeterministic } = require('../metadata/merger');
const { synthesizeMetadataWithGemini } = require('../gemini-metadata');
const { loadGeminiConfig, checkAndIncrementQuota } = require('../gemini-tag/resolver');

const CONTINUITY_FIELDS = ['story_arc', 'story_arc_number', 'series_group', 'continuity_gemini_verified'];

function siteName(record) {
  const address = String(record.source_url || record.source || 'Unknown');
  try {
    return new URL(address).hostname.replace(/^www\./, '');
  } catch (_) {
    return address;
  }
}

function authorNames(record) {
  return Array.isArray(record.authors) ? record.authors.join(', ') : (record.authors || '');
}

/** What this one source says, for checking by eye when its cover does not load. */
function describeDetails(record) {
  const details = {
    Series: record.series,
    Issue: record.number || record.issue_number,
    Volume: record.volume,
    Title: record.title,
    Date: record.publish_date || record.cover_date || record.year,
    Publisher: record.publisher,
    Writer: record.writer || authorNames(record),
    Artist: record.penciller,
    Genre: record.genre
  };
  return Object.fromEntries(Object.entries(details).filter(([, value]) => value).map(([name, value]) => [name, String(value)]));
}

function describeSource(record) {
  const cover = String(record.cover_image_url || '').replace(/^http:/, 'https:');
  return {
    name: siteName(record),
    url: String(record.source_url || ''),
    cover: cover.startsWith('https:') ? cover : '',
    details: describeDetails(record),
    used: true
  };
}

/** The parts of a match that depend on its metadata. */
function describeMetadata(meta) {
  return {
    title: meta.title || (meta.series ? `${meta.series} #${meta.number || meta.issue || '?'}` : 'Unknown Title'),
    year: meta.publish_date ? new Date(meta.publish_date).getFullYear().toString() : (meta.year || 'Unknown Year'),
    issue: meta.issue || meta.number || '?',
    publisher: meta.publisher || 'Unknown Publisher',
    extra: meta.description ? meta.description.substring(0, 150) + '...' : null,
    coverUrl: meta.cover_image_url || null,
    fullMetadata: meta
  };
}

/** Turn a tagger candidate into a match for the review screen. */
function describeMatch(candidate) {
  const records = candidate.source_records || [];
  return {
    ...describeMetadata(candidate.metadata || {}),
    score: candidate.score,
    source: candidate.source,
    sources: records.map(describeSource),
    records
  };
}

/** Matches as sent to the browser, without the raw source records. */
function publicMatches(matches) {
  return (matches || []).map(({ records, ...match }) => match);
}

function toCandidate(record) {
  return {
    source: siteName(record),
    matching_url: record.source_url || '',
    metadata: {
      ...record,
      writer: record.writer || authorNames(record),
      cover_date: record.cover_date || record.publish_date || record.year || '',
      page_count: record.page_count || record.pages || ''
    }
  };
}

async function loadPublisherCodex() {
  const rows = await db.dbAll("SELECT DISTINCT publisher FROM comics WHERE publisher IS NOT NULL AND publisher != '' AND publisher != 'Unknown Publisher'");
  return (rows || []).map((row) => row.publisher).filter(Boolean);
}

async function combine(candidates, filePath) {
  const existingMeta = await getComicInfoFromArchive(filePath).catch(() => ({}));
  const publisherCodex = await loadPublisherCodex().catch(() => []);
  const shared = { allCandidates: candidates, existingMeta: existingMeta || {}, publisherCodex };

  const gemini = await loadGeminiConfig({ db });
  if (gemini.enabled && gemini.apiKey && gemini.termsAccepted) {
    try {
      const quota = await checkAndIncrementQuota({ db }, gemini.dailyCap);
      if (quota.allowed) {
        return await synthesizeMetadataWithGemini({
          ...shared,
          winningCandidate: candidates[0],
          filename: path.basename(filePath),
          apiKey: gemini.apiKey,
          model: gemini.model,
          thinkingLevel: gemini.thinkingLevel
        });
      }
      ctLog('ⓘ Daily Gemini limit reached. Combining sources by the standard rules');
    } catch (_) {
      ctLog('⚠ Gemini could not combine the sources. Using the standard rules');
    }
  }
  return synthesizeMetadataDeterministic(shared);
}

/** Combine a waiting match again from only the sources at the given places. */
async function chooseSources({ choice, used, getPending }) {
  const pending = getPending();
  const match = pending?.matches?.find((one) => one.choice === String(choice));
  if (!match) throw new Error('This match is no longer waiting for review');

  const records = match.records || [];
  const valid = Array.isArray(used) && used.length > 0
    && used.every((place) => Number.isInteger(place) && place >= 0 && place < records.length);
  if (!valid) {
    throw new Error('Keep at least one source ticked. If none match, choose another match or skip');
  }

  const kept = records.filter((_, place) => used.includes(place));
  const metadata = { ...await combine(kept.map(toCandidate), pending.filePath) };
  if (getPending() !== pending) throw new Error('This comic is no longer waiting for review');

  if (match.fullMetadata.continuity_gemini_verified) {
    for (const field of CONTINUITY_FIELDS) {
      if (match.fullMetadata[field]) metadata[field] = match.fullMetadata[field];
    }
  }
  const sources = match.sources.map((source, place) => ({ ...source, used: used.includes(place) }));
  const cover = sources.find((source) => source.used && source.cover);
  Object.assign(match, describeMetadata(metadata), { sources, coverUrl: cover ? cover.cover : null });
  ctLog(`ⓘ Match #${match.choice} now uses: ${sources.filter((s) => s.used).map((s) => s.name).join(', ')}`);
}

module.exports = {
  chooseSources,
  describeMatch,
  publicMatches
};
