import { ImageResponse } from 'next/og';

export const alt = 'PaperWeave — Edit your LaTeX paper on the page itself.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        backgroundColor: '#eef1ef',
        padding: '48px',
        fontFamily: 'sans-serif',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          backgroundColor: '#ffffff',
          border: '1px solid #d3d9d5',
          borderTop: '8px solid #3b46c4',
          padding: '56px 64px',
        }}
      >
        <div
          style={{
            display: 'flex',
            fontSize: '28px',
            fontWeight: 700,
            color: '#3b46c4',
            letterSpacing: '-0.02em',
          }}
        >
          PaperWeave
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '24px',
            maxWidth: '920px',
          }}
        >
          <div
            style={{
              display: 'flex',
              fontSize: '60px',
              fontWeight: 700,
              lineHeight: 1.12,
              letterSpacing: '-0.025em',
              color: '#161d1a',
            }}
          >
            Edit your LaTeX paper on the page itself.
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: '28px',
              lineHeight: 1.45,
              color: '#55605a',
            }}
          >
            Write, review and share your paper as the PDF it will become. Your LaTeX stays clean.
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            fontSize: '22px',
            color: '#55605a',
          }}
        >
          paperweave.tech
        </div>
      </div>
    </div>,
    size,
  );
}
