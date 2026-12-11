import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

// Tema YaInsumos: base Neutral (tipografías y espaciados) con el verde del
// logo como acento. El verde de acento en modo claro está oscurecido a
// propósito para cumplir contraste de texto/botones sobre blanco.
export const yainsumosTheme = defineTheme({
  name: 'yainsumos',
  extends: neutralTheme,
  tokens: {
    '--color-accent': ['#2f7d00', '#79d617'],
    '--color-on-accent': ['#ffffff', '#0d1206'],
    '--color-text-accent': ['#2f7d00', '#9be84d'],
    '--color-icon-accent': ['#2f7d00', '#9be84d'],
    '--color-accent-muted': ['#e9f9d8', '#1d2c0e'],
  },
});
