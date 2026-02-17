const artifactInput = document.getElementById('artifactInput');
const argsInput = document.getElementById('argsInput');
const inspectBtn = document.getElementById('inspectBtn');
const runBtn = document.getElementById('runBtn');
const clearBtn = document.getElementById('clearBtn');
const summary = document.getElementById('summary');
const output = document.getElementById('output');

let currentArtifact = null;
let inspectResult = null;

const wasmHelperBytes = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
  0x03, 0x02, 0x01, 0x00,
  0x07, 0x0b, 0x01, 0x07, 0x6d, 0x69, 0x78, 0x42, 0x79, 0x74, 0x65, 0x00, 0x00,
  0x0a, 0x0b, 0x01, 0x09, 0x00, 0x20, 0x00, 0x20, 0x01, 0x6c, 0x20, 0x01, 0x6a, 0x0b
]);

function log(line) {
  output.textContent += `${line}\n`;
}

function clearLogs() {
  output.textContent = '';
  summary.textContent = '';
}

function fileType(name) {
  if (name.endsWith('.jar')) return 'jar';
  if (name.endsWith('.class')) return 'class';
  return 'unknown';
}

async function fingerprint(bytes) {
  const wasm = await WebAssembly.instantiate(wasmHelperBytes);
  const mixByte = wasm.instance.exports.mixByte;
  let v = 1;
  for (const b of bytes) {
    v = mixByte(v, b);
  }
  return `wasm-fingerprint:${(v >>> 0).toString(16)}`;
}

function getClassHeader(bytes) {
  if (bytes.length < 8) return null;
  if (bytes[0] !== 0xca || bytes[1] !== 0xfe || bytes[2] !== 0xba || bytes[3] !== 0xbe) {
    return null;
  }

  const minor = (bytes[4] << 8) | bytes[5];
  const major = (bytes[6] << 8) | bytes[7];
  return { minor, major };
}

function inspectJar(bytes) {
  const zipEntries = fflate.unzipSync(bytes);
  const names = Object.keys(zipEntries).sort();
  const manifestName = names.find(n => n.toUpperCase() === 'META-INF/MANIFEST.MF');

  let mainClass = null;
  if (manifestName) {
    const manifestText = new TextDecoder().decode(zipEntries[manifestName]);
    for (const line of manifestText.split(/\r?\n/)) {
      if (line.toLowerCase().startsWith('main-class:')) {
        mainClass = line.split(':')[1]?.trim() || null;
      }
    }
  }

  const teavmLoader = names.find(n => n === 'teavm/app.js');
  const teavmWasm = names.find(n => n === 'teavm/app.wasm');

  return {
    kind: 'jar',
    entryCount: names.length,
    mainClass,
    isTeaVMWasmBundle: Boolean(teavmLoader && teavmWasm),
    names,
    zipEntries
  };
}

async function inspectArtifact() {
  if (!currentArtifact) {
    summary.textContent = 'No file selected.';
    runBtn.disabled = true;
    return;
  }

  const bytes = new Uint8Array(await currentArtifact.arrayBuffer());
  const kind = fileType(currentArtifact.name);
  const fp = await fingerprint(bytes);

  if (kind === 'class') {
    const header = getClassHeader(bytes);
    inspectResult = {
      kind,
      header,
      bytes,
      fingerprint: fp
    };
    const isValid = Boolean(header);
    summary.textContent = [
      `name: ${currentArtifact.name}`,
      `type: ${kind}`,
      `size: ${bytes.length} bytes`,
      `fingerprint: ${fp}`,
      isValid ? `class version: major=${header.major}, minor=${header.minor}` : 'invalid class header'
    ].join('\n');
    runBtn.disabled = !isValid;
    return;
  }

  if (kind === 'jar') {
    try {
      const jarInfo = inspectJar(bytes);
      inspectResult = {
        ...jarInfo,
        bytes,
        fingerprint: fp,
        name: currentArtifact.name
      };
      summary.textContent = [
        `name: ${currentArtifact.name}`,
        `type: ${kind}`,
        `size: ${bytes.length} bytes`,
        `fingerprint: ${fp}`,
        `jar entries: ${jarInfo.entryCount}`,
        `manifest main-class: ${jarInfo.mainClass || '<missing>'}`,
        `teavm wasm bundle: ${jarInfo.isTeaVMWasmBundle ? 'yes' : 'no'}`,
      ].join('\n');
      runBtn.disabled = false;
    } catch (err) {
      inspectResult = null;
      summary.textContent = `Failed to inspect jar: ${err.message}`;
      runBtn.disabled = true;
    }
    return;
  }

  summary.textContent = 'Unsupported file type. Use .class or .jar.';
  runBtn.disabled = true;
}

async function runArtifact() {
  if (!inspectResult) {
    log('Inspect an artifact before running.');
    return;
  }

  const args = argsInput.value.trim();
  log(`Launching ${currentArtifact.name} ${args ? `with args: ${args}` : ''}`);

  if (inspectResult.kind === 'class') {
    log('Direct .class execution in browser is not possible with TeaVM without an ahead-of-time build graph.');
    log('Package this class into a project and compile with TeaVM to a wasm bundle first.');
    return;
  }

  if (!inspectResult.isTeaVMWasmBundle) {
    log('This jar does not contain teavm/app.js + teavm/app.wasm.');
    log('Any JVM .jar cannot be executed directly in browser by TeaVM; it must be TeaVM-compiled first.');
    return;
  }

  const { zipEntries } = inspectResult;
  const loaderCode = new TextDecoder().decode(zipEntries['teavm/app.js']);
  const wasmBytes = zipEntries['teavm/app.wasm'];

  const wasmUrl = URL.createObjectURL(new Blob([wasmBytes], { type: 'application/wasm' }));
  const argsArray = args ? args.split(/\s+/) : [];

  window.__teavmRuntime = {
    appWasmUrl: wasmUrl,
    args: argsArray,
    log
  };

  try {
    const patchedLoader = loaderCode.replace(/app\.wasm/g, wasmUrl);
    const moduleFunc = new Function(`${patchedLoader}\n//# sourceURL=teavm-app-loader.js`);
    moduleFunc();
    log('TeaVM loader executed.');
  } catch (err) {
    log(`Failed while evaluating TeaVM loader: ${err.message}`);
  }
}

artifactInput.addEventListener('change', () => {
  currentArtifact = artifactInput.files?.[0] || null;
  inspectResult = null;
  runBtn.disabled = true;
});
inspectBtn.addEventListener('click', () => {
  inspectArtifact().catch(err => {
    summary.textContent = `Inspect failed: ${err.message}`;
  });
});
runBtn.addEventListener('click', () => {
  runArtifact().catch(err => log(`Run failed: ${err.message}`));
});
clearBtn.addEventListener('click', () => {
  artifactInput.value = '';
  argsInput.value = '';
  currentArtifact = null;
  inspectResult = null;
  runBtn.disabled = true;
  clearLogs();
});

clearLogs();
