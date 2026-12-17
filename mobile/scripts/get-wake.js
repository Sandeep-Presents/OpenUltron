// Fetches the library that hears "Hey Ultron" (sherpa-onnx, Apache-2.0). Too big for the repository.
// Run once before the first Android build: npm run wake
const { execFileSync } = require('child_process');
const { createHash } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.2/sherpa-onnx-static-link-onnxruntime-2.0.2.aar';
const SHA256 = 'cb73564809268c8b96bf98f1a32b0b3b611e01d028d22f10beb57ef55418c0cb';
const android = path.join(__dirname, '..', 'modules', 'phone-care', 'android');

(async () => {
  const given = process.argv[2]; // a copy that is already on this computer
  const data = given ? fs.readFileSync(given) : Buffer.from(await (await fetch(URL)).arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== SHA256) throw new Error('This is not the file that was expected. Nothing was changed.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-'));
  fs.writeFileSync(path.join(dir, 'a.zip'), data);
  // Windows' own tar reads zip files; elsewhere unzip does.
  if (process.platform === 'win32') execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', 'a.zip'], { cwd: dir });
  else execFileSync('unzip', ['-q', 'a.zip'], { cwd: dir });
  fs.mkdirSync(path.join(android, 'libs'), { recursive: true });
  fs.copyFileSync(path.join(dir, 'classes.jar'), path.join(android, 'libs', 'sherpa-onnx.jar'));
  for (const chip of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) {
    const to = path.join(android, 'src', 'main', 'jniLibs', chip);
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(path.join(dir, 'jni', chip, 'libsherpa-onnx-jni.so'), path.join(to, 'libsherpa-onnx-jni.so'));
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Ready: Ultron can be built with “Hey Ultron”.');
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
