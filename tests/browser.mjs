import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : 'playwright');
const base = process.env.APP_URL || 'http://localhost:3000/alternate-self/';
const output = resolve(process.env.BROWSER_OUTPUT || '.qa');
const fixtures = resolve(output, 'fixtures');
const screenshots = resolve(output, 'screenshots');
await mkdir(fixtures, { recursive: true });
await mkdir(screenshots, { recursive: true });

function ffmpeg(args) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-filter_threads', '1', ...args], { stdio: 'inherit' });
}

// Generate original stand-in footage with geometry, visible frame counters, and distinct audio onsets.
const past = resolve(fixtures, 'First introduction.mp4');
const present = resolve(fixtures, 'Six months later.mp4');
const side = resolve(fixtures, 'Side angle.mp4');
const silent = resolve(fixtures, 'Silent rehearsal.wav');
const voicePast = resolve(fixtures, 'Early voice.wav');
const voicePresent = resolve(fixtures, 'Current voice.wav');
const font = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
function video(file, width, height, seconds, delay, color, hue, audio = true) {
  const x = Math.floor(width * .5);
  const y = Math.floor(height * .42);
  const body = Math.floor(width * .34);
  const head = Math.floor(width * .14);
  const filters = [
    `drawgrid=w=48:h=48:t=1:c=0xffffff@0.07`,
    `drawbox=x=0:y=ih*0.71:w=iw:h=ih*0.29:color=0x101411@0.45:t=fill`,
    `drawbox=x=${Math.floor(width * .13)}:y=${Math.floor(height * .15)}:w=${Math.floor(width * .74)}:h=${Math.floor(height * .7)}:color=0xffffff@0.18:t=2`,
    `drawbox=x=${x - Math.floor(body / 2)}:y=${y + head}:w=${body}:h=${Math.floor(height * .34)}:color=0x${hue}:t=fill`,
    `drawbox=x=${x - Math.floor(head / 2)}:y=${y - Math.floor(head / 4)}:w=${head}:h=${Math.floor(height * .20)}:color=0xbfc5b3:t=fill`,
    `drawbox=x=${x - Math.floor(head / 2)}:y=${y - Math.floor(head / 4)}:w=${head}:h=${Math.floor(height * .057)}:color=0x28352a:t=fill`,
    `drawtext=fontfile=${font}:text=SYNTHETIC FIXTURE:x=15:y=h-54:fontsize=13:fontcolor=white@0.8`,
    `drawtext=fontfile=${font}:text='Frame %{n}':x=15:y=h-34:fontsize=18:fontcolor=white`,
    `drawtext=fontfile=${font}:text='·':x=w*0.61+sin(t*3)*w*0.12:y=h*0.59:fontsize=48:fontcolor=white@0.6`,
  ].join(',');
  const tracks = audio ? ['-f', 'lavfi', '-i', `sine=frequency=${delay === 4 ? 350 : 570}:sample_rate=48000`,
    '-af', `adelay=${delay * 1000}:all=1`, '-c:a', 'aac'] : ['-an'];
  ffmpeg(['-f', 'lavfi', '-i', `color=c=0x${color}:size=${width}x${height}:rate=24`, ...tracks,
    '-vf', filters, '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-movflags', '+faststart', file]);
}
function wav(file, tone, delay, seconds) {
  ffmpeg(['-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=24000`, '-af',
    `adelay=${delay * 1000}:all=1,volume=${tone ? 0.6 : 0}`, '-t', String(seconds), '-threads', '1', file]);
}
video(past, 800, 450, 12, 4, '354941', '7c9b84');
video(present, 410, 600, 8, 1, '51463b', '8d765a');
video(side, 640, 360, 7, 0, '384a55', '7695a5', false);
wav(voicePast, 430, 4, 10);
wav(voicePresent, 640, 1, 7);
wav(silent, 0, 0, 6);

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const diagnostics = [];
const groupsDone = [];
const syncNumbers = {};
const report = message => { groupsDone.push(message); console.log(`PASS ${message}`); };
const choose = (page, name) => page.getByRole('button', { name, exact: true });
const waitVisible = locator => locator.waitFor({ state: 'visible' });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function poll(read, check, label, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let value;
  do {
    value = await read();
    if (check(value)) return value;
    await delay(45);
  } while (Date.now() < deadline);
  assert.fail(`${label}: ${JSON.stringify(value)}`);
}

