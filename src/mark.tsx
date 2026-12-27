/** The logo: an egg in an egg cup, which is also a trophy. For a field of ours. The file public/mark.svg brings a dark tile along, for the tab of a browser. */
export const Mark = ({ size }: { size?: number }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
    <path fill="var(--egg)" d="M16 1C19.96 1 23.21 5.99 24.24 12.1C24.33 12.63 24.04 13.2 23.5 13.2L8.5 13.2C7.96 13.2 7.67 12.63 7.76 12.1C8.79 5.99 12.04 1 16 1Z" />
    <path fill="var(--ink)" d="M6.5 15.7L25.5 15.7C26.11 15.7 26.5 16.31 26.44 16.92C25.96 21.37 22.91 23.97 19.6 24.8C18.5 25.1 18.5 27.2 20.2 27.2L22.2 27.2C22.92 27.2 23.5 27.78 23.5 28.5L23.5 30.4C23.5 30.73 23.23 31 22.9 31L9.1 31C8.77 31 8.5 30.73 8.5 30.4L8.5 28.5C8.5 27.78 9.08 27.2 9.8 27.2L11.8 27.2C13.5 27.2 13.5 25.1 12.4 24.8C9.09 23.97 6.04 21.37 5.56 16.92C5.5 16.31 5.89 15.7 6.5 15.7Z" />
  </svg>
);
