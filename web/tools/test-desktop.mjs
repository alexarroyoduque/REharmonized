import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(path.join(os.tmpdir(), 'reharmonized-desktop-'));
const executablePath = process.env.DESKTOP_EXECUTABLE;
const allPresets = process.env.DESKTOP_TEST_ALL_PRESETS === '1';
const customWav = process.env.DESKTOP_TEST_CUSTOM_WAV === '1';
const advanceCollection = process.env.DESKTOP_TEST_ADVANCE_COLLECTION === '1';
const application = await _electron.launch({
  args: executablePath ? [] : [root],
  executablePath,
  timeout: 60000,
});
try {
  if (executablePath) {
    const { version } = JSON.parse(await readFile(path.join(root, 'dist-desktop/credits-assets.json'), 'utf8'));
    assert.equal(await application.evaluate(({ app }) => app.getVersion()), version);
  }
  const page = await application.firstWindow();
  const externalRequests = [];
  const errors = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) externalRequests.push(request.url());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text());
  });
  page.on('dialog', (dialog) => dialog.accept());
  await page.waitForFunction(() => customElements.get('app-root'));
  const { version } = JSON.parse(await readFile(path.join(root, 'dist-desktop/credits-assets.json'), 'utf8'));
  assert.equal(await page.locator('app-root').locator('header .version').textContent(), version);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  const romName = advanceCollection ? '02_Byakuya_US.patch_210520m.bin' : 'synthetic.gba';
  const rom = advanceCollection
    ? await readFile(path.join(root, '../scripts/02_Byakuya_US.patch_210520m.bin'))
    : Buffer.alloc(8 * 1024 * 1024);
  if (!advanceCollection) {
    rom.write('ACHE', 0xAC);
    rom.writeUInt32LE(0xEA00002E, 0);
    Buffer.from('286800f043fb', 'hex').copy(rom, 0xBC458);
    Buffer.from('2868fff7dffe', 'hex').copy(rom, 0xBC490);
    Buffer.from('a17c142022568023', 'hex').copy(rom, 0xBBF2C);
    Buffer.from('c04f0003d021000307000000005000030024000302000000', 'hex').copy(rom, 0x1A6B2C);
    rom.writeUInt32LE(0x030021A8, 0xBB414);
    rom.writeUInt32LE(0x030021A8, 0xBB42C);
  }
  const uploader = page.locator('rom-uploader');
  const romInput = uploader.locator('input[type=file]');
  const modifiedRom = Buffer.from(rom);
  modifiedRom[advanceCollection ? 0xBB655 : 0xBC458] ^= 1;
  for (const [invalidIndex, invalid] of [Buffer.concat([rom, Buffer.alloc(4)]), modifiedRom].entries()) {
    await romInput.setInputFiles({
      name: `already-REharmonized-${invalidIndex}.gba`, mimeType: 'application/octet-stream', buffer: invalid,
    });
    await page.waitForFunction((element) => element.validationState === 'invalid',
      await uploader.elementHandle());
    const invalidMessage = uploader.locator('.validation-message.invalid');
    await invalidMessage.waitFor({ state: 'visible' });
    assert.match(await invalidMessage.innerText(), /compatible 8 MiB Harmony of Dissonance ROM/);
    assert.match(await invalidMessage.innerText(), /Compatible visual patches are allowed/);
    assert.match(await invalidMessage.innerText(), /Do not select a ROM with REharmonized already applied/);
    assert.equal(await page.locator('song-list').count(), 0);
  }
  await page.locator('rom-uploader input[type=file]').setInputFiles({
    name: romName, mimeType: 'application/octet-stream', buffer: rom,
  });
  await page.locator('song-list').waitFor();
  assert.equal(await page.getByText('"REharmonized preset" is unavailable in web').count(), 0);
  const presets = page.locator('song-item input[value=reharmonized]');
  const presetCount = await presets.count();
  assert.ok(presetCount > 0);
  for (const preset of await presets.all()) assert.equal(await preset.isEnabled(), true);
  const bulkPreset = page.locator('song-list input[name=bulk-mode][value=reharmonized]');
  await bulkPreset.check();
  assert.equal(await page.locator('song-item input[value=reharmonized]:checked').count(), presetCount);
  await page.locator('song-list input[name=bulk-mode][value=none]').check();
  assert.equal(await page.locator('song-item input[value=none]:checked').count(), 31);
  await page.locator('song-item input[value=custom]').first().check();
  assert.equal(await page.locator('song-item input[type=file]').count(), 1);
  const volumeInput = page.locator('song-item input[id^="volume-"]').first();
  await volumeInput.fill('0');
  await volumeInput.press('Tab');
  assert.equal((await page.locator('song-list').evaluate((element) => element.getSelections()[0])).volume, '0');
  await volumeInput.fill('');
  await volumeInput.press('Tab');
  assert.equal((await page.locator('song-list').evaluate((element) => element.getSelections()[0])).volume, '');
  const loopStartInput = page.locator('song-item input[id^="loop-start-"]').first();
  const crossfadeInput = page.locator('song-item input[id^="crossfade-"]').first();
  assert.equal(await crossfadeInput.isDisabled(), true);
  await loopStartInput.fill('11');
  await loopStartInput.press('Tab');
  assert.equal(await crossfadeInput.isEnabled(), true);
  await crossfadeInput.fill('0.2');
  await crossfadeInput.press('Tab');
  await loopStartInput.fill('');
  await loopStartInput.press('Tab');
  assert.equal(await crossfadeInput.isDisabled(), true);
  assert.equal(await crossfadeInput.inputValue(), '');
  await loopStartInput.fill('11');
  await loopStartInput.press('Tab');
  await crossfadeInput.fill('0.2');
  await crossfadeInput.press('Tab');
  const customSelection = await page.locator('song-list').evaluate((element) => element.getSelections()[0]);
  assert.equal(customSelection.loopStart, '11');
  assert.equal(customSelection.crossfade, '0.2');
  const wav = Buffer.alloc(44 + 11025 * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(11025, 24);
  wav.writeUInt32LE(22050, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let sample = 0; sample < 11025; sample++) {
    wav.writeInt16LE(Math.round(10000 * Math.sin(sample / 10)), 44 + sample * 2);
  }
  await page.locator('song-item input[type=file]').setInputFiles({
    name: "20 incarnation of darkness (Dracula's theme) edit.wav", mimeType: 'audio/wav', buffer: wav,
  });
  await page.locator('.suggest-btn').click();
  await page.waitForFunction((item) => item.suggestions.length > 0,
    await page.locator('song-item').first().elementHandle(), { timeout: 180000 });
  if (!customWav) {
    await page.locator('song-list input[name=bulk-mode][value=none]').check();
    if (allPresets) await bulkPreset.check();
    else await presets.first().check();
  }

  const outputBase = romName.replace(/\.(gba|bin)$/i, '');
  const outputExtension = advanceCollection ? '.bin' : '.gba';
  const outputName = `${outputBase}-custom-REharmonized${outputExtension}`;
  const existing = path.join(temporary, outputName);
  await writeFile(existing, 'existing download');
  const destination = path.join(temporary, `${outputBase}-custom-REharmonized (1)${outputExtension}`);
  await application.evaluate(({ app, session }, directory) => {
    app.setPath('downloads', directory);
    globalThis.desktopDownload = new Promise((resolve, reject) => {
      session.defaultSession.once('will-download', (_event, item) => {
        item.once('done', (_doneEvent, state) => {
          if (state === 'completed') resolve({ filename: item.getFilename(), savePath: item.getSavePath() });
          else reject(new Error(`Download ${state}`));
        });
      });
    });
  }, temporary);
  await page.locator('.apply-button').click();
  await page.waitForFunction(() => {
    const application = document.querySelector('app-root');
    return application.injectionError || application.injectionProgress === 100;
  }, null, { timeout: 180000 });
  assert.equal(await page.evaluate(() => document.querySelector('app-root').injectionError), '');
  const download = await application.evaluate(() => globalThis.desktopDownload);
  assert.equal(download.filename, outputName);
  assert.equal(download.savePath, destination);
  assert.equal(await readFile(existing, 'utf8'), 'existing download');
  assert.deepEqual((await readdir(temporary)).sort(), [path.basename(existing), path.basename(destination)].sort());
  const patched = await readFile(destination);
  if (advanceCollection) {
    assert.equal(patched.length, 32 * 1024 * 1024);
    assert.equal(patched.subarray(0, 4).toString('hex'), rom.subarray(0, 4).toString('hex'));
    assert.equal(patched.subarray(0xBB40C, 0xBB410).toString('hex'), '02f0f8f8');
    assert.equal(patched.subarray(0xBB424, 0xBB428).toString('hex'), '02f0fbf8');
    assert.equal(patched.subarray(0xBD600, 0xBD63C).toString('hex'), '30b50c4d03242868fff76cfa0c35013cf9d109487f210022fff72cfe30bd13b505487f2101221202fff724fe03bcfef727ff10bd386b1a08c04f0003');
    assert.equal(patched.subarray(0xBCAE4, 0xBCAE8).toString('hex'), rom.subarray(0xBCAE4, 0xBCAE8).toString('hex'));
    assert.equal(patched.subarray(0xBC4AC, 0xBC4B0).toString('hex'), rom.subarray(0xBC4AC, 0xBC4B0).toString('hex'));
    assert.equal(patched.subarray(0xBD274, 0xBD278).toString('hex'), '93df7047');
    assert.ok(patched.subarray(0xBD600, 0xBD63C).includes(Buffer.from('09487f210022fff72cfe', 'hex')));
    assert.ok(patched.subarray(0xBD600, 0xBD63C).includes(Buffer.from('05487f2101221202fff724fe03bcfef727ff', 'hex')));
    assert.equal(patched.subarray(-4096).every((byte) => byte === 0xFF), true);
  } else {
    assert.ok(patched.length > rom.length && patched.length <= 32 * 1024 * 1024);
    assert.notEqual(patched.readUInt32LE(0), rom.readUInt32LE(0));
    assert.equal(patched.subarray(0xBC458, 0xBC45E).toString('hex'), '0af06cfc0000');
    assert.equal(patched.subarray(0xC6D34, 0xC6D38).toString('hex'), '004b1847');
    assert.equal(patched.subarray(0xC6D3C, 0xC6D40).toString('hex'), '004b1847');
    const pausePayload = patched.readUInt32LE(0xC6D38) & ~1;
    assert.equal(patched.readUInt32LE(0xC6D40), (pausePayload + 0x16) | 1);
    assert.equal(patched.subarray(0xBBF2C, 0xBBF30).toString('hex'), '004b1847');
    assert.equal(patched.readUInt32LE(0xBBF30), (pausePayload + 0x48) | 1);
    const pauseOffset = pausePayload - 0x08000000;
    assert.equal(patched.subarray(pauseOffset, pauseOffset + 6).toString('hex'), '00b5042c03d1');
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  console.log(`Desktop OK: patched ROM rejected, ${presetCount} presets enabled, apostrophe WAV tempo suggestions, ${advanceCollection ? 'Advance Collection M2' : customWav ? 'custom WAV' : 'preset'} injection, offline Python/Pillow, patched ROM (${patched.length} bytes), download, no external requests.`);
} finally {
  await application.close();
  await rm(temporary, { recursive: true, force: true });
}