function track(page) {
  page.on('pageerror', error => diagnostics.push(error.message));
  page.on('console', message => { if (message.type() === 'error') diagnostics.push(message.text()); });
}
async function newPage(viewport = { width: 1366, height: 768 }, configuration = {}) {
  const context = await browser.newContext({ viewport, permissions: ['camera', 'microphone'], ...configuration });
  await context.addInitScript(() => {
    window.testStreams = [];
    if (navigator.mediaDevices?.getUserMedia) {
      const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        const stream = await native(constraints);
        window.testStreams.push(stream);
        return stream;
      };
    }
  });
  const page = await context.newPage();
  track(page);
  await page.goto(base);
  await waitVisible(page.getByRole('heading', { name: 'Meet your past self.' }));
  return { context, page };
}
async function importFiles(page, files, dates, groupName) {
  await waitVisible(page.locator('#media-files'));
  await page.locator('#media-files').setInputFiles(files);
  await waitVisible(page.locator('#save-takes'));
  if (groupName) await page.locator('#capture-group-name').fill(groupName);
  if (dates?.length === 1) await page.locator('#take-date').fill(dates[0]);
  if (dates?.length > 1) {
    for (const [i, date] of dates.entries()) await page.locator(`[data-file-date="${i}"]`).fill(date);
  }
  await page.locator('#save-takes').click();
  await waitVisible(page.getByRole('heading', { name: /recording[s]? saved/i }));
}
async function openGroup(page, name) {
  const side = page.locator('#side-collections').getByRole('button', { name, exact: true });
  await side.click();
  await waitVisible(page.getByRole('heading', { name, exact: true }));
}
async function enableVideo(page) {
  await choose(page, 'Enable camera and mic').click();
  await waitVisible(choose(page, 'Start recording'));
  assert.equal(await page.locator('#live').evaluate(el => el.muted && el.srcObject.getTracks().length === 2), true);
}
async function recordVideo(page, title, group, beforeStart) {
  await enableVideo(page);
  if (group) await page.locator('#capture-group-name').fill(group);
  await page.locator('#take-title').fill(title);
  if (beforeStart) await beforeStart();
  await choose(page, 'Start recording').click();
  await waitVisible(choose(page, 'Stop recording'));
  await delay(930);
  await choose(page, 'Stop recording').click();
  await waitVisible(page.locator('#review-media'));
  assert.equal(await page.evaluate(() => testStreams.at(-1).getTracks().every(track => track.readyState === 'ended')), true);
  await page.locator('#save-takes').click();
  await waitVisible(page.getByRole('heading', { name: 'Recording saved' }));
}
async function compareReady(page) {
  await waitVisible(page.locator('#seek'));
  await poll(() => page.locator('#seek').isEnabled(), Boolean, 'comparison controls enabled');
  return page.locator('[data-media]');
}
const positions = page => page.locator('[data-media]').evaluateAll(items => items.map(el => el.currentTime));
const audioFlags = page => page.locator('[data-media]').evaluateAll(items => items.map(el => el.muted));

