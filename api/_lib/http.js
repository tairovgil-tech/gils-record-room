// Small HTTP helpers that work on Vercel's Node runtime and on plain node:http (local dev server).

export function send(res, status, body, headers = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!headers['Cache-Control']) res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(payload);
}

export const fail = (res, status, error, extra = {}) => send(res, status, { error, ...extra });

export function allow(req, res, methods) {
  if (methods.includes(req.method)) return true;
  res.setHeader('Allow', methods.join(', '));
  fail(res, 405, 'Method not allowed');
  return false;
}

export async function readJson(req, limit = 3_000_000) {
  // Vercel may already have parsed the body.
  let pre;
  try { pre = req.body; } catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); }
  if (pre !== undefined && pre !== null && pre !== '') {
    if (Buffer.isBuffer(pre)) pre = pre.toString('utf8');
    if (typeof pre === 'string') { try { return JSON.parse(pre); } catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); } }
    if (typeof pre === 'object') return pre;
  }
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); }
}

export function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || String(req.headers['x-real-ip'] || '') || req.socket?.remoteAddress || 'unknown';
}

export function isHttps(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

/**
 * Cross-site request protection for state-changing calls: JSON only, a custom header that
 * cross-site forms cannot send, and (when the browser sends one) an Origin matching this host.
 */
export function checkMutationOrigin(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return null;
  if (req.headers['x-rr-request'] !== '1') return 'Missing request header';
  const ct = String(req.headers['content-type'] || '');
  if (req.method !== 'DELETE' && !ct.toLowerCase().startsWith('application/json')) return 'JSON body required';
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let oh;
    try { oh = new URL(origin).host; } catch { return 'Bad origin'; }
    if (oh !== host) return 'Cross-origin request refused';
  }
  return null;
}
