/*
 * Lossless browser-side reassembly of index.pck from parts/index.pck.NNN.
 *
 * GitHub rejects files larger than 100 MB, so the 1.28 GB Godot pack is stored
 * as 52 parts listed in pack.json. The standard Godot export template tries to
 * fetch "index.pck" directly (four times, hence four 404s), which fails on
 * GitHub Pages. This loader verifies every part against pack.json and writes
 * the bytes in exact order into the Emscripten filesystem at the exact offsets,
 * producing the original pack byte-for-byte (verified by SHA-256 in pack.json).
 *
 * Writing directly into the pre-sized Emscripten file avoids allocating a
 * second 1.28 GB JavaScript ArrayBuffer: peak JS memory stays around a few
 * parts, while WebAssembly memory holds the single copy Godot needs.
 */
(function (global) {
	'use strict';

	const MANIFEST_URL = 'pack.json';
	const PART_PREFIX = 'parts/index.pck.';
	const CONCURRENCY = 4;
	const ATTEMPTS = 4;
	const RETRY_DELAY_MS = 800;
	const PCK_MAGIC = [0x47, 0x44, 0x50, 0x43]; // "GDPC"

	function toHex(buffer) {
		const bytes = new Uint8Array(buffer);
		let hex = '';
		for (let i = 0; i < bytes.length; i++) {
			hex += bytes[i].toString(16).padStart(2, '0');
		}
		return hex;
	}

	// SHA-256 fallback for non-secure contexts (plain HTTP on a LAN address),
	// where crypto.subtle is unavailable. On HTTPS/localhost Web Crypto is used.
	const SHA256_K = new Uint32Array([
		0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
		0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
		0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
		0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
		0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
		0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
		0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
		0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
	]);

	function sha256Fallback(data) {
		const H = new Uint32Array([
			0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
			0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
		]);
		const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
		const padded = new Uint8Array(paddedLength);
		padded.set(data);
		padded[data.length] = 0x80;
		const view = new DataView(padded.buffer);
		view.setUint32(paddedLength - 8, Math.floor(data.length / 0x20000000), false);
		view.setUint32(paddedLength - 4, (data.length << 3) >>> 0, false);

		const w = new Uint32Array(64);
		for (let offset = 0; offset < paddedLength; offset += 64) {
			for (let i = 0; i < 16; i++) {
				w[i] = view.getUint32(offset + i * 4, false);
			}
			for (let i = 16; i < 64; i++) {
				const x = w[i - 15];
				const y = w[i - 2];
				const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
				const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
				w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
			}
			let a = H[0], b = H[1], c = H[2], d = H[3];
			let e = H[4], f = H[5], g = H[6], h = H[7];
			for (let i = 0; i < 64; i++) {
				const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
				const ch = (e & f) ^ (~e & g);
				const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
				const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
				const maj = (a & b) ^ (a & c) ^ (b & c);
				const t2 = (S0 + maj) >>> 0;
				h = g; g = f; f = e; e = (d + t1) >>> 0;
				d = c; c = b; b = a; a = (t1 + t2) >>> 0;
			}
			H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
			H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
			H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
			H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
		}
		const out = new Uint8Array(32);
		const outView = new DataView(out.buffer);
		for (let i = 0; i < 8; i++) {
			outView.setUint32(i * 4, H[i], false);
		}
		return toHex(out.buffer);
	}

	async function sha256Hex(bytes) {
		if (global.crypto && global.crypto.subtle) {
			return toHex(await global.crypto.subtle.digest('SHA-256', bytes));
		}
		return sha256Fallback(bytes);
	}

	function partName(index) {
		return PART_PREFIX + String(index + 1).padStart(3, '0');
	}

	async function loadManifest() {
		const response = await fetch(MANIFEST_URL, { credentials: 'same-origin' });
		if (!response.ok) {
			throw new Error(`Failed loading file '${MANIFEST_URL}' (HTTP ${response.status})`);
		}
		const info = await response.json();
		if (!info || !Number.isSafeInteger(info.bytes) || typeof info.sha256 !== 'string' ||
			!Array.isArray(info.parts) || info.parts.length === 0) {
			throw new Error(`Invalid pack manifest '${MANIFEST_URL}'`);
		}
		let total = 0;
		for (let i = 0; i < info.parts.length; i++) {
			const part = info.parts[i];
			if (!part || !Number.isSafeInteger(part.bytes) || typeof part.sha256 !== 'string') {
				throw new Error(`Invalid pack manifest entry ${i + 1} in '${MANIFEST_URL}'`);
			}
			total += part.bytes;
		}
		if (total !== info.bytes) {
			throw new Error(`Pack manifest size mismatch: parts sum to ${total}, expected ${info.bytes}`);
		}
		return info;
	}

	async function fetchVerifiedPart(index, item) {
		const name = partName(index);
		let lastError = null;
		for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
			try {
				const response = await fetch(name, { credentials: 'same-origin' });
				if (!response.ok) {
					throw new Error(`Failed loading file '${name}' (HTTP ${response.status})`);
				}
				const buffer = await response.arrayBuffer();
				if (buffer.byteLength !== item.bytes) {
					throw new Error(`Unexpected size for '${name}': ${buffer.byteLength} (expected ${item.bytes})`);
				}
				const bytes = new Uint8Array(buffer);
				const digest = await sha256Hex(bytes);
				if (digest !== item.sha256) {
					throw new Error(`Checksum mismatch: '${name}'`);
				}
				return bytes;
			} catch (err) {
				lastError = err;
				if (attempt < ATTEMPTS) {
					await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
				}
			}
		}
		throw lastError;
	}

	/**
	 * Reassemble index.pck into the Emscripten filesystem of a started Godot module.
	 *
	 * Every part is checked for exact length and SHA-256 against pack.json before
	 * being written at its exact offset. Because the ordered concatenation of the
	 * verified parts is unique, the resulting file is byte-identical to the
	 * original index.pck (whose SHA-256 is also recorded in pack.json).
	 *
	 * @param {Object} rtenv Godot module returned by Engine.init().
	 * @param {string} packPath Destination path (normally "index.pck").
	 * @param {function(number, number)} onProgress Optional (loaded, total) callback.
	 * @return {Promise<string>} The destination path once the full pack is written.
	 */
	async function assembleIntoFS(rtenv, packPath, onProgress) {
		const info = await loadManifest();
		const FS = rtenv && rtenv.FS;
		if (!FS) {
			throw new Error('Godot filesystem is not available');
		}

		// Ensure the parent directory exists, remove any stale file, then
		// pre-allocate the exact pack size once. This lets us write each part at
		// its offset with no reallocations and without constructing a 1.28 GB
		// ArrayBuffer on the JavaScript heap.
		const slash = packPath.lastIndexOf('/');
		if (slash > 0) {
			const dir = packPath.slice(0, slash);
			try {
				FS.stat(dir);
			} catch (err) {
				if (!err || err.errno !== 44) {
					throw err;
				}
				FS.mkdirTree(dir);
			}
		}
		try {
			FS.unlink(packPath);
		} catch (err) {
			if (!err || err.errno !== 44) {
				throw err;
			}
		}
		FS.writeFile(packPath, new Uint8Array(0));
		try {
			FS.truncate(packPath, info.bytes);
		} catch (err) {
			throw new Error(`Not enough browser memory for the ${info.bytes}-byte game pack. ` +
				'Use a 64-bit desktop browser with at least 4 GB of free RAM. (' + err.message + ')');
		}

		const stream = FS.open(packPath, 'r+');
		let offset = 0;
		try {
			for (let start = 0; start < info.parts.length; start += CONCURRENCY) {
				const end = Math.min(start + CONCURRENCY, info.parts.length);
				const jobs = [];
				for (let i = start; i < end; i++) {
					jobs.push(fetchVerifiedPart(i, info.parts[i]));
				}
				const parts = await Promise.all(jobs);
				for (let i = 0; i < parts.length; i++) {
					const bytes = parts[i];
					if (start === 0 && i === 0) {
						for (let k = 0; k < 4; k++) {
							if (bytes[k] !== PCK_MAGIC[k]) {
								throw new Error(`Invalid Godot pack header in '${partName(0)}' (expected GDPC)`);
							}
						}
					}
					const written = FS.write(stream, bytes, 0, bytes.byteLength, offset);
					if (written !== bytes.byteLength) {
						throw new Error(`Short write while assembling '${packPath}'`);
					}
					offset += written;
					if (onProgress) {
						onProgress(offset, info.bytes);
					}
				}
			}
		} finally {
			FS.close(stream);
		}

		if (offset !== info.bytes || FS.stat(packPath).size !== info.bytes) {
			throw new Error(`Reassembled pack '${packPath}' has an unexpected size`);
		}
		return packPath;
	}

	global.PathogenicPack = {
		assembleIntoFS: assembleIntoFS,
		sha256Hex: sha256Hex, // exposed for testing
	};
}(window));