async function captureScreens(page, names) {
  for (const [tag, width, height] of names) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(() => {
      const monitors = [...document.querySelectorAll('.monitor')];
      return {
        width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
        monitors: monitors.map(node => {
          const { x, right, width } = node.getBoundingClientRect();
          const video = node.querySelector('video');
          return { x, right, width, fit: video ? getComputedStyle(video).objectFit : null };
        }),
      };
    });
    assert.ok(metrics.scroll <= metrics.width, `Horizontal overflow at ${tag}: ${JSON.stringify(metrics)}`);
    assert.ok(metrics.monitors.every(item => item.x >= 0 && item.right <= width && item.width > 100 && item.fit === 'contain'));
    await page.screenshot({ path: resolve(screenshots, `${tag}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
}

try {
  const { context, page } = await newPage();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    localStorage.setItem('unrelated:test', 'preserve');
    await (await caches.open('another-app')).put('other-file', new Response('preserve'));
  });
  await choose(page, 'New recording').click();
  await enableVideo(page);
  await page.locator('#countdown').selectOption('3');
  await choose(page, 'Start recording').click();
  await waitVisible(page.locator('#countdown-display'));
  await choose(page, 'Cancel').click();
  await waitVisible(choose(page, 'Enable camera and mic'));
  assert.equal(await page.evaluate(() => testStreams.at(-1).getTracks().every(track => track.readyState === 'ended')), true);
  await page.locator('#countdown').selectOption('0');
  await recordVideo(page, 'First camera take', 'Practice takes');
  await choose(page, 'Record again').click();
  await recordVideo(page, 'Second camera take');
  await choose(page, 'Compare now').click();
  await compareReady(page);
  await choose(page, 'Play').click();
  await poll(() => positions(page), value => value.every(time => time > 0.25), 'recorded WebM pair plays');
  if (await choose(page, 'Pause').isVisible()) await choose(page, 'Pause').click();
  report('A — two synthetic camera/mic recordings, cancellation cleanup, explicit save and playable immediate comparison');

  await choose(page, 'Import media').click();
  await page.locator('#capture-group').selectOption('');
  await importFiles(page, [past, present], ['2025-01-09', '2025-07-09'], 'English communication');
  await choose(page, 'Compare now').click();
  await compareReady(page);
  assert.equal(await page.locator('.time-apart').textContent(), '6 months apart');
  await poll(() => page.locator('[data-media]').evaluateAll(items => items.map(el => [el.videoWidth, el.videoHeight])),
    sizes => sizes[0][0] === 800 && sizes[1][1] === 600, 'landscape and portrait video sizes');
  await choose(page, 'Overlay').click();
  await page.locator('#blend').fill('32');
  assert.equal(await page.locator('.stage').evaluate(el => el.style.getPropertyValue('--opacity')), '32%');
  await choose(page, 'Split').click();
  await page.locator('.split-drag').fill('68');
  assert.equal(await page.locator('.stage').evaluate(el => el.style.getPropertyValue('--split')), '68%');
  await choose(page, 'Switch').click();
  await choose(page, 'Show past').click();
  const priorPosition = await positions(page);
  await choose(page, 'Show present').click();
  assert.deepEqual(await positions(page), priorPosition);
  assert.deepEqual(await audioFlags(page), [true, false]);
  await choose(page, 'Side by side').click();

  await choose(page, 'Align moments').click();
  await page.getByRole('slider', { name: 'Past self position', exact: true }).fill('4');
  await page.locator('[data-align-index="0"] [data-mark]').click();
  await page.getByRole('slider', { name: 'Present self position', exact: true }).fill('1');
  await page.locator('[data-align-index="1"] [data-mark]').click();
  await choose(page, 'Lock alignment').click();
  await waitVisible(page.getByText('Alignment locked · equal speed', { exact: true }).first());
  assert.deepEqual(await positions(page), [4, 1]);
  await choose(page, 'Align moments').click();
  await choose(page, 'Play').click();
  const aroundTwo = await poll(() => positions(page), value => value[0] >= 6, 'media clock reaches 6 seconds');
  assert.ok(Math.abs(aroundTwo[0] - aroundTwo[1] - 3) < 0.16);
  assert.ok(Math.abs(aroundTwo[1] - 3) < 0.20);
  syncNumbers.afterTwoSeconds = aroundTwo;
  await choose(page, 'Past voice').click();
  assert.deepEqual(await audioFlags(page), [false, true]);
  await choose(page, 'Present voice').click();
  assert.deepEqual(await audioFlags(page), [true, false]);
  await choose(page, 'Mute').click();
  assert.deepEqual(await audioFlags(page), [true, true]);
  await choose(page, 'Present voice').click();
  await choose(page, 'Pause').click();
  await page.locator('#seek').fill('0.625');
  const afterSeek = await positions(page);
  assert.ok(Math.abs(afterSeek[0] - afterSeek[1] - 3) < 0.03);
  syncNumbers.afterSharedSeek = afterSeek;
  await choose(page, 'Play').click();
  await poll(() => positions(page), value => value[0] > afterSeek[0] + .2 && Math.abs(value[0] - value[1] - 3) < .16, 'playback remains aligned after seeking');
  await choose(page, 'Pause').click();
  await page.locator('#seek').fill('0.96');
  await choose(page, 'Play').click();
  await poll(() => page.locator('#play').getAttribute('aria-label'), value => value === 'Play', 'stop at shorter take’s end');
  assert.deepEqual((await positions(page)).map(Math.round), [11, 8]);
  await choose(page, 'In sequence').click();
  await choose(page, 'Playback options').click();
  await page.locator('#seek').fill('0.2');
  await choose(page, 'Set range start').click();
  await page.locator('#seek').fill('0.3');
  await choose(page, 'Set range end').click();
  await choose(page, 'Replay').click();
  await poll(() => page.locator('.stage').getAttribute('data-active'), value => value === '1', 'sequential phrase reaches present clip');
  await poll(() => page.locator('#play').getAttribute('aria-label'), value => value === 'Play', 'sequential phrase ends');
  await choose(page, 'Clear range').click();
  await choose(page, 'Playback options').click();
  await choose(page, 'Side by side').click();
  await page.locator('#seek').fill('0.375');

  const snapshot = page.waitForEvent('download');
  await choose(page, 'Export comparison image').click();
  assert.equal((await snapshot).suggestedFilename(), 'alternate-self-comparison.png');
  await choose(page, 'Playback options').click();
  await page.locator('#seek').fill('0.375');
  await choose(page, 'Set range start').click();
  await page.locator('#seek').fill('0.55');
  await choose(page, 'Set range end').click();
  const rendered = page.waitForEvent('download');
  await choose(page, 'Export comparison clip').click();
  const download = await rendered;
  assert.match(download.suggestedFilename(), /\.(webm|mp4)$/);
  const moviePath = resolve(fixtures, download.suggestedFilename());
  await download.saveAs(moviePath);
  ffmpeg(['-i', moviePath, '-map', '0:v:0', '-map', '0:a:0', '-t', '0.2', '-f', 'null', '-']);
  const samples = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.2', '-i', moviePath,
    '-map', '0:a:0', '-t', '0.5', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-']);
  function magnitude(frequency) {
    let sine = 0, cosine = 0;
    for (let i = 0; i < samples.length / 4; i++) {
      const angle = 2 * Math.PI * frequency * i / 8000;
      const sample = samples.readFloatLE(i * 4);
      sine += Math.sin(angle) * sample;
      cosine += Math.cos(angle) * sample;
    }
    return Math.hypot(sine, cosine);
  }
  assert.ok(magnitude(570) > magnitude(350) * 5 && magnitude(570) > 1, 'locally rendered clip contains the selected voice signal');
  await choose(page, 'Clear range').click();
  await choose(page, 'Playback options').click();
  await page.locator('#seek').fill('0.375');
  await choose(page, 'Fullscreen').click();
  assert.equal(await page.evaluate(() => document.fullscreenElement?.className), 'studio');
  await choose(page, 'Fullscreen').click();
  await captureScreens(page, [['compare-1366x768', 1366, 768], ['compare-1920x1080', 1920, 1080],
    ['compare-390x844', 390, 844], ['compare-844x390', 844, 390], ['compare-320x640', 320, 640]]);
  report('B — dated video import, five views, voice isolation, 4s/1s alignment, seek, early boundary, excerpt, fullscreen, PNG export and an A/V comparison clip with the selected tone');

  await choose(page, 'Recreate the past recording').click();
  await recordVideo(page, 'Recreated introduction', null, async () => {
    await page.locator('#reference-time').fill('4');
    await page.locator('[data-reference="opacity"]').fill('60');
    await page.locator('[data-reference="scale"]').fill('112');
    await page.locator('#reference-mirror').check();
    const overlay = page.locator('#reference-overlay');
    await poll(() => overlay.evaluate(el => [el.hidden, el.width, el.style.opacity, el.style.transform]),
      value => value[0] === false && value[1] === 800 && value[2] === '0.6' && value[3].includes('-1'), 'recreation overlay is live, seekable and mirrored');
    const pixel = await overlay.evaluate(el => Array.from(el.getContext('2d').getImageData(30, 30, 1, 1).data));
    assert.equal(pixel.at(-1), 255);
    await poll(() => page.locator('#live').evaluate(el => el.readyState), ready => ready >= 2, 'camera frame rendered');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: resolve(screenshots, 'recreate-1366x768.png'), fullPage: true });
  });
  await choose(page, 'Compare now').click();
  await compareReady(page);
  assert.match(await page.locator('.stage').textContent(), /First introduction.*Recreated introduction/s);
  report('C — selected an original reference frame, adjusted its overlay and saved a linked raw capture');

  await openGroup(page, 'English communication');
  await page.locator('#collection-import').click();
  await importFiles(page, [side, silent], ['2025-09-16', '2025-11-02']);
  await choose(page, 'Open collection').click();
  assert.equal(await page.locator('.recording-row').count(), 5);
  assert.match(await page.locator('.recording-row').filter({ hasText: 'First introduction' }).textContent(), /Baseline/);
  await page.screenshot({ path: resolve(screenshots, 'collection-1366x768.png'), fullPage: true });
  await choose(page, 'Play progression').click();
  await waitVisible(page.getByRole('heading', { name: 'Through the years.' }));
  assert.equal(await page.locator('[data-progression]').count(), 5);
  await page.locator('#excerpt-length').selectOption('5');
  await choose(page, 'Play excerpts').click();
  await poll(() => page.locator('[data-progression][aria-current="true"]').getAttribute('data-progression'), value => value === '1', 'progression advances chronologically');
  await page.locator('[data-progression="4"]').click();
  await poll(() => page.locator('[data-progression][aria-current="true"]').getAttribute('data-progression'), value => value === '4', 'progression jumps to final recording');
  await choose(page, 'Compare first and latest').click();
  await compareReady(page);
  assert.match(await page.locator('.stage').textContent(), /First introduction.*Recreated introduction/s);
  await openGroup(page, 'English communication');
  const backup = page.waitForEvent('download');
  await page.getByText('Manage', { exact: true }).click();
  await choose(page, 'Complete collection backup').click();
  const backupPath = resolve(fixtures, 'collection.asbackup');
  await (await backup).saveAs(backupPath);
  const metadata = page.waitForEvent('download');
  await page.getByText('Manage', { exact: true }).click();
  await choose(page, 'Metadata-only backup').click();
  const metadataPath = resolve(fixtures, 'collection.json');
  await (await metadata).saveAs(metadataPath);
  report('D — five recordings in a collection, chronological excerpts, baseline and first/latest comparison');

  const restored = await newPage();
  await choose(restored.page, 'Storage & backup').click();
  await restored.page.locator('#restore-file').setInputFiles(backupPath);
  await choose(restored.page, 'Restore backup').click();
  await waitVisible(restored.page.getByRole('heading', { name: 'English communication', exact: true }));
  assert.equal(await restored.page.locator('.recording-row').count(), 5);
  const resaved = await restored.page.evaluate(async () => {
    const open = indexedDB.open('alternate-self-library');
    const db = await new Promise(resolve => { open.onsuccess = () => resolve(open.result); });
    const takesRequest = db.transaction('recordings').objectStore('recordings').getAll();
    const takes = await new Promise(resolve => { takesRequest.onsuccess = () => resolve(takesRequest.result); });
    const take = takes.find(item => item.name === 'First introduction');
    const blobRequest = db.transaction('media').objectStore('media').get(take.id);
    const data = await new Promise(resolve => { blobRequest.onsuccess = () => resolve(blobRequest.result); });
    return Array.from(new Uint8Array(await data.blob.arrayBuffer()));
  });
  assert.deepEqual(Buffer.from(resaved), await readFile(past));
  const baseline = restored.page.locator('.recording-row').filter({ hasText: 'First introduction' });
  const later = restored.page.locator('.recording-row').filter({ hasText: 'Six months later' });
  await baseline.getByRole('checkbox').check();
  await later.getByRole('checkbox').check();
  await choose(restored.page, 'Compare selected').click();
  await compareReady(restored.page);
  assert.deepEqual(await positions(restored.page), [4, 1]);
  await choose(restored.page, 'Play').click();
  await poll(() => positions(restored.page), value => value[0] > 4.2 && value[1] > 1.2, 'restored original files play');

  await choose(restored.page, 'Storage & backup').click();
  const truncated = resolve(fixtures, 'truncated.asbackup');
  const bytes = await readFile(backupPath);
  await writeFile(truncated, bytes.subarray(0, bytes.length - 15));
  await restored.page.locator('#restore-file').setInputFiles(truncated);
  await waitVisible(restored.page.getByRole('status').getByText(/incomplete/));
  await restored.page.locator('#restore-file').setInputFiles(backupPath);
  await choose(restored.page, 'Restore backup').click();
  await waitVisible(restored.page.getByRole('heading', { name: 'English communication', exact: true }));
  assert.equal(await restored.page.locator('#side-collections button').count(), 2);
  assert.equal(await restored.page.locator('.recording-row').count(), 5);
  await restored.context.close();

  const metadataOnly = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true });
  await choose(metadataOnly.page, 'Storage & backup').tap();
  await metadataOnly.page.locator('#restore-file').setInputFiles(metadataPath);
  await choose(metadataOnly.page, 'Restore backup').click();
  await waitVisible(metadataOnly.page.getByRole('heading', { name: 'English communication', exact: true }));
  assert.equal(await metadataOnly.page.getByRole('button', { name: 'Relink original file', exact: true }).count(), 5);
  const relinkRow = metadataOnly.page.locator('.recording-row').filter({ hasText: 'First introduction' });
  await relinkRow.getByRole('button', { name: 'Relink original file' }).tap();
  await metadataOnly.page.locator('dialog input[type=file]').setInputFiles(past);
  await choose(metadataOnly.page, 'Relink file').click();
  await poll(() => metadataOnly.page.getByRole('button', { name: 'Relink original file', exact: true }).count(),
    count => count === 4, 'metadata recording can be relinked');
  await metadataOnly.context.close();
  report('E — complete collection restored in a fresh context, original bytes matched, alignment restored, playback verified, collision and truncation handling, metadata relinking on a touch viewport');

  await choose(page, 'Import media').click();
  await page.locator('#capture-group').selectOption('');
  await importFiles(page, [voicePast, voicePresent], ['2025-02-14', '2025-05-19'], 'Voice practice');
  await choose(page, 'Compare now').click();
  const audioPair = await compareReady(page);
  assert.deepEqual(await audioPair.evaluateAll(items => items.map(el => el.tagName)), ['AUDIO', 'AUDIO']);
  await choose(page, 'Align moments').click();
  await choose(page, 'Suggest from audio').click();
  await waitVisible(page.getByText('First audible moments suggested. Adjust them before locking.'));
  await choose(page, 'Lock alignment').click();
  const onset = await positions(page);
  assert.ok(Math.abs(onset[0] - 4) < 0.12 && Math.abs(onset[1] - 1) < 0.12);
  assert.equal(await page.locator('canvas.waveform:visible').count(), 2);
  await choose(page, 'Align moments').click();
  await choose(page, 'Play').click();
  await poll(() => positions(page), value => value[0] > 4.3 && value[1] > 1.3, 'audio-only pair plays');
  await choose(page, 'Pause').click();
  await choose(page, 'Past voice').click();
  assert.deepEqual(await audioFlags(page), [false, true]);

  await openGroup(page, 'Voice practice');
  await page.locator('#collection-record').click();
  await choose(page, 'Audio').click();
  await choose(page, 'Enable microphone').click();
  await choose(page, 'Start recording').click();
  await waitVisible(choose(page, 'Stop recording'));
  await delay(940);
  await choose(page, 'Stop recording').click();
  await waitVisible(page.locator('audio#review-media'));
  assert.equal(await page.evaluate(() => {
    const tracks = testStreams.at(-1).getTracks();
    return tracks.length === 1 && tracks[0].kind === 'audio' && tracks[0].readyState === 'ended';
  }), true);

  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    window.restoreAdd = () => { IDBObjectStore.prototype.add = add; };
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'media') throw new DOMException('Synthetic storage quota', 'QuotaExceededError');
      return add.apply(this, args);
    };
  });
  await choose(page, 'Save recording').click();
  await waitVisible(page.getByText(/Browser storage is full/).first());
  const fallbackDownload = page.waitForEvent('download');
  await choose(page, 'Download original').click();
  assert.match((await fallbackDownload).suggestedFilename(), /\.(webm|m4a|ogg)$/);
  await page.evaluate(() => window.restoreAdd());
  await choose(page, 'Save recording').click();
  await waitVisible(page.getByRole('heading', { name: 'Recording saved' }));

  await openGroup(page, 'English communication');
  for (const name of ['Side angle', 'Silent rehearsal']) await page.getByRole('checkbox', { name: `Select ${name} for comparison` }).check();
  await choose(page, 'Compare selected').click();
  await compareReady(page);
  await choose(page, 'Align moments').click();
  await choose(page, 'Suggest from audio').click();
  await waitVisible(page.getByText('No reliable audio onset in one or both recordings. Mark the moments manually.'));
  report('Mic-only native capture, quota failure preserves a downloadable take, save retry, and silent/no-track alignment fallback');

  await page.reload();
  await waitVisible(page.getByRole('heading', { name: 'Meet your past self.' }));
  assert.equal(await page.locator('#side-collections button').count(), 3);
  await context.setOffline(true);
  await page.reload();
  await waitVisible(page.getByRole('heading', { name: 'Meet your past self.' }));
  await compareReady(page);
  assert.equal(await page.evaluate(() => localStorage.getItem('unrelated:test')), 'preserve');
  assert.equal(await page.evaluate(() => caches.has('another-app')), true);
  report('Audio-only WAV import and playback, local waveform onset suggestion, persistence after reload, offline reopening and unrelated storage protection');

  await context.close();
  assert.deepEqual(diagnostics, []);
  report('Populated comparison screenshots at all five requested resolutions with no horizontal overflow, contained video and no console errors');
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify({ groupsDone, syncNumbers, diagnostics }, null, 2));
} finally {
  await browser.close();
  if (!process.env.KEEP_FIXTURES) await rm(fixtures, { recursive: true, force: true });
}
