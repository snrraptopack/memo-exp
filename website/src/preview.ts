interface PreviewBuild {
  javascript: string;
  stylesheet: string;
  preview: string;
}

export async function compilePreview(source: string): Promise<PreviewBuild> {
  const response = await fetch('/api/playground/compile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });

  if (!response.ok) {
    const result: { error?: string } = await response.json().catch(() => ({}));
    throw new Error(result.error ?? 'The preview could not be compiled.');
  }

  return await response.json() as PreviewBuild;
}

function encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
}

export function previewDocument(build: PreviewBuild): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
  <title>Auwla preview</title>
  <style>${previewStyles}</style>
</head>
<body>
  <div id="preview-root"></div>
  <script>
    function decode(text) {
      return new TextDecoder().decode(Uint8Array.from(atob(text), char => char.charCodeAt(0)));
    }

    async function formatValue(value) {
      if (typeof value === 'string') {
        return value;
      }

      return JSON.stringify(value) ?? String(value);
    }

    async function report(level, values) {
      const messages = await Promise.all(values.map(value => (
        formatValue(value).catch(() => String(value)).catch(() => '[unprintable value]')
      )));
      parent.postMessage({ type: 'auwla-preview', level, text: messages.join(' ') }, '*');
    }

    for (const level of ['log', 'info', 'warn', 'error']) {
      const original = console[level].bind(console);
      console[level] = (...values) => {
        original(...values);
        report(level, values);
      };
    }

    window.addEventListener('error', event => report('error', [event.message]));
    window.addEventListener('unhandledrejection', event => report('error', [String(event.reason)]));

    const stylesheet = document.createElement('style');
    stylesheet.textContent = decode('${encode(build.stylesheet)}');
    document.head.append(stylesheet);

    const script = document.createElement('script');
    script.textContent = decode('${encode(build.preview)}');
    document.body.append(script);
  </script>
</body>
</html>`;
}

const previewStyles = `
  body {
    margin: 0;
    padding: 2rem;
    color: #24211e;
    background: #f8f7f5;
    font: 16px/1.55 system-ui;
  }

  h2 {
    margin: 0 0 0.5rem;
    letter-spacing: -.04em;
  }

  button {
    margin: .2rem;
    padding: .45rem .75rem;
    border: 1px solid #d9cfc3;
    border-radius: .4rem;
    background: #fff;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  button:hover {
    border-color: #a43812;
    color: #a43812;
  }

  output {
    display: inline-block;
    min-width: 2.5rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  li {
    margin-block: .5rem;
  }

  li button {
    margin-left: .75rem;
    font-size: .8rem;
  }
`;
