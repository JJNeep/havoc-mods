// Settings shared by the popup and the page script.
const HAVOC_DEFAULT_BASE = 'https://raw.githubusercontent.com/JJNeep/havoc-mods/main/';
// Accepts a raw base, a github.com repo link, or a github.com/.../tree/branch link and returns the raw base URL.
function havocBase(input) {
  let s = (input || '').trim();
  if (!s) return HAVOC_DEFAULT_BASE;
  let m = s.match(/^https?:\/\/github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/tree\/([^/#?]+))?\/?$/i);
  if (m) return 'https://raw.githubusercontent.com/' + m[1] + '/' + m[2] + '/' + (m[3] || 'main') + '/';
  if (!s.endsWith('/')) s += '/';
  return s;
}
