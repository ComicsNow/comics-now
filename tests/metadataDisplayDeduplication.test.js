/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadClientScript(filepath, sandbox) {
  const dir = path.join(path.dirname(filepath), 'metadata');
  if (fs.existsSync(dir)) {
    const subs = ['sanitizer.js', 'form-fields.js', 'url-tagger.js', 'display.js'];
    for (const sub of subs) {
      const subPath = path.join(dir, sub);
      if (fs.existsSync(subPath)) {
        const subContent = fs.readFileSync(subPath, 'utf8')
          .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
          .replace(/\bexport\s+/g, '')
          .replace(/const\s+global\s*=/g, 'var global =')
          .replace(/const\s+renderContent\s*=/g, 'var renderContent =')
          .replace(/const\s+safeHtml\s*=/g, 'var safeHtml =')
          .replace(/const\s+clear\s*=/g, 'var clear =');
        vm.createContext(sandbox);
        new vm.Script(subContent).runInContext(sandbox);
      }
    }
  }

  const fileContent = fs.readFileSync(filepath, 'utf8');
  const cleanContent = fileContent
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/\bexport\s+/g, '')
    .replace(/const\s+global\s*=/g, 'var global =')
    + '\nwindow.renderMetadataDisplay = renderMetadataDisplay;\nwindow.sanitizeMetadata = sanitizeMetadata;\n';
  const script = new vm.Script(cleanContent);
  vm.createContext(sandbox);
  script.runInContext(sandbox);
  return sandbox;
}

describe('Frontend Metadata Display - Canonical Key Deduplication', () => {
  let sandbox;

  beforeEach(() => {
    document.body.innerHTML = `
      <form id="metadata-form">
        <div id="save-status"></div>
      </form>
    `;

    sandbox = {
      window: {
        syncManager: { userRole: 'admin' },
        currentMetadata: {},
        metadataForm: document.getElementById('metadata-form')
      },
      document,
      console,
      state: {
        syncManager: { userRole: 'admin' },
        metadataHasUnsavedChanges: false,
        metadataForm: document.getElementById('metadata-form')
      },
      escapeHtml: (s) => String(s || '')
    };
  });

  it('deduplicates dual-cased metadata so only canonical PascalCase inputs are rendered', () => {
    loadClientScript(path.join(__dirname, '../public/js/metadata.js'), sandbox);

    const dualCasedData = {
      // PascalCase
      Title: 'The Hidden Wanderer',
      Series: 'The Hidden Wanderer Omnibus',
      Number: '1',
      Publisher: 'DC Comics',
      Writer: 'John Broome',
      Summary: 'The greatest supernatural adventures.',
      Year: '2023',
      CoverDate: '2023-08',
      // Lowercase / snake_case duplicates
      title: 'The Hidden Wanderer',
      series: 'The Hidden Wanderer Omnibus',
      number: '1',
      issue: '1',
      issue_number: '1',
      issue_title: 'The Hidden Wanderer',
      publisher: 'DC Comics',
      writer: 'John Broome',
      description: 'The greatest supernatural adventures.',
      summary: 'The greatest supernatural adventures.',
      year: '2023',
      cover_date: '2023-08',
      publish_date: '2023-08'
    };

    sandbox.window.renderMetadataDisplay(dualCasedData, true);

    const form = document.getElementById('metadata-form');

    // Canonical fields should exist
    expect(form.querySelector('[name="Series"]')).not.toBeNull();
    expect(form.querySelector('[name="Number"]')).not.toBeNull();
    expect(form.querySelector('[name="Publisher"]')).not.toBeNull();
    expect(form.querySelector('[name="Writer"]')).not.toBeNull();
    expect(form.querySelector('[name="Summary"]')).not.toBeNull();

    // Duplicate lowercase fields MUST NOT exist in the form
    expect(form.querySelector('[name="series"]')).toBeNull();
    expect(form.querySelector('[name="title"]')).toBeNull();
    expect(form.querySelector('[name="number"]')).toBeNull();
    expect(form.querySelector('[name="issue"]')).toBeNull();
    expect(form.querySelector('[name="issue_number"]')).toBeNull();
    expect(form.querySelector('[name="issue_title"]')).toBeNull();
    expect(form.querySelector('[name="publisher"]')).toBeNull();
    expect(form.querySelector('[name="writer"]')).toBeNull();
    expect(form.querySelector('[name="description"]')).toBeNull();
    expect(form.querySelector('[name="summary"]')).toBeNull();
    expect(form.querySelector('[name="year"]')).toBeNull();
    expect(form.querySelector('[name="cover_date"]')).toBeNull();
    expect(form.querySelector('[name="publish_date"]')).toBeNull();
  });

  it('does not strip or remove Title when manually updating or rendering metadata even if Title matches series', () => {
    loadClientScript(path.join(__dirname, '../public/js/metadata.js'), sandbox);

    const manualData = {
      Title: 'Nightward #45',
      Series: 'Nightward',
      Number: '45',
      Publisher: 'DC Comics'
    };

    sandbox.window.currentMetadata = manualData;
    sandbox.window.renderMetadataDisplay(manualData, true, { preserveTitle: true });

    const form = document.getElementById('metadata-form');
    const titleInput = form.querySelector('[name="Title"]');
    expect(titleInput).not.toBeNull();
    expect(titleInput.value).toBe('Nightward #45');
    expect(manualData.Title).toBe('Nightward #45');
  });

  it('preserves generic volume/issue titles like "vol 1" when editing series like "Mammal"', () => {
    loadClientScript(path.join(__dirname, '../public/js/metadata.js'), sandbox);

    const animalData = {
      Title: 'vol 1',
      Series: 'Mammal',
      Number: '1',
      Publisher: 'DC Comics'
    };

    sandbox.window.currentMetadata = animalData;
    sandbox.window.renderMetadataDisplay(animalData, true, { preserveTitle: true });

    const form = document.getElementById('metadata-form');
    const titleInput = form.querySelector('[name="Title"]');
    expect(titleInput).not.toBeNull();
    expect(titleInput.value).toBe('vol 1');
    expect(animalData.Title).toBe('vol 1');
  });
});
