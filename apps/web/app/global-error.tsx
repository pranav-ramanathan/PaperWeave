'use client';

// The same, for a failure in the frame every page shares: this one has to bring its own
// document, and nothing in it may need a style sheet or script of the service's. So it is set
// with what the browser has: its own paper and ink (light or dark, as the device is), a serif,
// and a slip's measure.
export default function FailedEverywhere() {
  return (
    <html lang="en" style={{ colorScheme: 'light dark' }}>
      <head>
        <title>This page could not be shown — PaperWeave</title>
      </head>
      <body
        style={{
          margin: 0,
          background: 'Canvas',
          color: 'CanvasText',
          fontFamily: "'Latin Modern Roman', 'Iowan Old Style', Georgia, serif",
          fontSize: '1.1875rem',
          lineHeight: 1.5,
        }}
      >
        <main style={{ maxWidth: '26rem', margin: '0 auto', padding: '4rem 1.5rem' }}>
          <h1 style={{ margin: '0 0 0.75rem', fontSize: '1.4375rem', lineHeight: 1.2 }}>
            This page could not be shown
          </h1>
          <p style={{ margin: '0 0 1.25rem' }}>
            Something went wrong on the service&apos;s side, not yours. What was already saved is
            still saved. If you were making a change, it may or may not have been made: look before
            making it again.
          </p>
          <p style={{ margin: 0 }}>
            <button type="button" style={{ font: 'inherit' }} onClick={() => location.reload()}>
              Try again
            </button>
          </p>
        </main>
      </body>
    </html>
  );
}
