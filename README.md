# pathogenic

Web port of the Godot game Pathogenic, made with assistance from AI.

## Why `index.pck` is split into parts

The exported Godot pack `index.pck` is 1,280,961,516 bytes (~1.19 GiB). GitHub rejects
single files larger than 100 MB, so it is stored as 52 parts in `parts/index.pck.001` …
`parts/index.pck.052`, with their exact sizes and SHA-256 checksums in `pack.json`.

The standard Godot web template fetches `index.pck` directly, which produced four
`404 (Failed to load resource)` errors (one per retry) and
`Error: Failed loading file 'index.pck'` on GitHub Pages.

## How the pack is reassembled now

`pack-loader.js` is loaded before `index.js` and registered as `mainPackLoader` in
`GODOT_CONFIG` (supported by `Engine.startGame` in `index.js`). On startup it:

1. Reads `pack.json`.
2. Downloads `parts/index.pck.NNN` in order (4 at a time, with retries).
3. Verifies each part's exact byte length and SHA-256 against `pack.json`, and checks
   the `GDPC` magic in the first part.
4. Pre-allocates the exact pack size in Godot's Emscripten filesystem and writes each
   verified part at its exact offset (`FS.truncate` + `FS.write`).

No recompression, re-encoding, or buffering of the whole pack in JavaScript occurs:
the resulting `index.pck` is byte-for-byte identical to the original pack, whose
SHA-256 (`fa18e9d7f3a0c2dfe750c3fe0615071c3c72730781bc6df8bcc4078dfa4dec8a`) is
recorded in `pack.json`. Because every part is checksum-verified and written in order
at its exact offset, the concatenation is lossless by construction. Peak extra memory
is only a few parts (~100 MB) plus the single copy Godot needs.

The game requires a 64-bit desktop browser with roughly 4 GB of free RAM to hold the
1.28 GB pack.

## Running locally

```sh
python3 play.py
```

Then open the printed `http://127.0.0.1:<port>/` URL. `play.py` verifies and
reassembles `index.pck` on disk by default (also verifying the SHA-256 of the
complete pack), or you can skip that file with `python3 play.py --no-assemble` and
let the browser assemble from `parts/` exactly as on GitHub Pages.
