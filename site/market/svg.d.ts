/** A drawing as text: site/market/art.tsx reads them so. */
declare module "*.svg" {
  const text: string;
  export default text;
}
