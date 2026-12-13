/** Дизайн-система «Precision Radiometry & Signal Telemetry» (см. DESIGN.md) */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    screens: {
      md: '768px',
      xl: '1280px',
    },
    extend: {
      colors: {
        canvas: '#0B0F17',
        plane1: '#111827',
        plane2: '#1E293B',
        line: '#334155',
        overlay: '#475569',
        los: '#10B981',
        nlos: '#F43F5E',
        accent: { DEFAULT: '#2563EB', hover: '#1D4ED8' },
        ink: { DEFAULT: '#F8FAFC', soft: '#CBD5E1', muted: '#94A3B8', dim: '#64748B' },
      },
      fontFamily: {
        head: ['"Space Grotesk"', 'Inter', 'sans-serif'],
        body: ['Geist', 'Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        'display-lg': ['48px', { lineHeight: '56px', letterSpacing: '-0.03em', fontWeight: '600' }],
        'headline-lg': ['32px', { lineHeight: '40px', letterSpacing: '-0.02em', fontWeight: '500' }],
        'headline-md': ['24px', { lineHeight: '32px', letterSpacing: '-0.01em', fontWeight: '500' }],
        'headline-sm': ['18px', { lineHeight: '26px', fontWeight: '500' }],
        'body-lg': ['16px', { lineHeight: '24px', letterSpacing: '-0.01em' }],
        'body-md': ['14px', { lineHeight: '20px' }],
        'body-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.01em' }],
        'label-lg': ['14px', { lineHeight: '18px', letterSpacing: '0.02em', fontWeight: '500' }],
        'label-md': ['12px', { lineHeight: '16px', letterSpacing: '0.04em' }],
        'label-sm': ['10px', { lineHeight: '14px', letterSpacing: '0.06em', fontWeight: '500' }],
      },
      borderRadius: {
        sm: '0.125rem',
        DEFAULT: '0.25rem',
        md: '0.375rem',
        lg: '0.5rem',
      },
      spacing: {
        gutter: '1rem',
        'gutter-desktop': '1.5rem',
        margin: '1rem',
        'margin-desktop': '2rem',
      },
    },
  },
  plugins: [],
};
