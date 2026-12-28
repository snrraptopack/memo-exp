/**
 * Safely serializes a JSON state payload for HTML script-tag embedding.
 * Escapes `<`, `>`, and `&` using Unicode escapes (`\u003c`, `\u003e`, `\u0026`)
 * to prevent premature script block closure or XSS injection (RFC §16.6).
 */
const SCRIPT_JSON_ESCAPE = /[<>&]/;

export function escapeJsonForScriptTag(json: string): string {
  const match = SCRIPT_JSON_ESCAPE.exec(json);
  if (match === null) return json;
  const len = json.length;
  let last = 0;
  let out = '';
  for (let i = match.index; i < len; i++) {
    const code = json.charCodeAt(i);
    let escaped: string;
    if (code === 60) escaped = '\\u003c';
    else if (code === 62) escaped = '\\u003e';
    else if (code === 38) escaped = '\\u0026';
    else continue;
    if (last !== i) out += json.slice(last, i);
    out += escaped;
    last = i + 1;
  }
  return last < len ? out + json.slice(last) : out;
}
