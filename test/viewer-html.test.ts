/**
 * Tests for src/shared/viewerBlob.ts HTML-template helpers.
 *
 * Covers (beyond export-html.test.ts which tests pack/unpack):
 *   - buildViewerHtml: </script> escaping, title HTML escaping, bg color validation
 *   - escapeHtml: &, <, >, "
 *   - uint8ToBase64 / base64ToUint8 round-trip
 *   - blob pack/unpack with unicode text columns and NaN positions
 */
import { describe, expect, it } from 'vitest';
import {
  buildViewerHtml,
  escapeHtml,
  uint8ToBase64,
  base64ToUint8,
  packBlob,
  unpackBlob,
  type BlobHeader,
  type BlobPayload,
} from '../src/shared/viewerBlob';

// ---------------------------------------------------------------------------
// escapeHtml
// ---------------------------------------------------------------------------

describe('escapeHtml', () => {
  it('escapes & < > and "', () => {
    expect(escapeHtml('&')).toBe('&amp;');
    expect(escapeHtml('<')).toBe('&lt;');
    expect(escapeHtml('>')).toBe('&gt;');
    expect(escapeHtml('"')).toBe('&quot;');
  });

  it('escapes a compound XSS payload', () => {
    const payload = '<img src="x" onerror=alert(1)>';
    const escaped = escapeHtml(payload);
    expect(escaped).not.toContain('<img');
    expect(escaped).toContain('&lt;img');
    expect(escaped).toContain('&gt;');
    expect(escaped).toContain('&quot;');
  });

  it('leaves safe text unchanged', () => {
    expect(escapeHtml('hello world')).toBe('hello world');
    expect(escapeHtml('')).toBe('');
    expect(escapeHtml('123')).toBe('123');
  });

  it('handles multiple occurrences', () => {
    expect(escapeHtml('a & b && c')).toBe('a &amp; b &amp;&amp; c');
  });
});

// ---------------------------------------------------------------------------
// buildViewerHtml — </script> escaping
// ---------------------------------------------------------------------------

describe('buildViewerHtml — script escaping', () => {
  it('escapes </script> in the viewer bundle', () => {
    const malicious = 'var x = "</script><script>alert(1)</script>";';
    const html = buildViewerHtml(malicious, 'data', 'My Map');
    // The literal </script> should NOT appear inside a script tag context
    // because buildViewerHtml replaces it with <\/script>.
    // Check the bundle section only (after the <script type="module"> open tag).
    const scriptStart = html.indexOf('<script type="module">');
    expect(scriptStart).toBeGreaterThan(-1);
    const bundleSection = html.slice(scriptStart);
    // Should not contain the unescaped closing tag
    expect(bundleSection).not.toContain('</script><script>');
    // Should contain the escaped form
    expect(bundleSection).toContain('<\\/script>');
  });

  it('escapes </SCRIPT> (case-insensitive) — the unescaped tag is gone from bundle content', () => {
    // buildViewerHtml replaces </script> case-insensitively; the input </SCRIPT> must
    // not appear verbatim inside the <script> content (the closing tag of the HTML is fine).
    const bundle = 'var s = "</SCRIPT>oops";';
    const html = buildViewerHtml(bundle, 'data', 'Title');
    // Extract only the bundle content (between <script type="module"> and </script>)
    const open = '<script type="module">';
    const start = html.indexOf(open) + open.length;
    // Find the last </script> (the closing tag of the module script)
    const end = html.lastIndexOf('</script>');
    const bundleContent = html.slice(start, end);
    // The literal </SCRIPT> must not appear in the bundle content
    expect(bundleContent).not.toContain('</SCRIPT>');
    // The escaped form should be present
    expect(bundleContent).toContain('<\\/script>');
  });

  it('leaves the viewer-data script tag intact', () => {
    const html = buildViewerHtml('const x=1;', 'base64data==', 'Title');
    // The data script tag embeds base64, no escaping needed there
    expect(html).toContain('<script id="atlas-data" type="application/octet-stream">base64data==</script>');
  });
});

// ---------------------------------------------------------------------------
// buildViewerHtml — title escaping
// ---------------------------------------------------------------------------

describe('buildViewerHtml — title escaping', () => {
  it('HTML-escapes the title in the <title> tag', () => {
    const dangerous = '<img onerror=alert(1)>';
    const html = buildViewerHtml('const x=1;', 'data', dangerous);
    // The title element must not contain the raw HTML
    const titleMatch = html.match(/<title>(.*?)<\/title>/);
    expect(titleMatch).not.toBeNull();
    const titleContent = titleMatch![1];
    expect(titleContent).not.toContain('<img');
    expect(titleContent).toContain('&lt;img');
  });

  it('renders a plain title without escaping', () => {
    const html = buildViewerHtml('const x=1;', 'data', 'My Dataset');
    expect(html).toContain('<title>Atlas: My Dataset</title>');
  });

  it('escapes ampersands in the title', () => {
    const html = buildViewerHtml('const x=1;', 'data', 'A & B');
    expect(html).toContain('Atlas: A &amp; B');
  });
});

// ---------------------------------------------------------------------------
// buildViewerHtml — background color validation
// ---------------------------------------------------------------------------

