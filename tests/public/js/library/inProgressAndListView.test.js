const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function runEsm(code) {
  return execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: process.cwd(),
    encoding: 'utf8'
  }).trim();
}

describe('In Progress sorting in Publisher/Series view & List view UI', () => {
  describe('Issue 2 & 3: List view HTML structure in public/index.html', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'public/index.html'), 'utf8');

    test('smart-list-title is centered', () => {
      const match = html.match(/<div[^>]*>\s*<h2 id="smart-list-title"[^>]*><\/h2>\s*<\/div>/);
      expect(match).not.toBeNull();
      expect(match[0]).toContain('justify-center');
      expect(match[0]).toContain('text-center');
    });

    test('smart-list-view includes smart-list-alpha-filter edge-index', () => {
      const smartListSection = html.slice(
        html.indexOf('id="smart-list-view"'),
        html.indexOf('id="root-folder-list"')
      );
      expect(smartListSection).toContain('id="smart-list-alpha-filter"');
      expect(smartListSection).toContain('edge-index');
    });
  });

  describe('Issue 1: In Progress last-read sorting in Publisher and Series views', () => {
    test('sortPublisherNames sorts publishers by most recent lastReadAt when activeFilter is in-progress and sortOrder is last-read', () => {
      const out = runEsm(`
        import { sortPublisherNames } from './public/js/library/render/in-progress-sort.js';
        const publishersToShow = {
          'Alpha Comics': {
            series: {
              'Alpha Series': [
                { id: '1', name: 'Alpha #1', progress: { lastReadAt: 1000 } }
              ]
            }
          },
          'Zeta Comics': {
            series: {
              'Zeta Series': [
                { id: '2', name: 'Zeta #1', progress: { lastReadAt: 5000 } }
              ]
            }
          }
        };
        const result = sortPublisherNames(publishersToShow, 'in-progress', 'last-read');
        console.log(JSON.stringify(result));
      `);
      expect(JSON.parse(out)).toEqual(['Zeta Comics', 'Alpha Comics']);
    });

    test('publishers.js delegates sorting to sortPublisherNames', () => {
      const src = fs.readFileSync(path.join(process.cwd(), 'public/js/library/render/publishers.js'), 'utf8');
      expect(src).toContain('sortPublisherNames(publishersToShow)');
    });

    test('series.js sorts series by getMaxComicLastReadTimestamp when sortOrder is last-read', () => {
      const src = fs.readFileSync(path.join(process.cwd(), 'public/js/library/render/series.js'), 'utf8');
      expect(src).toContain('getMaxComicLastReadTimestamp');
      expect(src).toContain("sortOrder === 'last-read'");
    });
  });

  describe('Issue 3: renderAllComicsAsList renders alphabet scrubber', () => {
    test('alpha-list.js renders smart-list-alpha-filter in renderAllComicsAsList', () => {
      const src = fs.readFileSync(path.join(process.cwd(), 'public/js/library/alpha-list.js'), 'utf8');
      expect(src).toContain("document.getElementById('smart-list-alpha-filter')");
      expect(src).toContain('renderAlphaFilter(');
    });
  });
});
