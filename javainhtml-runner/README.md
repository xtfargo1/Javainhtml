# Java In HTML Runner (TeaVM + WebAssembly)

This folder contains a browser-only runner UI that:

1. accepts `.class` and `.jar` files,
2. validates Java class/jar metadata,
3. computes a **WebAssembly-backed** fingerprint for each upload,
4. and attempts to run TeaVM wasm bundles packed into a jar at:
   - `teavm/app.js`
   - `teavm/app.wasm`

## Why this shape?

TeaVM is an ahead-of-time compiler. It **cannot** execute arbitrary JVM bytecode (`.class/.jar`) directly in the browser like a full JVM.
To run Java in-browser, the input has to be compiled by TeaVM first.

So this UI gives you a practical path:

- inspect any Java artifact,
- then run it if it already contains TeaVM wasm output.

## Quick use

Serve this folder statically (for example with Python):

```bash
cd javainhtml-runner
python3 -m http.server 8080
```

Open <http://localhost:8080>.

## Packing TeaVM output into a jar

After generating `app.js` + `app.wasm` with TeaVM, place them in `teavm/` inside your jar:

```text
my-program.jar
└── teavm/
    ├── app.js
    └── app.wasm
```

Then upload that jar and click **Inspect** then **Run**.
