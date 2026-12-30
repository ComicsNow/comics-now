/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');

const code = fs.readFileSync(path.join(__dirname, '../public/js/comictagger/match-sources.js'), 'utf8')
  .replace(/^import[^;]*;/gm, '')
  .replace(/export (async )?function/g, '$1function');
const load = (state, appendLocalCtLogLine) =>
  new Function('state', 'appendLocalCtLogLine', `${code}; return { renderMatchSources };`)(state, appendLocalCtLogLine);

const sources = (second = true) => [
  { name: 'one.example', url: 'https://one.example/4', details: { Series: 'Mock Series', Writer: '<i>Ann</i>' }, cover: 'https://img.example/1.jpg', used: true },
  { name: '<b>two</b>', url: 'javascript:alert(1)', details: { Series: 'Other Series' }, cover: '', used: second }
];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Source tick boxes on the Matches tab', () => {
  let onChanged;
  let log;

  beforeEach(() => {
    document.body.innerHTML = `<button id="ct-apply-btn"></button><table><tbody id="ct-match-body">
      <tr><td><input type="radio" class="ct-match-select" data-choice="1"></td><td></td></tr>
      <tr><td><input type="radio" class="ct-match-select" data-choice="2"></td><td></td></tr></tbody></table>`;
    onChanged = jest.fn();
    log = jest.fn();
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    load({ API_BASE_URL: '/base' }, log).renderMatchSources([
      { choice: '1', sources: sources() }, { choice: '2', sources: sources().slice(0, 1) }], onChanged);
  });

  test('shows a cover and tick box per source, only when there are several', () => {
    const boxes = document.querySelectorAll('.ct-source-check');
    expect(boxes).toHaveLength(2);
    expect([...boxes].every((box) => box.checked)).toBe(true);
    expect(document.querySelectorAll('.ct-source-choice img')).toHaveLength(1);
    expect(document.body.textContent).toContain('<b>two</b>');
  });

  test('shows what each source says beside its cover, with a link to its page', () => {
    const [first, second] = document.querySelectorAll('.ct-source-choice label');
    expect(first.textContent).toContain('Series: Mock Series');
    expect(first.textContent).toContain('Writer: <i>Ann</i>');
    expect(first.querySelector('a').href).toBe('https://one.example/4');
    expect(second.textContent).toContain('Series: Other Series');
    expect(second.querySelector('a')).toBeNull();
  });

  test('a cover that does not load leaves the details in place', () => {
    const [first] = document.querySelectorAll('.ct-source-choice label');
    first.querySelector('img').dispatchEvent(new Event('error'));
    expect(first.querySelector('img')).toBeNull();
    expect(first.textContent).toContain('Cover did not load');
    expect(first.textContent).toContain('Series: Mock Series');
  });

  test('unticking sends the sources still ticked and selects that match', async () => {
    document.querySelectorAll('.ct-source-check')[1].click();
    expect(document.getElementById('ct-apply-btn').disabled).toBe(true);
    await settle();
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe('/base/api/v1/tag-comics-now/sources');
    expect(JSON.parse(request.body)).toEqual({ choice: '1', used: [0] });
    expect(document.querySelector('.ct-match-select').checked).toBe(true);
    expect(document.getElementById('ct-apply-btn').disabled).toBe(false);
    expect(onChanged).toHaveBeenCalled();
  });

  test('a refused change is explained and the tick returns', async () => {
    fetch.mockResolvedValue({ ok: false, json: async () => ({ message: 'Keep at least one source ticked' }) });
    const box = document.querySelectorAll('.ct-source-check')[1];
    box.click();
    await settle();
    expect(box.checked).toBe(true);
    expect(log.mock.calls[0][0]).toContain('Keep at least one source ticked');
  });
});
