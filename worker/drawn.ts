/** Icons by their names, each as what stands inside its svg. A file of its own, because worker/icon-art.ts brings every drawing with it. */
export const drawn = (files: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).map(([path, svg]) => [path.slice(path.lastIndexOf("/") + 1, -4), svg.replace(/^.*?<svg[^>]*>/s, "").replace(/<\/svg>\s*$/, "")]));