describe('buildViewerHtml — background color validation', () => {
  it('valid 6-digit hex passes through to the CSS', () => {
    const html = buildViewerHtml('const x=1;', 'data', 'T', '#abcdef');
    expect(html).toContain('background: #abcdef');
  });

  it('invalid hex string falls back to #1e1e1e', () => {
    for (const bad of ['#xyz', 'red', '#12345', 'rgb(0,0,0)', '']) {
      const html = buildViewerHtml('const x=1;', 'data', 'T', bad);
      expect(html).toContain('background: #1e1e1e');
    }
  });

  it('default (no bg arg) uses #1e1e1e', () => {
    const html = buildViewerHtml('const x=1;', 'data', 'T');
    expect(html).toContain('background: #1e1e1e');
  });

  it('3-char hex (#abc) is rejected (must be 6 digits)', () => {
    const html = buildViewerHtml('const x=1;', 'data', 'T', '#abc');
    expect(html).toContain('background: #1e1e1e');
  });

  it('mixed-case valid hex is accepted', () => {
    const html = buildViewerHtml('const x=1;', 'data', 'T', '#FFFFFF');
    expect(html).toContain('background: #FFFFFF');
  });
});

// ---------------------------------------------------------------------------
// uint8ToBase64 / base64ToUint8 round-trip
// ---------------------------------------------------------------------------

describe('uint8ToBase64 / base64ToUint8', () => {
  it('round-trips an empty array', () => {
    const encoded = uint8ToBase64(new Uint8Array(0));
    const decoded = base64ToUint8(encoded);
    expect(decoded.length).toBe(0);
  });

  it('round-trips small data', () => {
    const data = Uint8Array.from([0, 1, 127, 128, 255]);
    const encoded = uint8ToBase64(data);
    const decoded = base64ToUint8(encoded);
    expect([...decoded]).toEqual([...data]);
  });

  it('round-trips large data (> 0x8000 bytes, the step boundary)', () => {
    const n = 0x8000 + 100;
    const data = new Uint8Array(n);
    for (let i = 0; i < n; i++) data[i] = i % 256;
    const decoded = base64ToUint8(uint8ToBase64(data));
    expect(decoded.length).toBe(n);
    expect(decoded[0]).toBe(0);
    expect(decoded[0x8000]).toBe(0x8000 % 256);
    expect(decoded[n - 1]).toBe((n - 1) % 256);
  });
});

// ---------------------------------------------------------------------------
// packBlob / unpackBlob — unicode text and NaN positions
// ---------------------------------------------------------------------------

function makeMinimalHeader(n: number, nTextCols = 0): BlobHeader {
  return {
    v: 2,
    n,
    bg: '#1e1e1e',
    sections: { xy: [0, 0], rgba: [0, 0], codes: null, radii: null, textUtf8: null, textOffsets: null },
    tooltipCols: Array.from({ length: nTextCols }, (_, i) => ({ name: `col${i}` })),
    legend: null,
    labels: [],
    annotations: [],
    title: { title: '', subtitle: '', fontFamily: '', fontSize: 24, color: '', logoData: '', logoWidth: 0 },
    fontCss: [],
  };
}

describe('blob round-trip — unicode text columns', () => {
  it('getText returns unicode strings correctly after pack/unpack', () => {
    const n = 4;
    const enc = new TextEncoder();
    const strings = ['こんにちは', 'مرحبا', '中文', 'Ünïcödé'];
    // Build textUtf8 and textOffsets for 1 column, 4 points.
    let totalBytes = 0;
    const encoded = strings.map((s) => enc.encode(s));
    for (const e of encoded) totalBytes += e.byteLength;

    const textUtf8 = new Uint8Array(totalBytes);
    // textOffsets: (n+1) entries per column = 5 entries
    const textOffsets = new Uint32Array(n + 1);
    let pos = 0;
    for (let i = 0; i < n; i++) {
      textOffsets[i] = pos;
      textUtf8.set(encoded[i], pos);
      pos += encoded[i].byteLength;
    }
    textOffsets[n] = pos;

    const header = makeMinimalHeader(n, 1);
    const xy = new Float32Array(n * 2);
    const rgba = new Uint8Array(n * 4).fill(255);
    const p: BlobPayload = { header, xy, rgba, codes: null, radii: null, textUtf8, textOffsets };
    const u = unpackBlob(packBlob(p));
    for (let i = 0; i < n; i++) {
      expect(u.getText(0, i)).toBe(strings[i]);
    }
  });

  it('getText returns empty string for absent text sections', () => {
    const p: BlobPayload = {
      header: makeMinimalHeader(3, 0),
      xy: new Float32Array(6),
      rgba: new Uint8Array(12).fill(200),
      codes: null,
      radii: null,
      textUtf8: null,
      textOffsets: null,
    };
    const u = unpackBlob(packBlob(p));
    expect(u.getText(0, 0)).toBe('');
  });
});

describe('blob round-trip — NaN positions', () => {
  it('NaN position values survive pack/unpack (NaN != NaN)', () => {
    const n = 3;
    const xy = new Float32Array([NaN, NaN, 1.5, 2.5, NaN, 0]);
    const rgba = new Uint8Array(n * 4).fill(100);
    const p: BlobPayload = {
      header: makeMinimalHeader(n),
      xy,
      rgba,
      codes: null,
      radii: null,
      textUtf8: null,
      textOffsets: null,
    };
    const u = unpackBlob(packBlob(p));
    expect(isNaN(u.xy[0])).toBe(true);
    expect(isNaN(u.xy[1])).toBe(true);
    expect(u.xy[2]).toBeCloseTo(1.5);
    expect(u.xy[3]).toBeCloseTo(2.5);
    expect(isNaN(u.xy[4])).toBe(true);
    expect(u.xy[5]).toBeCloseTo(0);
  });
});
