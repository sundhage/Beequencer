// Share links: the whole pattern (cells, drums, tempo, synth sounds, effects)
// is compressed into the URL fragment, so no server is involved and the
// pattern never leaves the browser except inside the link itself.
// Format: #p=1.<base64url(deflate-raw(JSON))>

const PREFIX = 'p=1.';

const toBase64Url = bytes => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = str => {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
};

async function pipe(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function makeShareLink(pattern, base = location.origin + location.pathname) {
  const json = new TextEncoder().encode(JSON.stringify(pattern));
  const packed = await pipe(json, new CompressionStream('deflate-raw'));
  return `${base}#${PREFIX}${toBase64Url(packed)}`;
}

// Returns the pattern in the current URL's fragment, null if there is none.
// Throws if the fragment is there but can't be read.
export async function readSharedPattern(hash = location.hash) {
  const h = hash.replace(/^#/, '');
  if (!h.startsWith(PREFIX)) return null;
  const bytes = await pipe(fromBase64Url(h.slice(PREFIX.length)), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function clearShareFragment() {
  history.replaceState(null, '', location.pathname + location.search);
}
