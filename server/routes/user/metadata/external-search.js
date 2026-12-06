/**
 * User Metadata External Search Route
 *
 * Handles GET /api/v1/search/external forwarding credentials, year, and issueNumber
 * to the Python tagger sidecar's /api/search endpoint.
 */
const cryptoVault = require('../../../utils/crypto-vault');
const {
  getConfig,
  getGoogleBooksApiKey,
  getHardcoverApiKey,
  getMetronPassword,
  getGcdPassword
} = require('../../../config');
const { sanitizeMetadata } = require('../../../services/metadata');
const { getTaggerAuthHeaders } = require('../../../services/tagger-process');

function attachExternalSearchRoutes(router, deps) {
  const { formatErrorMessage, getComicVineApiKey } = deps;
  const adminGuard = deps?.requireAdminAuth || deps?.requireAdmin;
  const adminMw = typeof adminGuard === 'function' ? [adminGuard] : [];

  router.get('/api/v1/search/external', ...adminMw, async (req, res) => {
    try {
      const { source = 'all', query = '', year = '', issueNumber = '' } = req.query;
      if (!query) {
        return res.status(400).json({ message: 'Query is required' });
      }

      const config = getConfig();
      const sidecarUrl = config.taggerServiceUrl || 'http://localhost:5000';
      const requestBody = { source, query };

      if (year && String(year).trim()) {
        requestBody.year = String(year).trim();
      }
      if (issueNumber && String(issueNumber).trim()) {
        requestBody.issue_number = String(issueNumber).trim();
      }

      const rawCvApiKey = (typeof getComicVineApiKey === 'function' ? getComicVineApiKey() : null)
        || config.comicVineApiKey || process.env.COMICVINE_API_KEY || '';
      const cvApiKey = (cryptoVault.decrypt(rawCvApiKey) || rawCvApiKey || '').trim();
      if ((source === 'all' || source === 'comicvine' || source === 'gcd') && cvApiKey) {
        requestBody.comicvine_api_key = cvApiKey;
      }

      const rawGbApiKey = (typeof getGoogleBooksApiKey === 'function' ? getGoogleBooksApiKey() : null)
        || config.googleBooksApiKey || process.env.GOOGLE_BOOKS_API_KEY || '';
      const gbApiKey = (cryptoVault.decrypt(rawGbApiKey) || rawGbApiKey || '').trim();
      if (gbApiKey) {
        requestBody.google_books_api_key = gbApiKey;
      }

      const rawHcApiKey = (typeof deps?.getHardcoverApiKey === 'function' ? deps.getHardcoverApiKey() : null)
        || (typeof getHardcoverApiKey === 'function' ? getHardcoverApiKey() : null)
        || config.hardcoverApiKey || process.env.HARDCOVER_API_KEY || '';
      const hcApiKey = (cryptoVault.decrypt(rawHcApiKey) || rawHcApiKey || '').trim();
      if ((source === 'all' || source === 'hardcover' || source === 'src-hardcover' || source === 'hc') && hcApiKey) {
        requestBody.hardcover_api_key = hcApiKey;
      }

      const metronUser = config.metronUser || (typeof config.getMetronUser === 'function' ? config.getMetronUser() : '') || process.env.METRON_USER || '';
      const rawMetronPass = (typeof getMetronPassword === 'function' ? getMetronPassword() : null)
        || config.metronPassword || config.metronPass || process.env.METRON_PASSWORD || process.env.METRON_PASS || '';
      const metronPass = (cryptoVault.decrypt(rawMetronPass) || rawMetronPass || '').trim();
      if ((source === 'all' || source === 'metron' || source === 'gcd') && metronUser && metronPass) {
        requestBody.metron_user = metronUser;
        requestBody.metron_pass = metronPass;
      }

      const gcdUser = config.gcdUser || (typeof config.getGcdUser === 'function' ? config.getGcdUser() : '') || process.env.GCD_USER || '';
      const rawGcdPass = (typeof getGcdPassword === 'function' ? getGcdPassword() : null)
        || config.gcdPassword || config.gcdPass || process.env.GCD_PASSWORD || process.env.GCD_PASS || '';
      const gcdPass = (cryptoVault.decrypt(rawGcdPass) || rawGcdPass || '').trim();
      if ((source === 'all' || source === 'gcd') && gcdUser && gcdPass) {
        requestBody.gcd_user = gcdUser;
        requestBody.gcd_pass = gcdPass;
      }

      const response = await fetch(`${sidecarUrl}/api/search`, {
        method: 'POST',
        headers: getTaggerAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(requestBody)
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(errText || `Sidecar returned status ${response.status}`);
      }

      const results = await response.json();

      const filteredResults = Array.isArray(results) ? results.filter(item => {
        const itemSource = item.source || source;
        if (itemSource === 'gcd') {
          const num = String(item.number || item.issue_number || '');
          const title = String(item.title || '');
          if (/#?\[\s*nn\s*\]/i.test(num) || /#?\[\s*nn\s*\]/i.test(title)) {
            return false;
          }
        }
        return true;
      }) : [];

      const mappedResults = filteredResults.map((item, idx) => {
        const rawCover = item.cover_image_url || item.cover_url || '';
        const coverUrl = rawCover || '';
        const itemSource = item.source || source;

        const fullMetadata = {
          Title: item.title || '',
          Series: item.series || '',
          Volume: item.volume || '',
          Number: item.number || item.issue_number || '',
          Year: item.year || '',
          PageCount: item.pages || item.page_count || '',
          Summary: item.description || '',
          Publisher: item.publisher || '',
          Writer: item.writer || (Array.isArray(item.authors) ? item.authors.join(', ') : (item.authors || '')),
          Penciller: item.penciller || '',
          Inker: item.inker || '',
          Colorist: item.colorist || '',
          Letterer: item.letterer || '',
          CoverArtist: item.cover_artist || '',
          Editor: item.editor || '',
          Genre: item.genre || (Array.isArray(item.genres) ? item.genres.join(', ') : (item.genres || '')),
          ISBN: item.isbn || '',
          Characters: Array.isArray(item.characters) ? item.characters.join(', ') : (item.characters || ''),
          Teams: Array.isArray(item.teams) ? item.teams.join(', ') : (item.teams || ''),
          Locations: Array.isArray(item.locations) ? item.locations.join(', ') : (item.locations || ''),
          'Cover Date': item.publish_date || '',
          Web: item.source_url || ''
        };

        sanitizeMetadata(fullMetadata);

        return {
          type: 'issue',
          id: `external-${itemSource}-${idx}`,
          source: itemSource,
          name: fullMetadata.Title || fullMetadata.Series || item.title || 'Unknown Title',
          volumeName: fullMetadata.Series || item.series || '',
          issueNumber: fullMetadata.Number || item.number || item.issue_number || '',
          publisher: fullMetadata.Publisher || item.publisher || '',
          coverDate: item.publish_date || '',
          image: coverUrl ? {
            thumb_url: coverUrl,
            medium_url: coverUrl,
            super_url: coverUrl,
            original_url: coverUrl
          } : null,
          fullMetadata
        };
      });

      return res.json({ results: mappedResults, total: mappedResults.length });
    } catch (e) {
      return res.status(500).json({ message: formatErrorMessage(e, req, 'Failed to search external source') });
    }
  });
}

module.exports = {
  attachExternalSearchRoutes
};
