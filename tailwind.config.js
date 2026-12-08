/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    borderRadius: { none: '0px', sm: '0px', DEFAULT: '0px', md: '0px', lg: '0px', xl: '0px', '2xl': '0px', full: '0px' },
    boxShadow: { none: 'none', sm: 'none', DEFAULT: 'none', md: 'none', lg: 'none', xl: 'none' },
    extend: {
      colors: {
        paper: 'rgb(var(--paper-rgb) / <alpha-value>)',
        ink: 'rgb(var(--ink-rgb) / <alpha-value>)',
        seeker: 'rgb(var(--seeker-rgb) / <alpha-value>)',
        hider: 'rgb(var(--hider-rgb) / <alpha-value>)',
        flag: 'rgb(var(--flag-rgb) / <alpha-value>)',
        signal: 'rgb(var(--signal-rgb) / <alpha-value>)',
        mute: 'rgb(var(--mute-rgb) / <alpha-value>)',
        wash: 'rgb(var(--wash-rgb) / <alpha-value>)',
        'seeker-dark': 'rgb(var(--seeker-dark-rgb) / <alpha-value>)',
        'hider-dark': 'rgb(var(--hider-dark-rgb) / <alpha-value>)',
        'flag-dark': 'rgb(var(--flag-dark-rgb) / <alpha-value>)',
        'danger-dark': 'rgb(var(--danger-dark-rgb) / <alpha-value>)',
        'violet-dark': 'rgb(var(--violet-dark-rgb) / <alpha-value>)'
      },
      fontFamily: { sans: ['Archivo', 'Helvetica Neue', 'Arial', 'sans-serif'] }
    }
  },
  plugins: []
};
